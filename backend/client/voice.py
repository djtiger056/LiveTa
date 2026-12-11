from __future__ import annotations

import asyncio
import logging
import os
import secrets
import time
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket
from starlette.websockets import WebSocketDisconnect, WebSocketState

from backend.config import config
from backend.voice_gateway.omni_client import OmniClient, OmniTransportError
from backend.voice_gateway.tts_client import TTSClient

from . import chat, media
from .auth import COOKIE, digest, public_account, session_account
from .store import LIVE_CALL, database, owned_conversation, row, utc_now

router = APIRouter(prefix="/api/client", tags=["client-voice"])
logger = logging.getLogger(__name__)
CALL_LIMIT = 2
CALL_SECONDS = 300
CONNECT_SECONDS = 25
MAX_PCM = 30 * 16000 * 2


@router.post("/conversations/{conversation_id}/call", status_code=201)
async def start_call(conversation_id: int, request: Request, account: dict = Depends(public_account)):
    account_id = account["id"]
    token, call_id = secrets.token_urlsafe(32), uuid4().hex
    now = int(time.time())
    day, _ = chat.quota_period()
    async with database(write=True) as db:
        conversation = await owned_conversation(db, account_id, conversation_id)
        media.require_capability("call")
        if conversation["archived"]:
            raise HTTPException(409, "请先恢复已归档的会话。")
        await chat.recover_expired(db, account_id)
        if await row(db, "SELECT id FROM turns WHERE conversation_id=? AND status='running'", (conversation_id,)):
            raise HTTPException(409, "请等待当前回复完成。")
        if await row(db, f"SELECT 1 FROM client_calls WHERE account_id=? AND {LIVE_CALL}", (account_id,)):
            raise HTTPException(409, "请先结束当前通话。")
        used = await row(db, """
            SELECT coalesce(sum(used),0) AS used FROM client_feature_usage
            WHERE account_id=? AND kind='call' AND quota_day=?
        """, (account_id, day))
        if used["used"] >= CALL_LIMIT:
            raise HTTPException(429, "今日通话额度已用完。")
        await db.execute("""
            INSERT INTO client_calls(id,account_id,conversation_id,session_digest,token_digest,token_expires,
                                     deadline,quota_day,status) VALUES(?,?,?,?,?,?,?,?,'pending')
        """, (call_id, account_id, conversation_id, digest(request.cookies[COOKIE]), digest(token),
              now + CONNECT_SECONDS, now + CONNECT_SECONDS, day))
    return {"id": call_id, "token": token, "seconds": CALL_SECONDS}


@router.delete("/calls/{call_id}", status_code=204)
async def cancel_pending(call_id: str, request: Request, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await db.execute("""
            UPDATE client_calls SET status='ended' WHERE id=? AND account_id=? AND session_digest=? AND status='pending'
        """, (call_id, account["id"], digest(request.cookies[COOKIE])))


async def accept_call(socket: WebSocket, call_id: str):
    scheme = "https" if socket.url.scheme == "wss" else "http"
    expected = (os.getenv("LIVETA_CLIENT_ORIGIN") or f"{scheme}://{socket.url.netloc}").rstrip("/")
    protocols = socket.scope.get("subprotocols", ())
    if socket.headers.get("origin") != expected or len(protocols) != 2 or protocols[0] != "liveta-call":
        return None
    if len(protocols[1]) != 43 or not media.capabilities()["call"]:
        return None
    session_token = socket.cookies.get(COOKIE, "")
    account = await session_account(session_token)
    async with database(write=True) as db:
        call = await row(db, """
            SELECT s.* FROM client_calls s JOIN conversations c ON c.id=s.conversation_id
            WHERE s.id=? AND s.account_id=? AND s.session_digest=? AND s.token_digest=?
              AND s.status='pending' AND s.token_expires>unixepoch() AND c.archived=0
        """, (call_id, account["id"], digest(session_token), digest(protocols[1])))
        if call:
            await db.execute("UPDATE client_calls SET status='active',deadline=unixepoch()+? WHERE id=?",
                             (CALL_SECONDS, call_id))
    return call


async def save_call_turn(call: dict, user_text: str, reply: str):
    now = utc_now()
    async with database(write=True) as db:
        entry = await db.execute("""
            UPDATE client_calls SET turns=turns+1 WHERE id=? AND status='active' AND deadline>unixepoch()
        """, (call["id"],))
        if entry.rowcount != 1:
            return
        await db.execute("""
            INSERT INTO turns(conversation_id,message,reply,status,quota_day,lease_until,created_at,source)
            VALUES(?,?,?,'complete','',0,?,'call')
        """, (call["conversation_id"], user_text, reply, now))
        await db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (now, call["conversation_id"]))


async def voice_turn(socket: WebSocket, call: dict, audio: bytes):
    cfg = config.voice_gateway_config
    omni = OmniClient(cfg.omni.model_copy(update={"turn_detection_type": "none"}))
    qwen = config.tts_config.get("qwen") or {}
    tts_config = cfg.tts.model_copy(update={
        "api_key": cfg.tts.api_key or qwen.get("api_key") or "",
        "voice": cfg.tts.voice or qwen.get("voice_id") or "",
    })
    tts = TTSClient(None, cfg.model_copy(update={"tts": tts_config})) if cfg.tts.realtime_enabled else None
    try:
        async with asyncio.timeout(min(75, cfg.omni.request_timeout_seconds + 15)):
            rendered = await chat.render_prompt(call["account_id"], call["conversation_id"],
                                                {"id": 2**63 - 1, "message": ""})
            instructions = "\n\n".join(f"{item['role']}: {item['content']}" for item in rendered.messages)
            if not await omni.connect(instructions=instructions + "\n请用适合语音对话的简短中文回复。"):
                raise RuntimeError("Omni connection failed")
            await omni.send_audio(audio)
            await omni.commit_audio()
            reply = ""
            async for delta in omni.stream_response(fallback_prompt="", require_complete=True):
                reply += delta[:6000 - len(reply)]
                await socket.send_json({"event": "delta", "text": delta[:6000]})
            reply = reply.strip()
            if not reply:
                raise ValueError("empty reply")
            transcript = (await omni.get_last_input_text(wait_seconds=1)).strip()[:6000]
            await save_call_turn(call, transcript, reply)
            await socket.send_json({"event": "transcript", "user": transcript, "text": reply})
            if tts:
                if not await tts.connect():
                    raise RuntimeError("TTS connection failed")
                await socket.send_json({"event": "audio", "rate": cfg.audio.output_sample_rate})
                async for frame in tts.synthesize_stream(reply, user_id=call["account_id"], frame_bytes=640):
                    await socket.send_bytes(frame)
            else:
                _, (_, encoded) = await media.provider_result({"kind": "tts", "prompt": reply}, None)
                await socket.send_json({"event": "audio", "rate": 0})
                await socket.send_bytes(encoded)
    except (OmniTransportError, RuntimeError, OSError, ValueError, TimeoutError) as exc:
        logger.info("Web voice turn unavailable (%s)", type(exc).__name__)
        await socket.send_json({"event": "error", "text": "本轮语音服务暂不可用，请重试。"})
    finally:
        await omni.close()
        if tts:
            await tts.close()
    await socket.send_json({"event": "idle"})


async def receive_call(socket: WebSocket, call: dict):
    audio = bytearray()
    turn: asyncio.Task | None = None
    muted = False
    try:
        await socket.send_json({"event": "ready", "seconds": CALL_SECONDS})
        while True:
            message = await socket.receive()
            if message["type"] == "websocket.disconnect" or message.get("text") == "hangup":
                return
            if turn and turn.done():
                await turn
                turn = None
            control = message.get("text")
            if control == "interrupt":
                if turn:
                    turn.cancel()
                    await asyncio.gather(turn, return_exceptions=True)
                    turn = None
                audio.clear()
                await socket.send_json({"event": "clear"})
            elif control in ("mute", "unmute"):
                muted = control == "mute"
                if muted:
                    audio.clear()
            elif control == "send" and not turn and not muted:
                if len(audio) >= 3200:
                    turn = asyncio.create_task(voice_turn(socket, call, bytes(audio)))
                else:
                    await socket.send_json({"event": "error", "text": "录音太短，请再说一次。"})
                    await socket.send_json({"event": "idle"})
                audio.clear()
            elif (pcm := message.get("bytes")) and not turn and not muted:
                if len(pcm) <= 16384 and len(pcm) % 2 == 0 and len(audio) + len(pcm) <= MAX_PCM:
                    audio.extend(pcm)
    finally:
        if turn:
            turn.cancel()
            await asyncio.gather(turn, return_exceptions=True)


@router.websocket("/calls/{call_id}/socket")
async def call_socket(socket: WebSocket, call_id: str):
    try:
        call = await accept_call(socket, call_id)
    except HTTPException:
        call = None
    if not call:
        await socket.close(code=1008)
        return
    try:
        await socket.accept(subprotocol="liveta-call")
        async with asyncio.timeout(CALL_SECONDS):
            await receive_call(socket, call)
    except TimeoutError:
        await socket.send_json({"event": "ended", "text": "已达到本次通话时限。"})
    except (RuntimeError, OSError, WebSocketDisconnect):
        pass
    finally:
        async with database(write=True) as db:
            await db.execute("UPDATE client_calls SET status='ended' WHERE id=?", (call_id,))
        if socket.client_state != WebSocketState.DISCONNECTED:
            try:
                await socket.close()
            except (RuntimeError, WebSocketDisconnect):
                pass
