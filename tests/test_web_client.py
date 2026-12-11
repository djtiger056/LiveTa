import asyncio
import io
import json
import re
import sqlite3
from datetime import datetime, timedelta, timezone
from email import policy
from email.parser import BytesParser
from uuid import uuid4

import httpx
from aiohttp import ClientConnectionError
import pytest
from argon2 import PasswordHasher
from PIL import Image

from backend.client import auth, chat, engagement, media, store
from backend.main import app
from backend.personal_auth import create_personal_token

BASE = "http://127.0.0.1:8003"
CLIENT = "/api/client"
HEADERS = {"Origin": BASE, "X-LiveTa-Client": "1"}
PASSWORD = "a-sample-password"
ROLE = {"name": "纸月", "persona": "用简短、温和的语气聊天。", "greeting": "你好"}
ADMIN = {"Authorization": "Bearer " + create_personal_token("admin")}


def test_media_quota_storage_and_inbox(client_settings, monkeypatch):
    monkeypatch.setattr(media, "capabilities", lambda: {"image": True, "vision": True})
    monkeypatch.setitem(media.LIMITS, "image", 1)

    async def provider(job, upload):
        if job["kind"] == "vision":
            assert Image.open(io.BytesIO(upload)).format == "WEBP"
            return "蓝色背景", None
        if job["prompt"] == "fail":
            raise RuntimeError("fixture failure")
        return "", ("image/png", b"test-media")

    monkeypatch.setattr(media, "provider_result", provider)

    async def greeting(_target):
        return "希望你今天过得好。"

    monkeypatch.setattr(engagement, "proactive_reply", greeting)

    async def scenario():
        await store.initialize()
        async with client() as alice, client() as bob:
            await register(alice, client_settings, "expanded-alice@example.test")
            await register(bob, client_settings, "expanded-bob@example.test")
            role = (await alice.post(CLIENT + "/characters", json=ROLE)).json()
            conversation = (await alice.post(CLIENT + "/conversations", json={"character_id": role["id"]})).json()
            base = CLIENT + f"/conversations/{conversation['id']}"
            image = io.BytesIO()
            Image.new("RGB", (16, 16), "blue").save(image, format="PNG")
            payload = {"request_id": str(uuid4())}
            uploaded = await alice.post(base + "/vision", data=payload,
                                        files={"file": ("sample.png", image.getvalue(), "image/png")})
            assert uploaded.status_code == 202
            job = uploaded.json()
            await asyncio.gather(*media.tasks)
            assert (await alice.get(CLIENT + "/jobs/" + job["id"])).json()["result_text"] == "蓝色背景"
            assert (await bob.get(CLIENT + "/jobs/" + job["id"])).status_code == 404
            attachment = await alice.get(CLIENT + "/attachments/" + job["id"])
            assert attachment.status_code == 307
            assert (await bob.get(attachment.headers["location"])).status_code == 404

            generate = {"request_id": str(uuid4()), "kind": "image", "prompt": "fail"}
            failed = (await alice.post(base + "/media", json=generate)).json()
            await asyncio.gather(*media.tasks)
            assert (await alice.get(CLIENT + "/jobs/" + failed["id"])).json()["status"] == "failed"
            generate.update(request_id=str(uuid4()), prompt="success")
            completed = (await alice.post(base + "/media", json=generate)).json()
            await asyncio.gather(*media.tasks)
            assert (await alice.post(base + "/media", json=generate)).json()["id"] == completed["id"]
            assert (await alice.post(base + "/media", json=generate | {"request_id": str(uuid4())})).status_code == 429
            assets = (await alice.get(base + "/media")).json()
            location = CLIENT + "/media/" + assets[-1]["asset_id"]
            partial = await alice.get(location, headers={"Range": "bytes=0-3"})
            assert (partial.status_code, partial.content) == (206, b"test")
            assert (await bob.get(location)).status_code == 404

            future = (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()
            todo = await alice.post(CLIENT + "/todos", json={"title": "提醒验收", "reminder_at": future})
            assert todo.status_code == 201
            async with store.database(write=True) as db:
                await db.execute("UPDATE todos SET reminder_at=? WHERE id=?", ("2000-01-01T00:00:00.000+00:00", todo.json()["id"]))
            await engagement.deliver_reminders()
            await engagement.deliver_reminders()
            inbox = (await alice.get(CLIENT + "/inbox")).json()
            assert inbox["unread"] == len(inbox["items"]) == 1
            path = CLIENT + f"/inbox/{inbox['items'][0]['id']}/read"
            assert (await bob.post(path)).status_code == 404
            assert (await alice.post(path)).status_code == 204
            assert (await alice.get(CLIENT + "/inbox")).json()["unread"] == 0

            settings = {"conversation_id": conversation["id"], "enabled": True, "local_time": "09:00", "tz": "Asia/Shanghai"}
            assert (await bob.put(CLIENT + "/proactive", json=settings)).status_code == 404
            assert (await alice.put(CLIENT + "/proactive", json=settings)).status_code == 200
            async with store.database() as db:
                target = await store.row(db, "SELECT * FROM client_proactive")
            await asyncio.gather(engagement.deliver_greeting(target), engagement.deliver_greeting(target))
            inbox = (await alice.get(CLIENT + "/inbox")).json()
            assert inbox["unread"] == 1
            assert inbox["items"][0]["text"] == "希望你今天过得好。"
            assert (await alice.get(base + "/turns")).json()["turns"][0]["source"] == "proactive"

    asyncio.run(scenario())


def test_schedule_can_be_regenerated_and_keeps_last_valid_result(client_settings, monkeypatch):
    monkeypatch.setattr(media, "capabilities", lambda: {"schedule": True})
    responses = iter([
        '[{"start":"00:00","end":"24:00","activity":"散步"}]',
        '[{"start":"00:00","end":"08:00","activity":"睡觉"}]',
        '[{"start":"00:00","end":"08:00","activity":"睡觉"},'
        '{"start":"08:00","end":"00:00","activity":"阅读"}]',
        'invalid response',
        'invalid response',
        ClientConnectionError("private upstream connection detail"),
    ])
    calls = []

    class Provider:
        model = "deepseek-v4-pro"

        async def chat(self, messages, **kwargs):
            calls.append(messages)
            assert kwargs["max_tokens"] is None
            assert kwargs["extra_body"]["thinking"]["type"] == "disabled"
            response = next(responses)
            if isinstance(response, ClientConnectionError):
                raise Exception("wrapped upstream error") from response
            return response

    monkeypatch.setattr(chat, "station_provider", Provider)

    async def scenario():
        await store.initialize()
        async with client() as browser:
            await register(browser, client_settings, "schedule@example.test")
            role = (await browser.post(CLIENT + "/characters", json=ROLE)).json()
            path = CLIENT + f"/characters/{role['id']}/schedule"

            async def generate(request):
                response = await browser.post(path, json=request)
                assert response.status_code == 202
                job_id = response.json()["id"]
                await asyncio.gather(*media.tasks)
                return (await browser.get(CLIENT + "/jobs/" + job_id)).json()

            first_request = {"request_id": str(uuid4())}
            first = await generate(first_request)
            assert first["status"] == "complete"
            assert (await generate(first_request))["id"] == first["id"]
            assert len(calls) == 1

            second = await generate({"request_id": str(uuid4())})
            assert second["status"] == "complete" and second["id"] != first["id"]
            assert len(calls) == 3
            slots = (await browser.get(path)).json()["slots"]
            assert [slot["activity"] for slot in slots] == ["睡觉", "阅读"]
            assert slots[-1]["end"] == "24:00"

            failed = await generate({"request_id": str(uuid4())})
            assert failed["status"] == "failed"
            assert failed["result_text"] == "模型返回的作息不完整，请重新生成。"
            assert (await browser.get(path)).json()["slots"] == slots
            assert len(calls) == 5

            disconnected = await generate({"request_id": str(uuid4())})
            assert disconnected["status"] == "failed"
            assert disconnected["result_text"] == "暂时连不上模型服务，请稍后重试。"
            assert (await browser.get(path)).json()["slots"] == slots

            monkeypatch.setitem(media.TIMEOUTS, "schedule", 0)
            timed_out = await generate({"request_id": str(uuid4())})
            assert timed_out["status"] == "failed"
            assert timed_out["result_text"] == "模型响应超时，请重试。"
            assert (await browser.get(path)).json()["slots"] == slots

    asyncio.run(scenario())


def test_only_one_character_can_be_created_per_account(client_settings):
    async def scenario():
        await store.initialize()
        async with client() as alice:
            await register(alice, client_settings, "single-role@example.test")
            template = (await alice.get(CLIENT + "/templates")).json()[0]
            copy_url = f"{CLIENT}/templates/{template['id']}/copy"
            image = io.BytesIO()
            Image.new("RGB", (16, 16), "blue").save(image, format="PNG")
            files = {"file": ("avatar.png", image.getvalue(), "image/png")}

            def create_with_avatar():
                return alice.post(CLIENT + "/characters/with-avatar", data={"role": json.dumps(ROLE)}, files=files)

            plain, avatar, copied = await asyncio.gather(
                alice.post(CLIENT + "/characters", json=ROLE), create_with_avatar(), alice.post(copy_url),
            )
            assert sorted(response.status_code for response in (plain, avatar, copied)) == [201, 409, 409]
            roles = (await alice.get(CLIENT + "/characters")).json()
            assert len(roles) == 1
            [role] = roles
            assert (await alice.post(CLIENT + "/characters", json=ROLE)).status_code == 409
            assert (await create_with_avatar()).status_code == 409
            if copied.status_code == 201:
                retry = await alice.post(copy_url)
                assert retry.status_code == 201 and retry.json()["id"] == role["id"]
            else:
                assert (await alice.post(copy_url)).status_code == 409
            async with store.database() as db:
                assets = await store.row(db, "SELECT COUNT(*) AS total FROM media_assets WHERE account_id=?", (role["account_id"],))
                assert assets["total"] == int(avatar.status_code == 201)
            assert (await alice.delete(f"{CLIENT}/characters/{role['id']}")).status_code == 204
            recreated = await create_with_avatar()
            assert recreated.status_code == 201
            assert recreated.json()["id"] != role["id"]

    asyncio.run(scenario())


def test_delete_character_removes_related_data_and_preserves_quota(client_settings, monkeypatch):
    monkeypatch.setattr(media, "capabilities", lambda: {"vision": True, "call": True})
    monkeypatch.setitem(media.LIMITS, "vision", 1)

    async def scenario():
        await store.initialize()
        async with client() as alice, client() as bob:
            await register(alice, client_settings, "delete-alice@example.test")
            await register(bob, client_settings, "delete-bob@example.test")
            image = io.BytesIO()
            Image.new("RGB", (16, 16), "blue").save(image, format="PNG")
            created = await alice.post(CLIENT + "/characters/with-avatar", data={"role": json.dumps(ROLE)},
                                       files={"file": ("avatar.png", image.getvalue(), "image/png")})
            assert created.status_code == 201
            role = created.json()
            async with store.database(write=True) as db:
                legacy_id = await store.insert(db, """
                    INSERT INTO characters(account_id,name,avatar,description,persona,greeting) VALUES(?,?,?,?,?,?)
                """, (role["account_id"], "要保留", "initial", "", ROLE["persona"], ROLE["greeting"]))
            role_url = f"{CLIENT}/characters/{role['id']}"
            avatar_url = CLIENT + "/media/" + role["avatar"].removeprefix("upload:")
            assert (await alice.get(avatar_url)).status_code == 200
            assert (await bob.delete(role_url)).status_code == 404
            assert (await alice.delete(role_url, headers={"Origin": "https://example.test"})).status_code == 403
            assert (await alice.post(role_url + "/memories", json={"content": "角色记忆"})).status_code == 201
            conv = (await alice.post(CLIENT + "/conversations", json={"character_id": role["id"]})).json()
            other_conv = (await alice.post(CLIENT + "/conversations", json={"character_id": legacy_id})).json()
            conv_url = f"{CLIENT}/conversations/{conv['id']}"
            call = (await alice.post(conv_url + "/call")).json()
            assert (await alice.delete(role_url)).status_code == 409
            day, _ = chat.quota_period()
            async with store.database(write=True) as db:
                owner = role["account_id"]
                await db.execute("UPDATE client_calls SET status='ended',turns=1 WHERE id=?", (call["id"],))
                turn = await store.insert(db, """
                    INSERT INTO turns(conversation_id,message,status,quota_day,lease_until,created_at)
                    VALUES(?, 'test', 'running', ?, unixepoch()+60, ?)
                """, (conv["id"], day, store.utc_now()))
                asset = await media.put_asset(db, owner, "image/png", image.getvalue())
                job_id = uuid4().hex
                await db.execute("""
                    INSERT INTO client_jobs(id,account_id,conversation_id,turn_id,request_id,fingerprint,kind,
                                            status,quota_day,lease_until,asset_id,created_at)
                    VALUES(?, ?, ?, ?, ?, '', 'vision', 'complete', ?, 0, ?, ?)
                """, (job_id, owner, conv["id"], turn, str(uuid4()), day, asset, store.utc_now()))
                await db.execute("UPDATE turns SET attachment_id=? WHERE id=?", (job_id, turn))
                await db.execute("INSERT INTO turn_requests VALUES(?,?,?,0)", (owner, str(uuid4()), turn))
            assert (await alice.delete(role_url)).status_code == 409
            async with store.database(write=True) as db:
                await db.execute("UPDATE turns SET status='complete' WHERE id=?", (turn,))
            before = (await alice.get(CLIENT + "/capabilities")).json()["quotas"]
            assert (await alice.delete(role_url)).status_code == 204
            assert (await alice.delete(role_url)).status_code == 404
            assert [item["id"] for item in (await alice.get(CLIENT + "/characters")).json()] == [legacy_id]
            assert (await alice.get(conv_url + "/turns")).status_code == 404
            assert (await alice.get(role_url + "/memories")).status_code == 404
            assert (await alice.get(avatar_url)).status_code == 404
            assert (await alice.get(CLIENT + "/jobs/" + job_id)).status_code == 404
            assert (await alice.get(CLIENT + "/media/" + asset)).status_code == 404
            assert (await alice.get(CLIENT + "/capabilities")).json()["quotas"] == before
            other_url = f"{CLIENT}/conversations/{other_conv['id']}"
            assert (await alice.get(other_url)).status_code == 200
            response = await alice.post(other_url + "/vision", data={"request_id": str(uuid4())},
                                        files={"file": ("sample.png", image.getvalue(), "image/png")})
            assert response.status_code == 429
            async with store.database() as db:
                assert await store.rows(db, "PRAGMA foreign_key_check") == []

    asyncio.run(scenario())


@pytest.fixture
def client_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("LIVETA_CLIENT_DB", str(tmp_path / "client.db"))
    monkeypatch.setenv("LIVETA_CLIENT_MAIL_MODE", "outbox")
    monkeypatch.setenv("LIVETA_CLIENT_ORIGIN", BASE)
    monkeypatch.setattr(auth, "CHALLENGE_ALPHABET", "K")
    monkeypatch.setattr(auth, "PASSWORD", PasswordHasher(time_cost=1, memory_cost=8192, parallelism=1))
    monkeypatch.setattr("backend.main.is_ui_auth_enabled", lambda: True)
    return tmp_path


def client(host="127.0.0.1"):
    transport = httpx.ASGITransport(app=app, client=(host, 12345))
    return httpx.AsyncClient(transport=transport, base_url=BASE, headers=HEADERS)


def mailbox(path, email, route):
    for filename in (path / "mail").glob("*.eml"):
        msg = BytesParser(policy=policy.default).parsebytes(filename.read_bytes())
        if str(msg["To"]) == email:
            match = re.search(rf"/app/{route}#token=([\w-]+)", msg.get_content())
            if match:
                return match[1]
    raise AssertionError(f"Missing {route} email")


async def register(browser, path, email):
    challenge = await browser.post(CLIENT + "/auth/registration-challenge")
    assert challenge.status_code == 200
    assert challenge.json()["image"].startswith("data:image/png;base64,")
    register = await browser.post(CLIENT + "/auth/register", json={
        "email": email, "nickname": email.split("@")[0], "password": PASSWORD,
        "challenge_id": challenge.json()["id"], "challenge_answer": "kkkkkk",
    })
    assert register.status_code == 200
    payload = {"email": email, "password": PASSWORD}
    assert (await browser.post(CLIENT + "/auth/login", json=payload)).status_code == 401
    token = mailbox(path, email, "verify-email")
    verify = {"token": token}
    assert (await browser.post(CLIENT + "/auth/verify", json=verify)).status_code == 200
    assert (await browser.post(CLIENT + "/auth/verify", json=verify)).status_code == 400
    login = await browser.post(CLIENT + "/auth/login", json=payload)
    assert login.status_code == 200, login.text
    assert "HttpOnly" in login.headers["Set-Cookie"]
    assert login.headers["Cache-Control"] == "no-store"


def test_registration_challenge_and_activation_in_another_browser(client_settings):
    async def scenario():
        await store.initialize()
        async with client() as registration, client() as other_browser:
            email = "pending@example.test"
            url = CLIENT + "/auth/register"
            challenge_url = CLIENT + "/auth/registration-challenge"
            info = {"email": email, "nickname": "小岚", "password": PASSWORD}
            assert (await registration.post(url, json=info)).status_code == 422

            challenge = (await registration.post(challenge_url)).json()["id"]
            wrong = {**info, "challenge_id": challenge, "challenge_answer": "AAAAAA"}
            assert (await registration.post(url, json=wrong)).status_code == 400
            assert (await registration.post(url, json={**wrong, "challenge_answer": "KKKKKK"})).status_code == 400

            challenge = (await registration.post(challenge_url)).json()["id"]
            first_registration = {**info, "challenge_id": challenge, "challenge_answer": "KKKKKK"}
            assert (await registration.post(url, json=first_registration)).status_code == 200
            token = mailbox(client_settings, email, "verify-email")
            assert (await registration.post(url, json=first_registration)).status_code == 400

            verify = CLIENT + "/auth/verify"
            assert (await other_browser.post(CLIENT + "/auth/verify-status", json={"token": token})).json() == {
                "mode": "password"
            }
            assert (await other_browser.post(verify, json={"token": token})).status_code == 400
            assert (await other_browser.post(verify, json={"token": token, "password": PASSWORD})).status_code == 200
            login = await other_browser.post(CLIENT + "/auth/login", json={"email": email, "password": PASSWORD})
            assert login.json()["nickname"] == "小岚"

            legacy_email = "legacy-pending@example.test"
            async with store.database(write=True) as db:
                await db.execute("INSERT INTO accounts (id,email,nickname,password_hash) VALUES (?,?,?,?)",
                                 ("legacy-pending", legacy_email, "", ""))
            challenge = (await other_browser.post(challenge_url)).json()["id"]
            resend = await other_browser.post(CLIENT + "/auth/resend", json={
                "email": legacy_email, "challenge_id": challenge, "challenge_answer": "KKKKKK"
            })
            assert resend.status_code == 200
            legacy_token = mailbox(client_settings, legacy_email, "verify-email")
            assert (await other_browser.post(CLIENT + "/auth/verify-status", json={"token": legacy_token})).json() == {
                "mode": "legacy"
            }
            assert (await other_browser.post(verify, json={
                "token": legacy_token, "nickname": "旧注册", "password": PASSWORD
            })).status_code == 200
    asyncio.run(scenario())


def test_registration_reset_and_admin_boundary(client_settings):
    async def scenario():
        await store.initialize()
        async with client() as alice, client() as bob, client("198.51.100.5") as outside:
            await register(alice, client_settings, "alice@example.test")
            await register(bob, client_settings, "bob@example.test")
            assert (await alice.get(CLIENT + "/auth/me")).json()["nickname"] == "alice"
            assert (await bob.get(CLIENT + "/auth/me")).json()["nickname"] == "bob"
            assert (await alice.get("/api/config")).status_code == 401
            assert (await alice.get(CLIENT + "/admin/quota")).status_code == 401
            assert (await alice.get(CLIENT + "/admin/quota", headers=ADMIN)).json()["daily_limit"] == 30
            assert (await outside.post("/api/auth/verify", json={})).status_code == 403
            assert (await outside.get(CLIENT + "/admin/quota", headers=ADMIN)).status_code == 403
            assert (await alice.post(CLIENT + "/characters", json=ROLE, headers={"Origin": "https://other.example"})).status_code == 403
            assert (await alice.post(CLIENT + "/auth/forgot", json={"email": "alice@example.test"})).status_code == 200
            token = mailbox(client_settings, "alice@example.test", "reset-password")
            reset = {"token": token, "password": "a-replacement-password"}
            assert (await bob.post(CLIENT + "/auth/reset", json=reset)).status_code == 200
            assert (await bob.post(CLIENT + "/auth/reset", json=reset)).status_code == 400
            assert (await alice.get(CLIENT + "/auth/me")).status_code == 401
            assert (await bob.get(CLIENT + "/auth/me")).status_code == 200
            assert (await alice.post(CLIENT + "/auth/login", json={"email": "alice@example.test", "password": PASSWORD})).status_code == 401
            assert (await alice.post(CLIENT + "/auth/login", json={"email": "alice@example.test", "password": reset["password"]})).status_code == 200
            assert (await alice.post(CLIENT + "/auth/password", json={"current_password": reset["password"], "password": PASSWORD})).status_code == 200
            assert (await alice.get(CLIENT + "/auth/me")).status_code == 401
    asyncio.run(scenario())


def test_profile_update_and_account_avatar(client_settings):
    async def scenario():
        await store.initialize()
        async with client() as alice, client() as bob:
            await register(alice, client_settings, "profile-alice@example.test")
            await register(bob, client_settings, "profile-bob@example.test")

            original = (await alice.get(CLIENT + "/auth/me")).json()
            assert original["avatar"] == ""
            assert original["gender"] == ""
            assert original["birthday"] is None
            assert original["signature"] == ""

            updated = await alice.patch(CLIENT + "/auth/me", json={
                "nickname": "Alice 更新", "gender": "private", "birthday": "1990-03-14",
                "signature": "在这里记录一点近况。",
            })
            assert updated.status_code == 200
            assert updated.json() == {
                "id": original["id"], "email": original["email"], "nickname": "Alice 更新",
                "avatar": "", "gender": "private", "birthday": "1990-03-14",
                "signature": "在这里记录一点近况。",
            }
            assert (await alice.patch(CLIENT + "/auth/me", json={"gender": "invalid"})).status_code == 422
            assert (await alice.patch(CLIENT + "/auth/me", json={"birthday": "2999-01-01"})).status_code == 422
            assert (await alice.patch(CLIENT + "/auth/me", json={"nickname": "   "})).status_code == 422

            image = io.BytesIO()
            Image.new("RGB", (20, 12), "teal").save(image, format="PNG")
            form = {"profile": json.dumps({"nickname": "头像用户", "gender": "female", "birthday": None,
                                            "signature": "头像已更新。"})}
            uploaded = await alice.patch(CLIENT + "/auth/me/with-avatar", data=form,
                                         files={"file": ("avatar.png", image.getvalue(), "image/png")})
            assert uploaded.status_code == 200, uploaded.text
            avatar = uploaded.json()["avatar"]
            asset_id = avatar.removeprefix("upload:")
            avatar_url = CLIENT + "/media/" + asset_id
            assert (await alice.get(avatar_url)).headers["content-type"] == "image/webp"
            assert (await bob.get(avatar_url)).status_code == 404

            old_avatar_url = avatar_url
            replacement = io.BytesIO()
            Image.new("RGB", (20, 12), "coral").save(replacement, format="PNG")
            replaced = await alice.patch(CLIENT + "/auth/me/with-avatar", data=form,
                                         files={"file": ("replacement.png", replacement.getvalue(), "image/png")})
            assert replaced.status_code == 200
            avatar_url = CLIENT + "/media/" + replaced.json()["avatar"].removeprefix("upload:")
            assert avatar_url != old_avatar_url
            assert (await alice.get(old_avatar_url)).status_code == 404
            removed = await alice.patch(CLIENT + "/auth/me", json={"nickname": "头像用户", "remove_avatar": True})
            assert removed.status_code == 200
            assert removed.json()["avatar"] == ""
            assert (await alice.get(avatar_url)).status_code == 404

    asyncio.run(scenario())


def test_profile_schema_migrates_existing_accounts(tmp_path, monkeypatch):
    path = tmp_path / "legacy-client.db"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE accounts (id TEXT PRIMARY KEY, email TEXT, nickname TEXT, password_hash TEXT, verified INTEGER, auth_version INTEGER, registration_proof TEXT)")
        db.execute("INSERT INTO accounts VALUES ('legacy', 'legacy@example.test', 'Legacy', 'hash', 1, 0, '')")
        db.execute("CREATE TABLE media_assets (id TEXT PRIMARY KEY, account_id TEXT, mime TEXT, data BLOB)")
        db.execute("PRAGMA user_version=5")
    monkeypatch.setenv("LIVETA_CLIENT_DB", str(path))

    async def scenario():
        await store.initialize()
        async with store.database() as db:
            account = await store.row(db, "SELECT * FROM accounts WHERE id='legacy'")
        assert account["nickname"] == "Legacy"
        assert account["avatar"] == account["gender"] == account["signature"] == ""
        assert account["birthday"] is None

    asyncio.run(scenario())


def test_private_data_and_published_copies(client_settings):
    async def scenario():
        await store.initialize()
        async with client() as alice, client() as bob:
            await register(alice, client_settings, "alice@example.test")
            await register(bob, client_settings, "bob@example.test")
            assert (await alice.get(CLIENT + "/templates")).json()
            official = (await alice.get(CLIENT + "/admin/templates", headers=ADMIN)).json()[0]
            copy_url = f"{CLIENT}/templates/{official['id']}/copy"
            character = (await alice.post(copy_url)).json()
            assert (await alice.post(copy_url)).json()["id"] == character["id"]
            official["published"] = False
            assert (await alice.put(f"{CLIENT}/admin/templates/{official['id']}", headers=ADMIN, json=official)).status_code == 200
            assert official["id"] not in {item["id"] for item in (await alice.get(CLIENT + "/templates")).json()}
            assert (await bob.post(copy_url)).status_code == 404
            assert (await alice.post(copy_url)).json()["id"] == character["id"]
            character_id = character["id"]
            assert (await alice.put(f"{CLIENT}/characters/{character_id}", json=ROLE)).status_code == 200
            assert (await bob.put(f"{CLIENT}/characters/{character_id}", json=ROLE)).status_code == 404
            assert (await bob.get(CLIENT + "/characters")).json() == []
            assert (await bob.post(CLIENT + "/conversations", json={"character_id": character_id})).status_code == 404
            conversation = (await alice.post(CLIENT + "/conversations", json={"character_id": character_id})).json()
            url = f"{CLIENT}/conversations/{conversation['id']}"
            assert (await bob.get(url)).status_code == 404
            assert (await bob.get(url + "/turns")).status_code == 404
            assert (await alice.patch(url, json={"title": "有月亮的那晚", "archived": True})).status_code == 200
            assert (await alice.get(CLIENT + "/conversations", params={"q": "月亮", "archived": "true"})).json()[0]["id"] == conversation["id"]
            memory_url = f"{CLIENT}/characters/{character_id}/memories"
            memory = (await alice.post(memory_url, json={"content": "喜欢晚霞"})).json()["id"]
            assert (await alice.get(memory_url, params={"q": "晚霞"})).json()[0]["id"] == memory
            assert (await bob.get(memory_url)).status_code == 404
            assert (await bob.delete(f"{memory_url}/{memory}")).status_code == 404
            assert (await alice.delete(f"{memory_url}/{memory}")).status_code == 204
            due = {"title": "看晚霞", "due_at": "2000-01-01T12:00:00+08:00"}
            todo = (await alice.post(CLIENT + "/todos", json=due)).json()["id"]
            todo_url = f"{CLIENT}/todos/{todo}"
            assert (await alice.get(CLIENT + "/todos")).json()[0]["due"] == 1
            assert (await bob.get(CLIENT + "/todos")).json() == []
            assert (await bob.put(todo_url, json=due)).status_code == 404
            assert (await bob.delete(todo_url)).status_code == 404
            assert (await alice.put(todo_url, json={**due, "completed": True})).status_code == 200
            assert (await alice.get(CLIENT + "/todos")).json()[0]["due"] == 0
    asyncio.run(scenario())


def test_private_worlds_apply_only_to_selected_conversations(client_settings):
    async def scenario():
        await store.initialize()
        async with client() as alice, client() as bob:
            await register(alice, client_settings, "world-alice@example.test")
            await register(bob, client_settings, "world-bob@example.test")
            role = (await alice.post(CLIENT + "/characters", json=ROLE)).json()
            data = {"name": "海灯城", "content": "每晚用蓝色灯塔指引归航。"}
            created = await alice.post(CLIENT + "/worlds", json=data)
            assert created.status_code == 201
            world = created.json()
            assert (await bob.get(CLIENT + "/worlds")).json() == []
            world_path = CLIENT + f"/worlds/{world['id']}"
            assert (await bob.put(world_path, json=data)).status_code == 404
            assert (await bob.delete(world_path)).status_code == 404

            conversation = (await alice.post(CLIENT + "/conversations", json={"character_id": role["id"]})).json()
            other = (await alice.post(CLIENT + "/conversations", json={"character_id": role["id"]})).json()
            foreign = (await bob.post(CLIENT + "/characters", json=ROLE)).json()
            foreign_conversation = (await bob.post(CLIENT + "/conversations", json={"character_id": foreign["id"]})).json()
            path = CLIENT + f"/conversations/{conversation['id']}"
            assert (await bob.patch(CLIENT + f"/conversations/{foreign_conversation['id']}",
                                    json={"world_id": world["id"]})).status_code == 404
            assert (await alice.patch(path, json={"world_id": world["id"]})).json()["world_id"] == world["id"]
            assert (await alice.patch(path, json={"title": "夜航"})).json()["world_id"] == world["id"]

            account_id = (await alice.get(CLIENT + "/auth/me")).json()["id"]
            turn = {"id": 999999, "message": "晚上好"}
            prompt = await chat.render_prompt(account_id, conversation["id"], turn)
            assert data["content"] in "".join(message["content"] for message in prompt.messages)
            prompt = await chat.render_prompt(account_id, other["id"], turn)
            assert data["content"] not in "".join(message["content"] for message in prompt.messages)
            assert (await alice.patch(path, json={"world_id": None})).json()["world_id"] is None
            assert (await alice.patch(path, json={"world_id": world["id"]})).status_code == 200
            assert (await alice.delete(world_path)).status_code == 204
            assert (await alice.get(path)).json()["world_id"] is None

    asyncio.run(scenario())


class TestProvider:
    __test__ = False

    def __init__(self):
        self.calls = 0
        self.fail = False
        self.messages = []

    async def chat_stream(self, messages, **kwargs):
        self.calls += 1
        self.messages = messages
        await asyncio.sleep(.02)
        if self.fail:
            self.fail = False
            raise RuntimeError("simulated provider outage")
        yield "我听见了。"
        yield "继续说吧。"


async def last_event(browser, url, turn_id):
    reply = await browser.get(f"{url}/{turn_id}/stream")
    assert reply.status_code == 200, reply.text
    assert reply.headers["X-Accel-Buffering"] == "no"
    return [json.loads(line[6:]) for line in reply.text.splitlines() if line.startswith("data: ")][-1]


def test_quota_concurrency_idempotency_refund_and_rollover(client_settings, monkeypatch):
    provider = TestProvider()
    monkeypatch.setattr(chat, "station_provider", lambda: provider)
    period = ["2026-12-04", "2026-12-05T00:00:00+08:00"]
    monkeypatch.setattr(chat, "quota_period", lambda: tuple(period))

    async def scenario():
        await store.initialize()
        async with client() as alice, client() as bob:
            await register(alice, client_settings, "alice@example.test")
            await register(bob, client_settings, "bob@example.test")
            character = (await alice.post(CLIENT + "/characters", json=ROLE)).json()["id"]
            await alice.post(f"{CLIENT}/characters/{character}/memories", json={"content": "喜欢晚霞"})
            conv = (await alice.post(CLIENT + "/conversations", json={"character_id": character})).json()["id"]
            url = f"{CLIENT}/conversations/{conv}/turns"
            task = {"message": "想看看晚霞", "request_id": str(uuid4())}
            provider.fail = True
            first, replay = await asyncio.gather(alice.post(url, json=task), alice.post(url, json=task))
            assert first.status_code == replay.status_code == 202
            turn_id = first.json()["id"]
            assert turn_id == replay.json()["id"]
            assert (await bob.get(f"{url}/{turn_id}/stream")).status_code == 404
            assert (await last_event(alice, url, turn_id))["status"] == "failed"
            assert provider.calls == 1
            assert (await alice.get(CLIENT + "/quota")).json()["remaining"] == 30
            assert (await alice.post(url, json={**task, "message": "用了同一个请求编号"})).status_code == 409
            retry_url = f"{url}/{turn_id}/retry"
            retry_task = {"request_id": str(uuid4())}
            assert (await alice.post(retry_url, json=retry_task)).status_code == 202
            assert (await alice.post(retry_url, json=retry_task)).json()["id"] == turn_id
            assert (await last_event(alice, url, turn_id))["reply"] == "我听见了。继续说吧。"
            assert any("喜欢晚霞" in item["content"] for item in provider.messages)
            for _ in range(28):
                accepted = await alice.post(url, json={**task, "request_id": str(uuid4())})
                assert accepted.status_code == 202
                await asyncio.gather(*list(chat.tasks))
            conv2 = (await alice.post(CLIENT + "/conversations", json={"character_id": character})).json()["id"]
            url2 = f"{CLIENT}/conversations/{conv2}/turns"
            results = await asyncio.gather(
                alice.post(url, json={**task, "request_id": str(uuid4())}),
                alice.post(url2, json={**task, "request_id": str(uuid4())}),
            )
            assert sorted(result.status_code for result in results) == [202, 429]
            await asyncio.gather(*list(chat.tasks))
            assert (await alice.post(url, json={**task, "request_id": str(uuid4())})).status_code == 429
            assert (await alice.get(CLIENT + "/quota")).json()["remaining"] == 0
            assert (await bob.get(CLIENT + "/quota")).json()["remaining"] == 30
            history = (await alice.get(url, params={"limit": 2})).json()
            earlier = (await alice.get(url, params={"limit": 2, "before": history["before"]})).json()
            assert len(history["turns"]) == len(earlier["turns"]) == 2
            assert earlier["turns"][-1]["id"] < history["turns"][0]["id"]
            period[:] = ["2026-12-05", "2026-12-06T00:00:00+08:00"]
            assert (await alice.get(CLIENT + "/quota")).json()["remaining"] == 30
            assert (await alice.post(url, json={**task, "request_id": str(uuid4())})).status_code == 202
            await asyncio.gather(*list(chat.tasks))
            assert (await alice.get(CLIENT + "/quota")).json()["remaining"] == 29
    asyncio.run(scenario())
