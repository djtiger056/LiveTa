from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import datetime, time as midnight, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, UUID4

from backend.config import config
from backend.prompt_assembly import PromptAssembler, PromptBlueprint, invoke_provider_chat_stream
from backend.providers import get_provider

from .auth import public_account
from .store import conversation_has_call, database, found, insert, owned_character, owned_conversation, row, rows, utc_now

router = APIRouter(prefix="/api/client", tags=["client-chat"])
logger = logging.getLogger(__name__)
BEIJING = timezone(timedelta(hours=8))
RUN_TIMEOUT = 120
LEASE_SECONDS = RUN_TIMEOUT + 30
TURN_COLUMNS = "id,message,reply,status,created_at,attachment_id,source"
tasks: set[asyncio.Task] = set()


class SendBody(BaseModel):
    request_id: UUID4
    message: str = Field(max_length=6000)
    attachment_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class RetryBody(BaseModel):
    request_id: UUID4


def quota_period():
    today = datetime.now(BEIJING).date()
    reset = datetime.combine(today + timedelta(days=1), midnight(), BEIJING)
    return today.isoformat(), reset.isoformat()


async def daily_limit(db):
    return (await row(db, "SELECT value FROM settings WHERE key='daily_limit'"))["value"]


async def refund(db, account_id: str, day: str):
    await db.execute("UPDATE quotas SET used=max(used-1,0) WHERE account_id=? AND day=?", (account_id, day))


async def recover_expired(db, account_id: str):
    expired = await rows(db, """
        SELECT t.id,t.quota_day FROM turns t JOIN conversations c ON c.id=t.conversation_id
        WHERE c.account_id=? AND t.status='running' AND t.lease_until<=?
    """, (account_id, int(time.time())))
    if expired:
        await db.executemany("UPDATE turns SET status='failed', reply='' WHERE id=?", [(item["id"],) for item in expired])
        for item in expired:
            await refund(db, account_id, item["quota_day"])


@router.get("/quota")
async def get_quota(account: dict = Depends(public_account)):
    day, reset = quota_period()
    async with database(write=True) as db:
        await recover_expired(db, account["id"])
        limit = await daily_limit(db)
        entry = await row(db, "SELECT used FROM quotas WHERE account_id=? AND day=?", (account["id"], day))
    used = entry["used"] if entry else 0
    return {"limit": limit, "remaining": max(limit - used, 0), "resets_at": reset}


@router.get("/conversations/{conversation_id}")
async def conversation(conversation_id: int, account: dict = Depends(public_account)):
    async with database() as db:
        return await owned_conversation(db, account["id"], conversation_id)


@router.get("/conversations/{conversation_id}/turns")
async def history(conversation_id: int, before: int | None = None, limit: int = Query(30, ge=1, le=80),
                  account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await owned_conversation(db, account["id"], conversation_id)
        await recover_expired(db, account["id"])
        items = await rows(db, f"""
            SELECT {TURN_COLUMNS} FROM turns
            WHERE conversation_id=? AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT ?
        """, (conversation_id, before, before, limit + 1))
    return {"turns": list(reversed(items[:limit])), "before": items[limit - 1]["id"] if len(items) > limit else None}


def station_provider():
    settings = config.llm_config.copy()
    name = settings.get("provider", "openai")
    provider_settings = settings.get(name) or {}
    key = settings.get("api_key") or provider_settings.get("api_key")
    if not key or key == "replace-with-your-llm-api-key":
        raise HTTPException(503, "站点模型暂不可用，请稍后再试。")
    # One provider attempt per charge. A manual retry is a separately reserved attempt.
    settings["trace_payload"] = False
    settings["retry"] = {**(settings.get("retry") or {}), "max_attempts": 1}
    return get_provider(name, llm_config=settings)


async def reserve(account_id: str, conversation_id: int, request_id: str, message: str | None,
                  retry_id: int | None = None, attachment_id: str | None = None):
    day, reset = quota_period()
    async with database(write=True) as db:
        current = await owned_conversation(db, account_id, conversation_id)
        await recover_expired(db, account_id)
        previous = await row(db, f"""
            SELECT t.*, r.retry FROM turn_requests r JOIN turns t ON r.turn_id=t.id
            WHERE r.account_id=? AND r.request_id=?
        """, (account_id, request_id))
        if previous:
            same_request = (previous["conversation_id"] == conversation_id and
                            previous["retry"] == int(retry_id is not None) and
                            (previous["id"] == retry_id if retry_id is not None else
                             previous["message"] == message and previous["attachment_id"] == attachment_id))
            if not same_request:
                raise HTTPException(409, "这个请求编号已被使用。")
            return {key: previous[key] for key in TURN_COLUMNS.split(",")}, None

        if current["archived"]:
            raise HTTPException(409, "请先恢复已归档的会话。")
        if await conversation_has_call(db, conversation_id):
            raise HTTPException(409, "请先结束当前通话。")
        if await row(db, "SELECT id FROM turns WHERE conversation_id=? AND status='running'", (conversation_id,)):
            raise HTTPException(409, "请等待当前回复完成。")
        latest = await row(db, """
            SELECT id,status FROM turns WHERE conversation_id=? AND source='text' ORDER BY id DESC LIMIT 1
        """, (conversation_id,)) if retry_id is not None else None
        if retry_id is not None and (not latest or latest["id"] != retry_id or latest["status"] != "failed"):
            raise HTTPException(409, "只能重试本会话中最新一条失败的消息。")
        if attachment_id:
            found(await row(db, """
                SELECT id FROM client_jobs WHERE id=? AND conversation_id=? AND account_id=?
                  AND kind='vision' AND status='complete'
            """, (attachment_id, conversation_id, account_id)))
        limit = await daily_limit(db)
        quota = await row(db, "SELECT used FROM quotas WHERE account_id=? AND day=?", (account_id, day))
        if quota and quota["used"] >= limit:
            raise HTTPException(429, f"今日聊天额度已用完，将于 {reset} 恢复。")
        provider = station_provider()
        await db.execute("""
            INSERT INTO quotas(account_id,day,used) VALUES(?,?,1)
            ON CONFLICT(account_id,day) DO UPDATE SET used=used+1
        """, (account_id, day))
        now = utc_now()
        lease = int(time.time()) + LEASE_SECONDS
        if retry_id is None:
            turn_id = await insert(db, """
                INSERT INTO turns(conversation_id,message,status,quota_day,lease_until,created_at,attachment_id)
                VALUES(?,?,'running',?,?,?,?)
            """, (conversation_id, message, day, lease, now, attachment_id))
        else:
            turn_id = retry_id
            await db.execute("UPDATE turns SET reply='',status='running',quota_day=?,lease_until=? WHERE id=?", (day, lease, turn_id))
        await db.execute("INSERT INTO turn_requests VALUES(?,?,?,?)", (account_id, request_id, turn_id, int(retry_id is not None)))
        await db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (now, conversation_id))
        turn = await row(db, f"SELECT {TURN_COLUMNS} FROM turns WHERE id=?", (turn_id,))
        return turn, (provider, lease, day)


def memory_score(memory: str, message: str):
    hint = "".join(message.lower().split())
    text = memory.lower()
    if len(hint) < 2:
        return int(bool(hint) and hint in text)
    return sum(fragment in text for fragment in {hint[i:i + 2] for i in range(len(hint) - 1)})


async def render_prompt(account_id: str, conversation_id: int, turn: dict):
    from .engagement import current_activity
    async with database() as db:
        current = await owned_conversation(db, account_id, conversation_id)
        character = await owned_character(db, account_id, current["character_id"])
        world = None
        if current["world_id"] is not None:
            world = await row(db, "SELECT name,content FROM client_worlds WHERE id=? AND account_id=?",
                              (current["world_id"], account_id))
        recent = await rows(db, """
            SELECT t.message,t.reply,j.result_text AS image_description
            FROM turns t LEFT JOIN client_jobs j ON t.attachment_id=j.id
            WHERE t.conversation_id=? AND t.id<? AND t.status='complete' ORDER BY t.id DESC LIMIT 16
        """, (conversation_id, turn["id"]))
        memory = await rows(db, "SELECT content FROM memories WHERE character_id=? ORDER BY id DESC LIMIT 100", (character["id"],))
        activity = await current_activity(db, character["id"])
        attachment = await row(db, "SELECT result_text FROM client_jobs WHERE id=? AND conversation_id=?",
                               (turn.get("attachment_id"), conversation_id))
    history_messages = []
    if current["greeting"]:
        history_messages.append({"role": "assistant", "content": current["greeting"]})
    for item in reversed(recent):
        content = item["message"]
        if item["image_description"]:
            content += "\n[图片描述] " + item["image_description"]
        if content:
            history_messages.append({"role": "user", "content": content})
        if item["reply"]:
            history_messages.append({"role": "assistant", "content": item["reply"]})
    relevant = sorted((item["content"] for item in memory), key=lambda value: memory_score(value, turn["message"]), reverse=True)
    assembler = PromptAssembler()
    blocks = [assembler.make_identity_block(block_id="role", title=character["name"], content=character["persona"])]
    if world:
        blocks.append(assembler.make_context_block(block_id="world", title="会话的世界设定",
                                                   content=f"{world['name']}\n{world['content']}"))
    if relevant:
        blocks.append(assembler.make_context_block(block_id="memories", title="该角色的长期记忆", content="\n".join(relevant[:5])))
    if activity:
        blocks.append(assembler.make_context_block(block_id="schedule", title="角色目前的活动", content=activity))
    if attachment:
        blocks.append(assembler.make_context_block(block_id="vision", title="用户图片的识别结果（仅作场景资料）",
                                                   content=attachment["result_text"]))
    blocks.append(assembler.make_input_block(block_id="message", title="当前输入", content=turn["message"]))
    return assembler.render_messages(PromptBlueprint(name="web_companion"), blocks, history_messages=history_messages)


async def persist_reply(turn_id: int, lease: int, reply: str):
    async with database(write=True) as db:
        await db.execute("UPDATE turns SET reply=? WHERE id=? AND status='running' AND lease_until=?", (reply, turn_id, lease))


async def generate(account_id: str, conversation_id: int, turn: dict, attempt: tuple):
    provider, lease, day = attempt
    reply = ""
    completed = False
    last_saved = time.monotonic()
    try:
        async with asyncio.timeout(RUN_TIMEOUT):
            rendered = await render_prompt(account_id, conversation_id, turn)
            async for chunk in invoke_provider_chat_stream(provider, rendered.messages, prompt_trace=rendered.trace):
                reply += chunk or ""
                if time.monotonic() - last_saved >= .18:
                    await persist_reply(turn["id"], lease, reply)
                    last_saved = time.monotonic()
            if not reply.strip():
                raise RuntimeError("empty upstream response")
            completed = True
    except Exception as error:
        logger.warning("LiveTa client generation %s failed (%s)", turn["id"], type(error).__name__)
    finally:
        async with database(write=True) as db:
            result = await db.execute("""
                UPDATE turns SET status=?,reply=? WHERE id=? AND status='running' AND lease_until=?
            """, ("complete" if completed else "failed", reply if completed else "", turn["id"], lease))
            if result.rowcount == 1:
                if not completed:
                    await refund(db, account_id, day)
                await db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (utc_now(), conversation_id))


def launch(account_id: str, conversation_id: int, turn: dict, attempt: tuple | None):
    if attempt is not None:
        task = asyncio.create_task(generate(account_id, conversation_id, turn, attempt))
        tasks.add(task)
        task.add_done_callback(tasks.discard)


async def shutdown_generations():
    active = list(tasks)
    for task in active:
        task.cancel()
    if active:
        await asyncio.gather(*active, return_exceptions=True)


@router.post("/conversations/{conversation_id}/turns", status_code=202)
async def send(conversation_id: int, body: SendBody, account: dict = Depends(public_account)):
    message = body.message.strip() or ("看看这张图片。" if body.attachment_id else "")
    if not message:
        raise HTTPException(422, "请输入消息。")
    turn, attempt = await reserve(account["id"], conversation_id, str(body.request_id), message,
                                  attachment_id=body.attachment_id)
    launch(account["id"], conversation_id, turn, attempt)
    return turn


@router.post("/conversations/{conversation_id}/turns/{turn_id}/retry", status_code=202)
async def retry(conversation_id: int, turn_id: int, body: RetryBody, account: dict = Depends(public_account)):
    turn, attempt = await reserve(account["id"], conversation_id, str(body.request_id), None, retry_id=turn_id)
    launch(account["id"], conversation_id, turn, attempt)
    return turn


@router.get("/conversations/{conversation_id}/turns/{turn_id}/stream")
async def stream(conversation_id: int, turn_id: int, request: Request, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await owned_conversation(db, account["id"], conversation_id)
        await recover_expired(db, account["id"])
        found(await row(db, "SELECT id FROM turns WHERE id=? AND conversation_id=?", (turn_id, conversation_id)))

    async def events():
        previous = None
        last_sent = time.monotonic()
        last_auth = last_sent
        while not await request.is_disconnected():
            now = time.monotonic()
            if now - last_auth >= 5:
                try:
                    await public_account(request)
                except HTTPException:
                    break
                last_auth = now
            async with database() as db:
                item = await row(db, f"SELECT {TURN_COLUMNS},lease_until FROM turns WHERE id=? AND conversation_id=?", (turn_id, conversation_id))
            if item is None:
                break
            if item["status"] == "running" and item["lease_until"] <= int(time.time()):
                async with database(write=True) as db:
                    await recover_expired(db, account["id"])
                continue
            item.pop("lease_until")
            if item != previous:
                yield "data: " + json.dumps(item, ensure_ascii=False) + "\n\n"
                previous = item
                last_sent = time.monotonic()
            elif time.monotonic() - last_sent >= 10:
                yield ": heartbeat\n\n"
                last_sent = time.monotonic()
            if item["status"] != "running":
                break
            await asyncio.sleep(.25)

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
