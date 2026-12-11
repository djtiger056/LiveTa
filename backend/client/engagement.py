from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, UUID4

from backend.mcp.schedule_generator import DailyScheduleGenerator
from backend.prompt_assembly import invoke_provider_chat

from . import chat, media
from .auth import public_account
from .store import database, database_path, found, owned_character, owned_conversation, row, rows, utc_now

router = APIRouter(prefix="/api/client", tags=["client-engagement"])
logger = logging.getLogger(__name__)
scheduler: asyncio.Task | None = None


class ScheduleBody(BaseModel):
    request_id: UUID4
    tz: str = Field(default="Asia/Shanghai", max_length=80)


class ProactiveBody(BaseModel):
    conversation_id: int
    enabled: bool
    local_time: str = Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    tz: str = Field(max_length=80)


class ReminderBody(BaseModel):
    reminder_at: datetime | None = None


def zone(value: str) -> ZoneInfo:
    try:
        return ZoneInfo(value)
    except (ValueError, ZoneInfoNotFoundError) as exc:
        raise HTTPException(422, "请选择有效的时区。") from exc


def local_now(tz: str) -> datetime:
    return datetime.now(zone(tz))


async def generate_schedule(job: dict) -> str:
    async with database() as db:
        character = await owned_character(db, job["account_id"], job["character_id"])
    request = json.loads(job["prompt"])
    # Reuse the existing formatter and parser while storing Web results in SQLite.
    generator = DailyScheduleGenerator(None, output_path=database_path().with_suffix(".schedule"))
    slots = await generator.generate_slots(
        datetime.fromisoformat(request["date"]).date(), character["name"], character["persona"],
        chat.station_provider(),
    )
    if not slots:
        raise ValueError("invalid schedule")
    return json.dumps({**request, "slots": slots}, ensure_ascii=False)


async def current_activity(db, character_id: int) -> str | None:
    schedule = await row(db, "SELECT * FROM client_schedules WHERE character_id=? ORDER BY local_day DESC LIMIT 1",
                         (character_id,))
    if not schedule:
        return None
    now = local_now(schedule["tz"])
    if schedule["local_day"] != now.date().isoformat():
        return None
    clock = now.strftime("%H:%M")
    for slot in json.loads(schedule["slots"]):
        start, end = slot["start"], slot["end"]
        matches = start <= clock < end if start < end else clock >= start or clock < end
        if matches:
            return f"{slot['activity']}。{slot['desc']}"
    return None


@router.get("/characters/{character_id}/schedule")
async def today_schedule(character_id: int, tz: str = Query("Asia/Shanghai", max_length=80),
                         account: dict = Depends(public_account)):
    day = local_now(tz).date().isoformat()
    async with database(write=True) as db:
        await owned_character(db, account["id"], character_id)
        await media.recover_jobs(db, account["id"])
        schedule = await row(db, "SELECT * FROM client_schedules WHERE character_id=? AND local_day=?",
                             (character_id, day))
        job = await row(db, """
            SELECT * FROM client_jobs WHERE character_id=? AND kind='schedule' AND status='running'
        """, (character_id,))
    return {
        "date": day,
        "slots": json.loads(schedule["slots"]) if schedule else [],
        "job": media.public_job(job) if job else None,
    }


@router.post("/characters/{character_id}/schedule", status_code=202)
async def create_schedule(character_id: int, body: ScheduleBody, account: dict = Depends(public_account)):
    day = local_now(body.tz).date().isoformat()
    prompt = json.dumps({"date": day, "tz": body.tz})
    async with database() as db:
        await owned_character(db, account["id"], character_id)
    return media.launch(*await media.reserve_job(account["id"], str(body.request_id), "schedule",
                                                 character_id=character_id, prompt=prompt))


def reminder_stamp(when: datetime | None, previous: str | None = None) -> str | None:
    if when is None:
        return None
    if when.tzinfo is None:
        raise HTTPException(422, "请选择将来的提醒时间。")
    stamp = when.astimezone(timezone.utc).isoformat(timespec="milliseconds")
    if stamp != previous and when <= datetime.now(timezone.utc):
        raise HTTPException(422, "请选择将来的提醒时间。")
    return stamp


@router.put("/todos/{todo_id}/reminder")
async def set_reminder(todo_id: int, body: ReminderBody, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        todo = found(await row(db, "SELECT * FROM todos WHERE id=? AND account_id=?", (todo_id, account["id"])))
        stamp = reminder_stamp(body.reminder_at, todo["reminder_at"])
        if todo["completed"] and stamp and stamp != todo["reminder_at"]:
            raise HTTPException(409, "请先恢复待办。")
        if todo["reminder_at"] != stamp:
            await db.execute("UPDATE todos SET reminder_at=?,reminder_sent_at=NULL WHERE id=?", (stamp, todo_id))
        return await row(db, "SELECT * FROM todos WHERE id=?", (todo_id,))


async def deliver_reminders() -> None:
    now = utc_now()
    async with database(write=True) as db:
        due = await rows(db, """
            SELECT id,account_id,title FROM todos WHERE completed=0 AND reminder_sent_at IS NULL
              AND reminder_at<=? ORDER BY reminder_at LIMIT 100
        """, (now,))
        await db.executemany("""
            INSERT INTO client_inbox(account_id,kind,text,created_at) VALUES(?,'reminder',?,?)
        """, [(item["account_id"], item["title"], now) for item in due])
        await db.executemany("UPDATE todos SET reminder_sent_at=? WHERE id=?", [(now, item["id"]) for item in due])


@router.get("/inbox")
async def inbox(account: dict = Depends(public_account)):
    async with database() as db:
        items = await rows(db, """
            SELECT id,conversation_id,kind,text,created_at,read_at FROM client_inbox
            WHERE account_id=? ORDER BY id DESC LIMIT 100
        """, (account["id"],))
        unread = await row(db, "SELECT count(*) AS n FROM client_inbox WHERE account_id=? AND read_at IS NULL",
                           (account["id"],))
    return {"items": items, "unread": unread["n"]}


@router.post("/inbox/read", status_code=204)
async def mark_read(account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await db.execute("UPDATE client_inbox SET read_at=? WHERE account_id=? AND read_at IS NULL",
                         (utc_now(), account["id"]))


@router.post("/inbox/{item_id}/read", status_code=204)
async def read_item(item_id: int, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        updated = await db.execute("UPDATE client_inbox SET read_at=coalesce(read_at,?) WHERE id=? AND account_id=?",
                                   (utc_now(), item_id, account["id"]))
        if updated.rowcount != 1:
            raise HTTPException(404, "找不到该内容。")


@router.get("/proactive")
async def get_proactive(account: dict = Depends(public_account)):
    async with database() as db:
        return await row(db, """
            SELECT conversation_id,enabled,local_time,tz FROM client_proactive WHERE account_id=?
        """, (account["id"],))


@router.put("/proactive")
async def save_proactive(body: ProactiveBody, account: dict = Depends(public_account)):
    zone(body.tz)
    async with database(write=True) as db:
        conversation = await owned_conversation(db, account["id"], body.conversation_id)
        if conversation["archived"] and body.enabled:
            raise HTTPException(409, "请选择未归档的会话。")
        await db.execute("""
            INSERT INTO client_proactive(account_id,conversation_id,enabled,local_time,tz) VALUES(?,?,?,?,?)
            ON CONFLICT(account_id) DO UPDATE SET conversation_id=excluded.conversation_id,
                enabled=excluded.enabled,local_time=excluded.local_time,tz=excluded.tz
        """, (account["id"], body.conversation_id, int(body.enabled), body.local_time, body.tz))
    return body


async def proactive_reply(target: dict) -> str:
    turn = {"id": 2**63 - 1, "message": "请主动发一句自然、简短的问候。不要假设用户的近况，也不要提到调度。"}
    rendered = await chat.render_prompt(target["account_id"], target["conversation_id"], turn)
    return (await invoke_provider_chat(chat.station_provider(), rendered.messages,
                                       prompt_trace=rendered.trace)).strip()[:1000]


async def deliver_greeting(target: dict) -> None:
    day, _ = chat.quota_period()
    async with database(write=True) as db:
        updated = await db.execute("""
            UPDATE client_proactive SET last_attempt_day=? WHERE account_id=? AND conversation_id=?
              AND enabled=1 AND local_time=? AND tz=? AND (last_attempt_day IS NULL OR last_attempt_day<>?)
        """, (day, target["account_id"], target["conversation_id"], target["local_time"], target["tz"], day))
        if updated.rowcount != 1:
            return
    try:
        async with asyncio.timeout(35):
            reply = await proactive_reply(target)
    except Exception as exc:
        logger.info("Web greeting unavailable (%s)", type(exc).__name__)
        return
    if not reply:
        return
    now = utc_now()
    async with database(write=True) as db:
        current = await row(db, """
            SELECT p.conversation_id FROM client_proactive p JOIN conversations c ON c.id=p.conversation_id
            WHERE p.account_id=? AND c.account_id=p.account_id AND c.archived=0 AND p.conversation_id=?
              AND p.enabled=1 AND p.local_time=? AND p.tz=?
        """, (target["account_id"], target["conversation_id"], target["local_time"], target["tz"]))
        if current:
            await db.execute("""
                INSERT INTO client_inbox(account_id,conversation_id,kind,text,created_at) VALUES(?,?,'greeting',?,?)
            """, (target["account_id"], target["conversation_id"], reply, now))
            await db.execute("""
                INSERT INTO turns(conversation_id,message,reply,status,quota_day,lease_until,created_at,source)
                VALUES(?,'',?,'complete','',0,?,'proactive')
            """, (target["conversation_id"], reply, now))
            await db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (now, target["conversation_id"]))


async def run_scheduler() -> None:
    pending: dict[str, asyncio.Task] = {}
    try:
        while True:
            try:
                await deliver_reminders()
                if media.capabilities().get("schedule"):
                    day, _ = chat.quota_period()
                    async with database() as db:
                        targets = await rows(db, """
                            SELECT p.* FROM client_proactive p JOIN conversations c ON c.id=p.conversation_id
                            WHERE p.enabled=1 AND c.archived=0 AND (p.last_attempt_day IS NULL OR p.last_attempt_day<>?)
                        """, (day,))
                    pending = {key: task for key, task in pending.items() if not task.done()}
                    for target in targets:
                        if len(pending) >= 4:
                            break
                        now = local_now(target["tz"])
                        hour, minute = map(int, target["local_time"].split(":"))
                        start = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
                        key = target["account_id"]
                        if key not in pending and start <= now < start + timedelta(hours=1):
                            pending[key] = asyncio.create_task(deliver_greeting(target))
            except Exception as exc:
                logger.warning("Web scheduling tick failed (%s)", type(exc).__name__)
            await asyncio.sleep(10)
    finally:
        for task in pending.values():
            task.cancel()
        await asyncio.gather(*pending.values(), return_exceptions=True)


def start() -> None:
    global scheduler
    scheduler = asyncio.create_task(run_scheduler())


async def shutdown() -> None:
    if scheduler:
        scheduler.cancel()
        await asyncio.gather(scheduler, return_exceptions=True)
