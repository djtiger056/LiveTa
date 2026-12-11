from __future__ import annotations

import asyncio
import hashlib
import io
import ipaddress
import json
import logging
import re
import time
import wave
from pathlib import Path
from typing import Literal
from uuid import uuid4

import aiohttp
from aiohttp.resolver import DefaultResolver
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import RedirectResponse, Response
from PIL import Image, ImageOps
from pydantic import BaseModel, Field, UUID4, ValidationError
from yarl import URL

from backend.asr.config import ASRConfig
from backend.asr.manager import ASRManager
from backend.config import config
from backend.emote import EmoteManager
from backend.image_gen.manager import ImageGenerationManager
from backend.prompt_enhancer import get_enhancer
from backend.tts.manager import TTSManager
from backend.video_gen.manager import VideoGenerationManager
from backend.vision.manager import VisionRecognitionManager

from .auth import ProfileBody, public_account, save_profile
from .chat import quota_period
from .store import database, found, owned_character, owned_conversation, put_asset, row, rows, utc_now

router = APIRouter(prefix="/api/client", tags=["client-media"])
logger = logging.getLogger(__name__)
LIMITS = {"vision": 20, "asr": 20, "tts": 20, "image": 5, "video": 1}
TIMEOUTS = {"vision": 100, "asr": 75, "tts": 100, "image": 180, "video": 650, "schedule": 120}
IMAGE_LIMIT = 5 * 1024 * 1024
VIDEO_LIMIT = 48 * 1024 * 1024
JOB_PUBLIC = ("id", "kind", "prompt", "status", "asset_id", "result_text", "created_at")
tasks: set[asyncio.Task] = set()


class GenerateBody(BaseModel):
    request_id: UUID4
    kind: Literal["image", "video"]
    prompt: str = Field(min_length=1, max_length=1500)


class JobRequest(BaseModel):
    request_id: UUID4


class EmoteBody(BaseModel):
    request_id: UUID4
    emote_id: str = Field(pattern=r"^[a-f0-9]{32}$")


def key_present(value) -> bool:
    key = str(value or "").strip().lower()
    return bool(key) and not key.startswith(("replace-with", "your_", "your-", "<"))


def capabilities() -> dict[str, bool]:
    asr = config.asr_config
    tts = config.tts_config
    tts_settings = tts.get(tts.get("provider", "qihang")) or {}
    vision = config.vision_config
    image = config.image_gen_config
    video = config.video_gen_config
    call = config.voice_gateway_config
    llm = config.llm_config
    llm_settings = llm.get(llm.get("provider", "openai")) or {}
    image_providers = [image.provider]
    if image.enable_fallback:
        image_providers.append(image.fallback_provider)
    return {
        "vision": vision.enabled and key_present(vision.modelscope.api_key),
        "asr": asr.enabled and key_present(getattr(getattr(asr, asr.provider, None), "api_key", None)),
        "tts": bool(tts.get("enabled")) and key_present(tts_settings.get("api_key")) and (
            tts.get("provider") != "qwen" or bool(tts_settings.get("voice_id"))
        ),
        "image": image.enabled and any(
            key_present(getattr(getattr(image, provider, None), "api_key", None))
            for provider in image_providers if provider
        ),
        "video": video.enabled and key_present(video.video_api.api_key),
        "call": call.enabled and call.omni.realtime_enabled and key_present(call.omni.api_key)
        and call.tts.enabled and (
            (call.tts.realtime_enabled and key_present(call.tts.api_key or tts.get("qwen", {}).get("api_key"))
             and bool(call.tts.voice or tts.get("qwen", {}).get("voice_id")))
            or (not call.tts.realtime_enabled and bool(tts.get("enabled")) and key_present(tts_settings.get("api_key")))
        ),
        "schedule": key_present(llm.get("api_key") or llm_settings.get("api_key")),
        "emote": config.emote_config.enabled,
    }


def require_capability(kind: str) -> None:
    if not capabilities().get(kind):
        raise HTTPException(503, "这项服务暂未配置或已停用。")


def public_job(job: dict) -> dict:
    return {key: job[key] for key in JOB_PUBLIC}


def fingerprint(*values) -> str:
    return hashlib.sha256(json.dumps(values, ensure_ascii=False).encode()).hexdigest()


async def recover_jobs(db, account_id: str | None = None) -> None:
    await db.execute("""
        UPDATE client_jobs SET status='failed'
        WHERE status='running' AND lease_until<=? AND (? IS NULL OR account_id=?)
    """, (int(time.time()), account_id, account_id))
    await clear_job_input(db, account_id)


async def clear_job_input(db, account_id: str | None = None) -> None:
    # Recordings are transient. Unsuccessful vision uploads can be resubmitted from the composer.
    expired = await rows(db, """
        SELECT id,input_asset FROM client_jobs
        WHERE input_asset IS NOT NULL AND (status='failed' OR (kind='asr' AND status='complete'))
          AND (? IS NULL OR account_id=?)
    """, (account_id, account_id))
    if expired:
        await db.executemany("UPDATE client_jobs SET input_asset=NULL WHERE id=?", [(item["id"],) for item in expired])
        await db.executemany("DELETE FROM media_assets WHERE id=?", [(item["input_asset"],) for item in expired])


def image_payload(data: bytes, *, sticker: bool = False, max_side: int = 2048) -> tuple[str, bytes]:
    allowed = {"JPEG", "PNG", "WEBP"} | ({"GIF"} if sticker else set())
    try:
        with Image.open(io.BytesIO(data)) as original:
            if original.format not in allowed or original.width * original.height > 20_000_000:
                raise ValueError("unsupported image")
            original.load()
            if sticker and original.format == "GIF":
                return "image/gif", data
            image = ImageOps.exif_transpose(original)
            image.thumbnail((max_side, max_side))
            output = io.BytesIO()
            image.convert("RGBA" if image.has_transparency_data else "RGB").save(output, format="WEBP", quality=88)
            return "image/webp", output.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "图片格式无效或尺寸过大。请选择 JPEG、PNG 或 WebP。") from exc


async def read_avatar_upload(file: UploadFile) -> tuple[str, bytes]:
    data = await file.read(IMAGE_LIMIT + 1)
    if len(data) > IMAGE_LIMIT:
        raise HTTPException(413, "头像图片最大为 5 MB。")
    return await asyncio.to_thread(image_payload, data, max_side=512)


@router.patch("/auth/me/with-avatar")
async def update_profile_with_avatar(profile: str = Form(...), file: UploadFile = File(...),
                                     account: dict = Depends(public_account)):
    try:
        body = ProfileBody.model_validate_json(profile)
    except ValidationError as exc:
        raise HTTPException(422, "请检查个人资料和输入长度。") from exc
    return await save_profile(body, account, await read_avatar_upload(file))


def recording_payload(data: bytes) -> tuple[str, bytes]:
    try:
        with wave.open(io.BytesIO(data)) as recording:
            if (recording.getnchannels(), recording.getsampwidth(), recording.getframerate()) != (1, 2, 16000):
                raise ValueError
            frames = recording.getnframes()
            pcm = recording.readframes(frames)
            if not 0 < frames <= 60 * 16000 or len(pcm) != frames * 2:
                raise ValueError
    except (EOFError, wave.Error, ValueError) as exc:
        raise HTTPException(422, "录音格式无效或超过 60 秒。") from exc
    return "audio/wav", data


async def reserve_job(account_id: str, request_id: str, kind: str, *, conversation_id: int | None = None,
                      character_id: int | None = None, turn_id: int | None = None, prompt: str = "",
                      upload: tuple[str, bytes] | None = None, discriminator: str | None = None):
    stamp = fingerprint(kind, conversation_id, character_id, turn_id, prompt, discriminator)
    day, reset = quota_period()
    async with database(write=True) as db:
        await recover_jobs(db, account_id)
        if conversation_id is not None:
            conversation = await owned_conversation(db, account_id, conversation_id)
        if character_id is not None:
            await owned_character(db, account_id, character_id)
        previous = await row(db, "SELECT * FROM client_jobs WHERE account_id=? AND request_id=?", (account_id, request_id))
        if previous:
            if previous["fingerprint"] != stamp:
                raise HTTPException(409, "这个请求编号已被使用。")
            return previous, False
        if conversation_id is not None and conversation["archived"] and kind != "tts":
            raise HTTPException(409, "请先恢复已归档的会话。")
        if kind == "tts":
            turn = found(await row(db, "SELECT reply FROM turns WHERE id=? AND conversation_id=? AND status='complete' AND reply<>''",
                                   (turn_id, conversation_id)))
            prompt = turn["reply"]
            cached = await row(db, """
                SELECT * FROM client_jobs WHERE account_id=? AND turn_id=? AND kind='tts' AND status IN ('running','complete')
                ORDER BY created_at DESC LIMIT 1
            """, (account_id, turn_id))
            if cached:
                return cached, False
        if kind == "schedule":
            date = json.loads(prompt)["date"]
            cached = await row(db, """
                SELECT * FROM client_jobs WHERE character_id=? AND kind='schedule' AND status='running'
                    AND json_extract(prompt,'$.date')=? ORDER BY created_at DESC LIMIT 1
            """, (character_id, date))
            if cached:
                return cached, False
        require_capability(kind)
        if kind in LIMITS:
            used = (await row(db, """
                SELECT coalesce(sum(used),0) AS n FROM client_feature_usage WHERE account_id=? AND kind=? AND quota_day=?
            """, (account_id, kind, day)))["n"]
            if used >= LIMITS[kind]:
                raise HTTPException(429, f"这项服务的今日额度已用完，将于 {reset} 恢复。")
        if kind != "emote" and await row(db, """
            SELECT 1 FROM client_jobs WHERE account_id=? AND kind=? AND status='running'
        """, (account_id, kind)):
            raise HTTPException(409, "请等待同类任务完成后再试。")
        asset = await put_asset(db, account_id, *upload) if upload else None
        job_id = uuid4().hex
        now = utc_now()
        if kind == "emote":
            await db.execute("""
                INSERT INTO client_jobs(id,account_id,conversation_id,request_id,fingerprint,kind,prompt,status,quota_day,
                                        lease_until,asset_id,result_text,created_at)
                VALUES(?,?,?,?,?,?,?,'complete',?,0,?,?,?)
            """, (job_id, account_id, conversation_id, request_id, stamp, kind, prompt, day, asset, discriminator, now))
            await db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (now, conversation_id))
        else:
            await db.execute("""
                INSERT INTO client_jobs(id,account_id,conversation_id,character_id,turn_id,request_id,fingerprint,
                                        kind,prompt,status,quota_day,lease_until,input_asset,created_at)
                VALUES(?,?,?,?,?,?,?,?,?,'running',?,?,?,?)
            """, (job_id, account_id, conversation_id, character_id, turn_id, request_id, stamp,
                  kind, prompt, day, int(time.time()) + TIMEOUTS[kind] + 20, asset, now))
        return await row(db, "SELECT * FROM client_jobs WHERE id=?", (job_id,)), kind != "emote"


class PublicResolver(DefaultResolver):
    async def resolve(self, host, port=0, family=0):
        addresses = await super().resolve(host, port, family)
        if not addresses or any(not ipaddress.ip_address(item["host"]).is_global for item in addresses):
            raise OSError("non-public video host")
        return addresses


async def fetch_video(url: str) -> tuple[str, bytes]:
    target = URL(url)
    connector = aiohttp.TCPConnector(resolver=PublicResolver(), use_dns_cache=False)
    async with aiohttp.ClientSession(connector=connector, timeout=aiohttp.ClientTimeout(total=70)) as session:
        for _ in range(4):
            if target.scheme != "https" or not target.host or target.user or target.port != 443:
                raise ValueError("invalid video URL")
            try:
                literal = ipaddress.ip_address(target.host)
            except ValueError:
                literal = None
            if literal is not None and not literal.is_global:
                raise ValueError("non-public video address")
            async with session.get(target, allow_redirects=False) as response:
                if response.status in {301, 302, 303, 307, 308} and response.headers.get("Location"):
                    target = target.join(URL(response.headers["Location"]))
                    continue
                response.raise_for_status()
                if response.content_length and response.content_length > VIDEO_LIMIT:
                    raise ValueError("video too large")
                data = bytearray()
                async for chunk in response.content.iter_chunked(256 * 1024):
                    data.extend(chunk)
                    if len(data) > VIDEO_LIMIT:
                        raise ValueError("video too large")
                if data[4:8] == b"ftyp":
                    return "video/mp4", bytes(data)
                if data.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in data[:64]:
                    return "video/webm", bytes(data)
                raise ValueError("unsupported video")
    raise ValueError("too many video redirects")


async def provider_result(job: dict, upload: bytes | None) -> tuple[str, tuple[str, bytes] | None]:
    kind, prompt = job["kind"], job["prompt"]
    if kind == "vision":
        result = await VisionRecognitionManager(config.vision_config).recognize_image(image_data=upload)
        return str(result or "").strip()[:4000], None
    if kind == "asr":
        settings: ASRConfig = config.asr_config
        result = await ASRManager(settings).transcribe_audio(upload, "recording.wav")
        return result.strip()[:6000], None
    if kind == "tts":
        settings = {**config.tts_config, "segment_config": {"enabled": False}}
        audio = await TTSManager(settings).synthesize(prompt)
        if not audio or len(audio) > 12 * 1024 * 1024:
            raise ValueError("empty or oversized audio")
        if audio.startswith(b"RIFF") and audio[8:12] == b"WAVE":
            return "", ("audio/wav", audio)
        if audio.startswith(b"ID3") or (len(audio) > 2 and audio[0] == 255 and audio[1] & 224 == 224):
            return "", ("audio/mpeg", audio)
        raise ValueError("unsupported audio format")
    if kind == "image":
        enhanced = get_enhancer().enhance_prompt(prompt)
        image = await ImageGenerationManager(config.image_gen_config).generate_image(enhanced)
        return "", await asyncio.to_thread(image_payload, image or b"")
    if kind == "video":
        url = await VideoGenerationManager(config.video_gen_config).generate_video(prompt)
        if not url:
            raise ValueError("no video result")
        return "", await fetch_video(url)
    raise ValueError("unknown media job")


async def run_job(job: dict) -> None:
    result = ""
    failure_message = ""
    output = None
    completed = False
    try:
        async with asyncio.timeout(TIMEOUTS[job["kind"]]):
            if job["kind"] == "schedule":
                from .engagement import generate_schedule
                result = await generate_schedule(job)
            else:
                upload = None
                if job["input_asset"]:
                    async with database() as db:
                        asset = found(await row(db, "SELECT data FROM media_assets WHERE id=? AND account_id=?",
                                                (job["input_asset"], job["account_id"])))
                        upload = asset["data"]
                result, output = await provider_result(job, upload)
            if not result and output is None:
                raise ValueError("empty result")
            completed = True
    except Exception as error:
        logger.warning("Web %s job failed (%s)", job["kind"], type(error).__name__)
        if job["kind"] == "schedule":
            cause = error.__cause__ or error.__context__ or error
            if isinstance(error, TimeoutError) or isinstance(cause, TimeoutError):
                failure_message = "模型响应超时，请重试。"
            elif isinstance(cause, aiohttp.ClientConnectionError):
                failure_message = "暂时连不上模型服务，请稍后重试。"
            elif isinstance(error, ValueError) and str(error) == "invalid schedule":
                failure_message = "模型返回的作息不完整，请重新生成。"
            else:
                failure_message = "模型服务未能生成作息，请重试。"
    finally:
        async with database(write=True) as db:
            current = await row(db, "SELECT status FROM client_jobs WHERE id=?", (job["id"],))
            if current and current["status"] == "running":
                if completed and job["kind"] == "schedule":
                    schedule = json.loads(result)
                    await db.execute("""
                        INSERT INTO client_schedules(character_id,local_day,tz,slots,generated_at) VALUES(?,?,?,?,?)
                        ON CONFLICT(character_id,local_day) DO UPDATE SET
                            tz=excluded.tz, slots=excluded.slots, generated_at=excluded.generated_at
                    """, (job["character_id"], schedule["date"], schedule["tz"], json.dumps(schedule["slots"]), utc_now()))
                asset_id = job["input_asset"] if completed and job["kind"] == "vision" else None
                if completed and output:
                    asset_id = await put_asset(db, job["account_id"], *output)
                await db.execute("UPDATE client_jobs SET status=?,asset_id=?,result_text=? WHERE id=?",
                                 ("complete" if completed else "failed", asset_id,
                                  result if completed else failure_message, job["id"]))
                if completed and job["kind"] in {"image", "video"}:
                    await db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (utc_now(), job["conversation_id"]))
                await clear_job_input(db, job["account_id"])


def launch(job: dict, start: bool) -> dict:
    if start:
        task = asyncio.create_task(run_job(job))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
    return public_job(job)


async def shutdown() -> None:
    active = list(tasks)
    for task in active:
        task.cancel()
    if active:
        await asyncio.gather(*active, return_exceptions=True)


@router.get("/capabilities")
async def available(account: dict = Depends(public_account)):
    from .voice import CALL_LIMIT
    day, reset = quota_period()
    async with database(write=True) as db:
        await recover_jobs(db, account["id"])
        used = await rows(db, """
            SELECT kind,sum(used) AS n FROM client_feature_usage WHERE account_id=? AND quota_day=? GROUP BY kind
        """, (account["id"], day))
    usage = {item["kind"]: item["n"] for item in used}
    limits = LIMITS | {"call": CALL_LIMIT}
    return {
        "enabled": capabilities(),
        "quotas": {kind: {"limit": limit, "remaining": max(0, limit - usage.get(kind, 0))} for kind, limit in limits.items()},
        "resets_at": reset,
    }


@router.get("/jobs/{job_id}")
async def get_job(job_id: str, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await recover_jobs(db, account["id"])
        job = found(await row(db, "SELECT * FROM client_jobs WHERE id=? AND account_id=?", (job_id, account["id"])))
    return public_job(job)


@router.get("/conversations/{conversation_id}/media")
async def conversation_media(conversation_id: int, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await owned_conversation(db, account["id"], conversation_id)
        await recover_jobs(db, account["id"])
        jobs = await rows(db, """
            SELECT * FROM client_jobs WHERE conversation_id=? AND account_id=? AND kind IN ('image','video','emote')
            ORDER BY created_at DESC,id DESC LIMIT 100
        """, (conversation_id, account["id"]))
    return [public_job(job) for job in reversed(jobs)]


@router.post("/conversations/{conversation_id}/media", status_code=202)
async def generate_media(conversation_id: int, body: GenerateBody, account: dict = Depends(public_account)):
    prompt = body.prompt.strip()
    if not prompt:
        raise HTTPException(422, "请输入生成描述。")
    return launch(*await reserve_job(account["id"], str(body.request_id), body.kind,
                                     conversation_id=conversation_id, prompt=prompt))


@router.post("/conversations/{conversation_id}/vision", status_code=202)
@router.post("/conversations/{conversation_id}/asr", status_code=202)
async def analyze_upload(conversation_id: int, request: Request, request_id: UUID4 = Form(...),
                         file: UploadFile = File(...), account: dict = Depends(public_account)):
    kind = "vision" if request.url.path.endswith("/vision") else "asr"
    limit = IMAGE_LIMIT if kind == "vision" else 2 * 1024 * 1024
    async with database() as db:
        await owned_conversation(db, account["id"], conversation_id)
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, "文件太大。图片最多 5 MB，录音最多 60 秒。")
    upload = await asyncio.to_thread(image_payload, data) if kind == "vision" else recording_payload(data)
    return launch(*await reserve_job(account["id"], str(request_id), kind, conversation_id=conversation_id,
                                     upload=upload, discriminator=hashlib.sha256(data).hexdigest()))


@router.post("/conversations/{conversation_id}/turns/{turn_id}/speech", status_code=202)
async def synthesize(conversation_id: int, turn_id: int, body: JobRequest, account: dict = Depends(public_account)):
    return launch(*await reserve_job(account["id"], str(body.request_id), "tts",
                                     conversation_id=conversation_id, turn_id=turn_id))


@router.get("/media/{asset_id}")
async def read_asset(asset_id: str, request: Request, account: dict = Depends(public_account)):
    async with database() as db:
        asset = found(await row(db, """
            SELECT mime,length(data) AS size FROM media_assets WHERE id=? AND account_id=?
        """, (asset_id, account["id"])))
        size, start, end = asset["size"], 0, asset["size"] - 1
        headers = {"Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff"}
        status = 200
        if raw := request.headers.get("range"):
            match = re.fullmatch(r"bytes=(\d{0,12})-(\d{0,12})", raw)
            if not match or not any(match.groups()):
                return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
            first, last = match.groups()
            start = int(first) if first else max(0, size - int(last))
            if first and last:
                end = min(end, int(last))
            if not 0 <= start <= end:
                return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
            status = 206
        asset_data = await row(db, "SELECT substr(data,?,?) AS data FROM media_assets WHERE id=? AND account_id=?",
                               (start + 1, end - start + 1, asset_id, account["id"]))
    return Response(asset_data["data"], status_code=status, media_type=asset["mime"], headers=headers)


@router.get("/attachments/{job_id}")
async def read_attachment(job_id: str, account: dict = Depends(public_account)):
    async with database() as db:
        asset = found(await row(db, """
            SELECT asset_id FROM client_jobs WHERE id=? AND account_id=? AND kind='vision'
              AND status='complete' AND asset_id IS NOT NULL
        """, (job_id, account["id"])))
    return RedirectResponse("/api/client/media/" + asset["asset_id"])


def sticker_catalog() -> dict[str, tuple[str, Path]]:
    cfg = config.emote_config
    if not cfg.enabled:
        return {}
    return EmoteManager(cfg).public_catalog()


async def sticker_payload(path: Path) -> tuple[str, bytes]:
    def read():
        with path.open("rb") as file:
            return file.read(IMAGE_LIMIT + 1)
    data = await asyncio.to_thread(read)
    if len(data) > IMAGE_LIMIT:
        raise HTTPException(413, "表情文件过大。")
    return await asyncio.to_thread(image_payload, data, sticker=True)


@router.get("/emotes")
async def emotes(_: dict = Depends(public_account)):
    catalog = await asyncio.to_thread(sticker_catalog)
    return [{"id": key, "name": path.stem, "category": category} for key, (category, path) in catalog.items()]


@router.get("/emotes/{emote_id}")
async def emote_preview(emote_id: str, _: dict = Depends(public_account)):
    _, path = found((await asyncio.to_thread(sticker_catalog)).get(emote_id))
    mime, data = await sticker_payload(path)
    return Response(data, media_type=mime, headers={"X-Content-Type-Options": "nosniff"})


@router.post("/conversations/{conversation_id}/emotes", status_code=201)
async def send_emote(conversation_id: int, body: EmoteBody, account: dict = Depends(public_account)):
    async with database() as db:
        await owned_conversation(db, account["id"], conversation_id)
        previous = await row(db, "SELECT * FROM client_jobs WHERE account_id=? AND request_id=?",
                             (account["id"], str(body.request_id)))
    if previous:
        if previous["kind"] != "emote" or previous["conversation_id"] != conversation_id or previous["result_text"] != body.emote_id:
            raise HTTPException(409, "这个请求编号已被使用。")
        return public_job(previous)
    _, path = found((await asyncio.to_thread(sticker_catalog)).get(body.emote_id))
    return launch(*await reserve_job(account["id"], str(body.request_id), "emote", conversation_id=conversation_id,
                                     prompt=path.stem, upload=await sticker_payload(path), discriminator=body.emote_id))
