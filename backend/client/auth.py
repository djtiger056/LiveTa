from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import logging
import ssl
import os
import re
import secrets
import smtplib
import time
from datetime import date
from email.message import EmailMessage
from typing import Literal
from urllib.parse import quote

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from PIL import Image, ImageDraw, ImageFont
from pydantic import BaseModel, Field
from starlette.requests import HTTPConnection

from .store import database, database_path, put_asset, row

router = APIRouter(prefix="/api/client/auth", tags=["client-auth"])
COOKIE = "liveta_client_session"
COOKIE_PATH = "/api/client"
SESSION_TTL = 7 * 24 * 3600
REGISTRATION_COOKIE = "liveta_registration"
CHALLENGE_TTL = 300
CHALLENGE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
PASSWORD = PasswordHasher()
logger = logging.getLogger(__name__)
EMAIL_PATTERN = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost"}


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


async def same_origin(request: Request):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        expected = (os.getenv("LIVETA_CLIENT_ORIGIN") or str(request.base_url)).rstrip("/")
        if request.headers.get("x-liveta-client") != "1" or (origin and origin != expected):
            raise HTTPException(403, "请求来源无效。")


async def public_account(request: Request, _: None = Depends(same_origin)) -> dict:
    return await session_account(request.cookies.get(COOKIE, ""))


async def session_account(token: str) -> dict:
    if not token:
        raise HTTPException(401, "请先登录。")
    async with database() as db:
        account = await row(db, """
            SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.account_id
            WHERE s.digest=? AND s.expires>? AND a.verified=1 AND a.auth_version=s.auth_version
        """, (digest(token), int(time.time())))
    if account is None:
        raise HTTPException(401, "登录已过期，请重新登录。")
    return account


def profile(account: dict) -> dict:
    return {key: account[key] for key in ("id", "email", "nickname", "avatar", "gender", "birthday", "signature")}


class EmailBody(BaseModel):
    email: str = Field(max_length=254)


class Credentials(EmailBody):
    password: str = Field(min_length=1, max_length=128)


class ChallengeBody(EmailBody):
    challenge_id: str = Field(min_length=32, max_length=64)
    challenge_answer: str = Field(min_length=1, max_length=16)


class RegistrationBody(ChallengeBody):
    nickname: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=10, max_length=128)


class LinkBody(BaseModel):
    token: str = Field(min_length=24, max_length=128)


class ResetBody(LinkBody):
    password: str = Field(min_length=10, max_length=128)


class VerifyBody(LinkBody):
    password: str = Field(default="", max_length=128)
    nickname: str = Field(default="", max_length=32)


class ChangeBody(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=10, max_length=128)


class ProfileBody(BaseModel):
    nickname: str | None = Field(default=None, min_length=1, max_length=32)
    gender: Literal["", "male", "female", "other", "private"] | None = None
    birthday: date | None = None
    signature: str | None = Field(default=None, max_length=160)
    remove_avatar: bool = False


def normalize_email(value: str) -> str:
    email = value.strip().lower()
    if not EMAIL_PATTERN.fullmatch(email):
        raise HTTPException(422, "请输入有效的邮箱。")
    return email


def password_matches(hashed: str, supplied: str) -> bool:
    try:
        return PASSWORD.verify(hashed, supplied)
    except (VerificationError, InvalidHashError):
        return False


async def rate_limit(request: Request, action: str, email: str = ""):
    now = int(time.time())
    host = request.client.host if request.client else "unknown"
    rules = [(action + ":ip:" + host, 30, 900)]
    if email:
        rules.append((action + ":account:" + digest(email), 8 if action == "login" else 4, 900))
    retry_after = 0
    async with database(write=True) as db:
        await db.execute("DELETE FROM rate_limits WHERE expires<=?", (now,))
        for bucket, limit, window in rules:
            start = now - now % window
            await db.execute("""
                INSERT INTO rate_limits(bucket,window,hits,expires) VALUES(?,?,1,?)
                ON CONFLICT(bucket,window) DO UPDATE SET hits=hits+1
            """, (bucket, start, start + window))
            counter = await row(db, "SELECT hits FROM rate_limits WHERE bucket=? AND window=?", (bucket, start))
            if counter["hits"] > limit:
                retry_after = max(retry_after, start + window - now)
    if retry_after:
        raise HTTPException(429, "操作太频繁，请稍后重试。", headers={"Retry-After": str(retry_after)})


def challenge_image(answer: str) -> str:
    randomness = secrets.SystemRandom()
    image = Image.new("RGB", (218, 58), "#fff5ef")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default()
    for _ in range(140):
        draw.point((randomness.randrange(image.width), randomness.randrange(image.height)), fill="#ce9d99")
    for index, character in enumerate(answer):
        glyph = Image.new("RGBA", (12, 15))
        ImageDraw.Draw(glyph).text((3, 2), character, font=font, fill="#572434")
        glyph = glyph.resize((36, 45), Image.Resampling.BICUBIC).rotate(
            randomness.randint(-20, 20), resample=Image.Resampling.BICUBIC,
        )
        image.paste(glyph, (8 + 34 * index, 4 + randomness.randint(0, 5)), glyph)
    for _ in range(3):
        draw.line((0, randomness.randrange(58), 217, randomness.randrange(58)), fill="#bd8d8e")
    result = io.BytesIO()
    image.save(result, format="PNG")
    return "data:image/png;base64," + base64.b64encode(result.getvalue()).decode("ascii")


@router.post("/registration-challenge", dependencies=[Depends(same_origin)])
async def new_challenge(request: Request):
    await rate_limit(request, "registration-challenge")
    challenge_id = secrets.token_urlsafe(32)
    answer = "".join(secrets.choice(CHALLENGE_ALPHABET) for _ in range(6))
    now = int(time.time())
    async with database(write=True) as db:
        await db.execute("DELETE FROM registration_challenges WHERE expires<=?", (now,))
        await db.execute("INSERT INTO registration_challenges VALUES(?,?,?)",
                         (digest(challenge_id), digest(challenge_id + answer), now + CHALLENGE_TTL))
    return {"id": challenge_id, "image": await asyncio.to_thread(challenge_image, answer)}


async def consume_challenge(body: ChallengeBody):
    key = digest(body.challenge_id)
    async with database(write=True) as db:
        challenge = await row(db, "SELECT answer_digest FROM registration_challenges WHERE id=? AND expires>?",
                              (key, int(time.time())))
        await db.execute("DELETE FROM registration_challenges WHERE id=?", (key,))
    answer = digest(body.challenge_id + body.challenge_answer.strip().upper())
    if not challenge or not secrets.compare_digest(challenge["answer_digest"], answer):
        raise HTTPException(400, "验证码错误或已失效，请输入新验证码。")


def is_loopback(request: HTTPConnection) -> bool:
    return bool(
        request.url.hostname in LOOPBACK_HOSTS and request.client
        and request.client.host in LOOPBACK_HOSTS
        and not any(name in request.headers for name in ("forwarded", "x-forwarded-for", "x-real-ip"))
    )


def mail_settings(request: Request) -> tuple[str, bool]:
    local = os.getenv("LIVETA_CLIENT_MAIL_MODE") == "outbox"
    origin = os.getenv("LIVETA_CLIENT_ORIGIN", "").rstrip("/")
    if local and is_loopback(request):
        return origin or str(request.base_url).rstrip("/"), True
    if not (origin.startswith("https://") and os.getenv("LIVETA_SMTP_HOST") and os.getenv("LIVETA_SMTP_FROM")):
        raise HTTPException(503, "邮件服务尚未配置。")
    return origin, False


def deliver_mail(email: str, purpose: str, url: str, local: bool, ticket: str):
    message = EmailMessage()
    message["To"] = email
    message["From"] = os.getenv("LIVETA_SMTP_FROM", "liveta@localhost")
    message["Subject"] = "LiveTa 邮箱验证" if purpose == "verify" else "LiveTa 密码重置"
    message.set_content("请打开以下一次性链接完成操作。\n\n" + url + "\n\n如果这不是你的操作，可以忽略此邮件。")
    if local:
        directory = database_path().parent / "mail"
        directory.mkdir(parents=True, exist_ok=True)
        (directory / (ticket + ".eml")).write_bytes(message.as_bytes())
        return
    port = int(os.getenv("LIVETA_SMTP_PORT", "465"))
    with smtplib.SMTP_SSL(os.environ["LIVETA_SMTP_HOST"], port, timeout=12, context=ssl.create_default_context()) as server:
        if os.getenv("LIVETA_SMTP_USER"):
            server.login(os.environ["LIVETA_SMTP_USER"], os.environ["LIVETA_SMTP_PASSWORD"])
        server.send_message(message)


async def issue_link(account: dict, purpose: str, origin: str, local: bool):
    token = secrets.token_urlsafe(32)
    ticket = digest(token)
    expires = int(time.time()) + (86400 if purpose == "verify" else 1800)
    async with database(write=True) as db:
        if purpose == "verify":
            current = await row(db, "SELECT verified,auth_version FROM accounts WHERE id=?", (account["id"],))
            if not current or current["verified"] or current["auth_version"] != account["auth_version"]:
                return
        await db.execute("""
            INSERT INTO email_links(digest,account_id,purpose,expires) VALUES(?,?,?,?)
            ON CONFLICT(account_id,purpose) DO UPDATE SET digest=excluded.digest, expires=excluded.expires
        """, (ticket, account["id"], purpose, expires))
    route = "verify-email" if purpose == "verify" else "reset-password"
    try:
        await asyncio.to_thread(deliver_mail, account["email"], purpose, f"{origin}/app/{route}#token={quote(token)}", local, ticket)
    except (OSError, smtplib.SMTPException, KeyError, ValueError):
        async with database(write=True) as db:
            await db.execute("DELETE FROM email_links WHERE digest=?", (ticket,))
        logger.warning("LiveTa could not deliver a %s email", purpose)


async def linked_account(db, token: str, purpose: str) -> dict:
    account = await row(db, """
        SELECT a.* FROM email_links l JOIN accounts a ON a.id=l.account_id
        WHERE l.digest=? AND l.purpose=? AND l.expires>? AND a.verified=?
    """, (digest(token), purpose, int(time.time()), int(purpose == "reset")))
    if account is None:
        raise HTTPException(400, "链接无效或已过期，请重新获取。")
    return account


async def token_account(db, token: str, purpose: str) -> dict:
    account = await linked_account(db, token, purpose)
    await db.execute("DELETE FROM email_links WHERE digest=?", (digest(token),))
    return account


async def replace_password(db, account_id: str, password_hash: str):
    await db.execute("UPDATE accounts SET password_hash=?, auth_version=auth_version+1 WHERE id=?", (password_hash, account_id))
    await db.execute("DELETE FROM sessions WHERE account_id=?", (account_id,))
    await db.execute("DELETE FROM email_links WHERE account_id=? AND purpose='reset'", (account_id,))


@router.post("/register", dependencies=[Depends(same_origin)])
async def register(body: RegistrationBody, request: Request, response: Response, background: BackgroundTasks):
    email = normalize_email(body.email)
    nickname = body.nickname.strip()
    if not nickname:
        raise HTTPException(422, "昵称不能为空。")
    await consume_challenge(body)
    await rate_limit(request, "verify", email)
    origin, local = mail_settings(request)
    password_hash = await asyncio.to_thread(PASSWORD.hash, body.password)
    proof = secrets.token_urlsafe(32)
    async with database(write=True) as db:
        await db.execute("""
            INSERT INTO accounts(id,email,nickname,password_hash,registration_proof) VALUES(?,?,?,?,?)
            ON CONFLICT(email) DO UPDATE SET nickname=excluded.nickname,password_hash=excluded.password_hash,
                registration_proof=excluded.registration_proof,auth_version=accounts.auth_version+1
            WHERE accounts.verified=0
        """, (secrets.token_hex(16), email, nickname, password_hash, digest(proof)))
        account = await row(db, "SELECT * FROM accounts WHERE email=?", (email,))
        if not account["verified"]:
            await db.execute("DELETE FROM email_links WHERE account_id=? AND purpose='verify'", (account["id"],))
            background.add_task(issue_link, account, "verify", origin, local)
    secure = request.url.scheme == "https" or origin.startswith("https://")
    response.set_cookie(REGISTRATION_COOKIE, proof, max_age=86400, path=COOKIE_PATH,
                        httponly=True, secure=secure, samesite="lax")
    return {"ok": True}


@router.post("/resend", dependencies=[Depends(same_origin)])
async def resend(body: ChallengeBody, request: Request, background: BackgroundTasks):
    await consume_challenge(body)
    return await send_link(body, "verify", request, background)


@router.post("/forgot", dependencies=[Depends(same_origin)])
async def forgot(body: EmailBody, request: Request, background: BackgroundTasks):
    return await send_link(body, "reset", request, background)


async def send_link(body: EmailBody, purpose: str, request: Request, background: BackgroundTasks):
    email = normalize_email(body.email)
    await rate_limit(request, purpose, email)
    origin, local = mail_settings(request)
    async with database() as db:
        account = await row(db, "SELECT * FROM accounts WHERE email=? AND verified=?", (email, int(purpose == "reset")))
    if account:
        background.add_task(issue_link, account, purpose, origin, local)
    return {"ok": True}


def registration_mode(account: dict, request: Request) -> str:
    if not account["password_hash"]:
        return "legacy"
    proof = request.cookies.get(REGISTRATION_COOKIE, "")
    if proof and secrets.compare_digest(account["registration_proof"], digest(proof)):
        return "confirm"
    return "password"


@router.post("/verify-status", dependencies=[Depends(same_origin)])
async def verification_status(body: LinkBody, request: Request):
    await rate_limit(request, "verify-link")
    async with database() as db:
        account = await linked_account(db, body.token, "verify")
    return {"mode": registration_mode(account, request)}


@router.post("/verify", dependencies=[Depends(same_origin)])
async def verify_email(body: VerifyBody, request: Request, response: Response):
    await rate_limit(request, "verify-link")
    async with database() as db:
        pending = await linked_account(db, body.token, "verify")
    mode = registration_mode(pending, request)
    nickname, password_hash = pending["nickname"], pending["password_hash"]
    if mode == "legacy":
        nickname = body.nickname.strip()
        if not nickname or len(body.password) < 10:
            raise HTTPException(422, "请输入昵称和至少 10 位的密码。")
        password_hash = await asyncio.to_thread(PASSWORD.hash, body.password)
    if mode == "password" and not await asyncio.to_thread(password_matches, password_hash, body.password):
        raise HTTPException(400, "请输入注册时设置的密码。")
    async with database(write=True) as db:
        account = await token_account(db, body.token, "verify")
        if account["auth_version"] != pending["auth_version"]:
            raise HTTPException(400, "链接无效或已过期，请重新获取。")
        await replace_password(db, account["id"], password_hash)
        await db.execute("UPDATE accounts SET verified=1,nickname=?,registration_proof='' WHERE id=?",
                         (nickname, account["id"]))
    if mode == "confirm":
        response.delete_cookie(REGISTRATION_COOKIE, path=COOKIE_PATH)
    return {"ok": True}


@router.post("/reset", dependencies=[Depends(same_origin)])
async def reset_password(body: ResetBody, request: Request):
    await rate_limit(request, "reset-link")
    password_hash = await asyncio.to_thread(PASSWORD.hash, body.password)
    async with database(write=True) as db:
        account = await token_account(db, body.token, "reset")
        await replace_password(db, account["id"], password_hash)
    return {"ok": True}


@router.post("/login", dependencies=[Depends(same_origin)])
async def login(body: Credentials, request: Request, response: Response):
    email = normalize_email(body.email)
    await rate_limit(request, "login", email)
    async with database() as db:
        account = await row(db, "SELECT * FROM accounts WHERE email=?", (email,))
    if account is None or not account["verified"]:
        await asyncio.to_thread(PASSWORD.hash, body.password)
        raise HTTPException(401, "邮箱或密码不正确。")
    if not await asyncio.to_thread(password_matches, account["password_hash"], body.password):
        raise HTTPException(401, "邮箱或密码不正确。")
    token = secrets.token_urlsafe(32)
    async with database(write=True) as db:
        now = int(time.time())
        current = await row(db, "SELECT auth_version FROM accounts WHERE id=?", (account["id"],))
        if current["auth_version"] != account["auth_version"]:
            raise HTTPException(401, "邮箱或密码不正确。")
        await db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
        await db.execute("INSERT INTO sessions VALUES(?,?,?,?)",
                         (digest(token), account["id"], now + SESSION_TTL, account["auth_version"]))
    secure = request.url.scheme == "https" or os.getenv("LIVETA_CLIENT_ORIGIN", "").startswith("https://")
    response.set_cookie(COOKIE, token, max_age=SESSION_TTL, path=COOKIE_PATH, httponly=True, secure=secure, samesite="lax")
    return profile(account)


@router.get("/me")
async def me(account: dict = Depends(public_account)):
    return profile(account)


@router.patch("/me")
async def update_profile(body: ProfileBody, account: dict = Depends(public_account)):
    return await save_profile(body, account)


async def save_profile(body: ProfileBody, account: dict, image: tuple[str, bytes] | None = None):
    updates = {}
    if "nickname" in body.model_fields_set:
        nickname = (body.nickname or "").strip()
        if not nickname:
            raise HTTPException(422, "昵称不能为空。")
        updates["nickname"] = nickname
    if "gender" in body.model_fields_set:
        updates["gender"] = body.gender or ""
    if "birthday" in body.model_fields_set:
        if body.birthday and body.birthday > date.today():
            raise HTTPException(422, "生日不能晚于今天。")
        updates["birthday"] = body.birthday.isoformat() if body.birthday else None
    if "signature" in body.model_fields_set:
        updates["signature"] = (body.signature or "").strip()
    if image and body.remove_avatar:
        raise HTTPException(422, "请选择更换或移除头像。")
    if not updates and not image and not body.remove_avatar:
        raise HTTPException(422, "请至少修改一项资料。")
    account_id = account["id"]
    async with database(write=True) as db:
        current = await row(db, "SELECT * FROM accounts WHERE id=?", (account_id,))
        if current is None or current["auth_version"] != account["auth_version"]:
            raise HTTPException(401, "登录已失效，请重新登录。")
        if image:
            updates["avatar"] = "upload:" + await put_asset(db, account_id, *image)
        elif body.remove_avatar:
            updates["avatar"] = ""
        fields = ",".join(f"{field}=?" for field in updates)
        await db.execute(f"UPDATE accounts SET {fields} WHERE id=?", (*updates.values(), account_id))
        if "avatar" in updates and current["avatar"].startswith("upload:"):
            await db.execute("DELETE FROM media_assets WHERE id=? AND account_id=?",
                             (current["avatar"].removeprefix("upload:"), account_id))
    return profile({**current, **updates})


@router.post("/password")
async def change_password(body: ChangeBody, request: Request, response: Response, account: dict = Depends(public_account)):
    await rate_limit(request, "change", account["email"])
    if not await asyncio.to_thread(password_matches, account["password_hash"], body.current_password):
        raise HTTPException(400, "当前密码不正确。")
    password_hash = await asyncio.to_thread(PASSWORD.hash, body.password)
    async with database(write=True) as db:
        current = await row(db, "SELECT auth_version FROM accounts WHERE id=?", (account["id"],))
        if current["auth_version"] != account["auth_version"]:
            raise HTTPException(401, "登录已失效，请重新登录。")
        await replace_password(db, account["id"], password_hash)
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    return {"ok": True}


@router.post("/logout", dependencies=[Depends(same_origin)])
async def logout(request: Request, response: Response):
    if token := request.cookies.get(COOKIE):
        async with database(write=True) as db:
            await db.execute("DELETE FROM sessions WHERE digest=?", (digest(token),))
    response.delete_cookie(COOKIE, path=COOKIE_PATH)
    return {"ok": True}
