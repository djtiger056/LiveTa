from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field, ValidationError, field_validator

from backend.api.cerebellum import get_engine
from backend.core.cerebellum import EMOTION_LABELS
from backend.personal_auth import decode_personal_token, extract_bearer_token

from .auth import public_account, same_origin
from .chat import quota_period, recover_expired
from .engagement import reminder_stamp
from .media import read_avatar_upload
from .store import LIVE_CALL, conversation_has_call, database, found, insert, owned_character, owned_conversation, owned_world, put_asset, row, rows, utc_now

async def require_web_admin(request: Request):
    if not request.headers.get("authorization") or not decode_personal_token(extract_bearer_token(request)):
        raise HTTPException(401, "请使用管理员账号登录。")


router = APIRouter(prefix="/api/client", tags=["client"])
admin = APIRouter(prefix="/api/client/admin", tags=["client-admin"],
                  dependencies=[Depends(same_origin), Depends(require_web_admin)])

ROLE_FIELDS = ("name", "avatar", "description", "persona", "greeting")


class RoleBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    avatar: Literal["moon", "mountain", "flower", "star", "leaf", "cup", "initial"] = "moon"
    description: str = Field(default="", max_length=240)
    persona: str = Field(min_length=1, max_length=4000)
    greeting: str = Field(default="", max_length=500)

    @field_validator("name", "persona", "description", "greeting", mode="before")
    @classmethod
    def strip_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class TemplateBody(RoleBody):
    published: bool = True


class QuotaBody(BaseModel):
    daily_limit: int = Field(ge=1, le=10000)


class NewConversation(BaseModel):
    character_id: int


class ConversationPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=60)
    archived: bool | None = None
    world_id: int | None = Field(default=None, gt=0)


class WorldBody(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    content: str = Field(min_length=1, max_length=3000)


class MemoryBody(BaseModel):
    content: str = Field(min_length=1, max_length=1000)


class TodoBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    due_at: datetime | None = None
    completed: bool = False
    reminder_at: datetime | None = None


def required_text(value: str) -> str:
    if not value.strip():
        raise HTTPException(422, "内容不能为空。")
    return value.strip()


def role_fields(body: RoleBody) -> tuple:
    return tuple(getattr(body, field) for field in ROLE_FIELDS)


@router.get("/templates")
async def templates(_: dict = Depends(public_account)):
    async with database() as db:
        return await rows(db, "SELECT id,name,avatar,description,greeting FROM templates WHERE published=1 ORDER BY id")


@router.get("/characters")
async def characters(account: dict = Depends(public_account)):
    async with database() as db:
        return await rows(db, "SELECT * FROM characters WHERE account_id=? ORDER BY id DESC", (account["id"],))


@router.get("/characters/{character_id}/emotion")
async def character_emotion(character_id: int, account: dict = Depends(public_account)):
    async with database() as db:
        await owned_character(db, account["id"], character_id)
        recent = await rows(db, """
            SELECT t.message,t.created_at
            FROM conversations c JOIN turns t ON t.conversation_id=c.id
            WHERE c.character_id=? AND c.account_id=? AND t.status='complete' AND trim(t.message)<>''
            ORDER BY t.created_at DESC,t.id DESC LIMIT 16
        """, (character_id, account["id"]))
    emotion = get_engine().interaction_emotion(
        (datetime.fromisoformat(turn["created_at"]), turn["message"]) for turn in reversed(recent)
    ) if recent else None
    return {"label": EMOTION_LABELS[emotion] if emotion else None}


@router.post("/characters", status_code=201)
async def create_character(body: RoleBody, account: dict = Depends(public_account)):
    return await save_character(account["id"], body)


async def avatar_upload(role: str, file: UploadFile) -> tuple[RoleBody, tuple[str, bytes]]:
    try:
        body = RoleBody.model_validate_json(role)
    except ValidationError as exc:
        raise HTTPException(422, "请检查角色资料和输入长度。") from exc
    return body, await read_avatar_upload(file)


async def require_character_slot(db, account_id: str):
    if await row(db, "SELECT 1 FROM characters WHERE account_id=? LIMIT 1", (account_id,)):
        raise HTTPException(409, "每个账号只能拥有一个角色。")


async def save_character(account_id: str, body: RoleBody, *, character_id: int | None = None,
                         image: tuple[str, bytes] | None = None):
    async with database(write=True) as db:
        current = None if character_id is None else await owned_character(db, account_id, character_id)
        if current is None:
            await require_character_slot(db, account_id)
        avatar = body.avatar
        if image is not None:
            avatar = "upload:" + await put_asset(db, account_id, *image)
        elif current is not None and "avatar" not in body.model_fields_set:
            avatar = current["avatar"]
        values = (body.name, avatar, body.description, body.persona, body.greeting)
        if current is None:
            character_id = await insert(db, """
                INSERT INTO characters(account_id,name,avatar,description,persona,greeting) VALUES(?,?,?,?,?,?)
            """, (account_id, *values))
        else:
            await db.execute("UPDATE characters SET name=?,avatar=?,description=?,persona=?,greeting=? WHERE id=?",
                             (*values, character_id))
            previous = current["avatar"]
            if previous.startswith("upload:") and previous != avatar:
                await db.execute("DELETE FROM media_assets WHERE id=? AND account_id=?",
                                 (previous.removeprefix("upload:"), account_id))
        return await owned_character(db, account_id, character_id)


@router.post("/characters/with-avatar", status_code=201)
async def create_character_with_avatar(role: str = Form(...), file: UploadFile = File(...),
                                       account: dict = Depends(public_account)):
    body, image = await avatar_upload(role, file)
    return await save_character(account["id"], body, image=image)


@router.post("/templates/{template_id}/copy", status_code=201)
async def copy_template(template_id: int, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        existing = await row(db, "SELECT * FROM characters WHERE account_id=? AND template_id=?", (account["id"], template_id))
        if existing is not None:
            return existing
        template = found(await row(db, "SELECT * FROM templates WHERE id=? AND published=1", (template_id,)))
        await require_character_slot(db, account["id"])
        character_id = await insert(db, """
            INSERT INTO characters(account_id,template_id,name,avatar,description,persona,greeting) VALUES(?,?,?,?,?,?,?)
        """, (account["id"], template_id, *(template[field] for field in ROLE_FIELDS)))
        return await owned_character(db, account["id"], character_id)


@router.put("/characters/{character_id}")
async def edit_character(character_id: int, body: RoleBody, account: dict = Depends(public_account)):
    return await save_character(account["id"], body, character_id=character_id)


@router.put("/characters/{character_id}/with-avatar")
async def edit_character_with_avatar(character_id: int, role: str = Form(...), file: UploadFile = File(...),
                                     account: dict = Depends(public_account)):
    async with database() as db:
        await owned_character(db, account["id"], character_id)
    body, image = await avatar_upload(role, file)
    return await save_character(account["id"], body, character_id=character_id, image=image)


@router.delete("/characters/{character_id}", status_code=204)
async def delete_character(character_id: int, account: dict = Depends(public_account)):
    account_id = account["id"]
    conversations = "SELECT id FROM conversations WHERE character_id=:role AND account_id=:owner"
    turns = f"SELECT id FROM turns WHERE conversation_id IN ({conversations})"
    related_jobs = f"""account_id=:owner AND (character_id=:role
        OR conversation_id IN ({conversations}) OR turn_id IN ({turns}))"""
    async with database(write=True) as db:
        role = await owned_character(db, account_id, character_id)
        day, _ = quota_period()
        params = {"owner": account_id, "role": character_id, "day": day}
        if await row(db, f"SELECT 1 FROM client_calls WHERE conversation_id IN ({conversations}) AND {LIVE_CALL}", params):
            raise HTTPException(409, "请先结束该角色的通话。")
        if await row(db, f"""
            SELECT 1 FROM turns WHERE id IN ({turns}) AND status='running' AND lease_until>unixepoch()
            UNION ALL
            SELECT 1 FROM client_jobs WHERE {related_jobs} AND status='running' AND lease_until>unixepoch()
            LIMIT 1
        """, params):
            raise HTTPException(409, "请等待该角色的回复和任务完成后再删除。")
        await recover_expired(db, account_id)
        jobs = await rows(db, f"SELECT input_asset,asset_id FROM client_jobs WHERE {related_jobs}", params)
        assets = {job[field] for job in jobs for field in ("input_asset", "asset_id") if job[field]}
        if role["avatar"].startswith("upload:"):
            assets.add(role["avatar"].removeprefix("upload:"))

        await db.execute("DELETE FROM client_deleted_role_usage WHERE quota_day<:day", params)
        await db.execute(f"""
            INSERT INTO client_deleted_role_usage(account_id,kind,quota_day,used)
            SELECT :owner,kind,:day,count(*) FROM client_jobs
            WHERE {related_jobs} AND quota_day=:day AND status='complete' AND kind<>'emote'
            GROUP BY kind
            UNION ALL
            SELECT :owner,'call',:day,count(*) FROM client_calls
            WHERE conversation_id IN ({conversations}) AND quota_day=:day AND turns>0
            HAVING count(*)>0
            ON CONFLICT(account_id,kind,quota_day) DO UPDATE SET used=used+excluded.used
        """, params)

        # Jobs can reference turns, and turns can reference jobs as attachments.
        await db.execute(f"UPDATE turns SET attachment_id=NULL WHERE id IN ({turns})", params)
        await db.execute(f"DELETE FROM client_jobs WHERE {related_jobs}", params)
        await db.execute(f"DELETE FROM turn_requests WHERE turn_id IN ({turns})", params)
        await db.execute(f"DELETE FROM turns WHERE id IN ({turns})", params)
        for table in ("client_calls", "client_inbox", "client_proactive"):
            await db.execute(f"DELETE FROM {table} WHERE conversation_id IN ({conversations})", params)
        await db.execute("DELETE FROM conversations WHERE character_id=:role AND account_id=:owner", params)
        await db.execute("DELETE FROM client_schedules WHERE character_id=:role", params)
        await db.execute("DELETE FROM memories WHERE character_id=:role", params)
        await db.execute("DELETE FROM characters WHERE id=:role AND account_id=:owner", params)
        if assets:
            await db.executemany("DELETE FROM media_assets WHERE id=? AND account_id=?",
                                 [(asset, account_id) for asset in assets])


@router.get("/conversations")
async def conversations(archived: bool = False, q: str = Query("", max_length=60), account: dict = Depends(public_account)):
    async with database() as db:
        return await rows(db, """
            SELECT c.*, r.name AS character_name, r.avatar
            FROM conversations c JOIN characters r ON c.character_id=r.id
            WHERE c.account_id=? AND c.archived=? AND instr(lower(c.title),lower(?))>0
            ORDER BY c.updated_at DESC,c.id DESC
        """, (account["id"], int(archived), q.strip()))


@router.post("/conversations", status_code=201)
async def create_conversation(body: NewConversation, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        character = await owned_character(db, account["id"], body.character_id)
        conversation_id = await insert(db, """
            INSERT INTO conversations(account_id,character_id,title,greeting,updated_at) VALUES(?,?,?,?,?)
        """, (account["id"], character["id"], f"与{character['name']}的聊天"[:60], character["greeting"], utc_now()))
        return await owned_conversation(db, account["id"], conversation_id)


@router.patch("/conversations/{conversation_id}")
async def edit_conversation(conversation_id: int, body: ConversationPatch, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        current = await owned_conversation(db, account["id"], conversation_id)
        title = current["title"] if body.title is None else required_text(body.title)
        archived = current["archived"] if body.archived is None else int(body.archived)
        if archived and await conversation_has_call(db, conversation_id):
            raise HTTPException(409, "请先结束当前通话。")
        if archived and await row(db, "SELECT id FROM turns WHERE conversation_id=? AND status='running' AND lease_until>unixepoch()", (conversation_id,)):
            raise HTTPException(409, "请等待当前回复完成后再归档。")
        world_id = current["world_id"]
        if "world_id" in body.model_fields_set:
            world_id = body.world_id
            if world_id is not None:
                await owned_world(db, account["id"], world_id)
        await db.execute("UPDATE conversations SET title=?,archived=?,world_id=? WHERE id=?",
                         (title, archived, world_id, conversation_id))
        return await owned_conversation(db, account["id"], conversation_id)


@router.get("/worlds")
async def worlds(account: dict = Depends(public_account)):
    async with database() as db:
        return await rows(db, "SELECT id,name,content,updated_at FROM client_worlds WHERE account_id=? ORDER BY id DESC",
                          (account["id"],))


@router.post("/worlds", status_code=201)
async def create_world(body: WorldBody, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        world_id = await insert(db, "INSERT INTO client_worlds(account_id,name,content,updated_at) VALUES(?,?,?,?)",
                                (account["id"], required_text(body.name), required_text(body.content), utc_now()))
        return await owned_world(db, account["id"], world_id)


@router.put("/worlds/{world_id}")
async def edit_world(world_id: int, body: WorldBody, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await owned_world(db, account["id"], world_id)
        await db.execute("UPDATE client_worlds SET name=?,content=?,updated_at=? WHERE id=?",
                         (required_text(body.name), required_text(body.content), utc_now(), world_id))
        return await owned_world(db, account["id"], world_id)


@router.delete("/worlds/{world_id}", status_code=204)
async def delete_world(world_id: int, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        result = await db.execute("DELETE FROM client_worlds WHERE id=? AND account_id=?", (world_id, account["id"]))
        if result.rowcount != 1:
            raise HTTPException(404, "找不到该内容。")


@router.get("/characters/{character_id}/memories")
async def memories(character_id: int, q: str = Query("", max_length=100), account: dict = Depends(public_account)):
    async with database() as db:
        await owned_character(db, account["id"], character_id)
        return await rows(db, """
            SELECT * FROM memories WHERE character_id=? AND instr(lower(content),lower(?))>0 ORDER BY id DESC LIMIT 100
        """, (character_id, q.strip()))


@router.post("/characters/{character_id}/memories", status_code=201)
async def create_memory(character_id: int, body: MemoryBody, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await owned_character(db, account["id"], character_id)
        memory_id = await insert(db, "INSERT INTO memories(character_id,content,created_at) VALUES(?,?,?)",
                                 (character_id, required_text(body.content), utc_now()))
        return await row(db, "SELECT * FROM memories WHERE id=?", (memory_id,))


@router.put("/characters/{character_id}/memories/{memory_id}")
async def edit_memory(character_id: int, memory_id: int, body: MemoryBody, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await owned_character(db, account["id"], character_id)
        result = await db.execute("UPDATE memories SET content=? WHERE character_id=? AND id=?",
                                  (required_text(body.content), character_id, memory_id))
        if result.rowcount != 1:
            raise HTTPException(404, "找不到该内容。")
        return await row(db, "SELECT * FROM memories WHERE id=?", (memory_id,))


@router.delete("/characters/{character_id}/memories/{memory_id}", status_code=204)
async def delete_memory(character_id: int, memory_id: int, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        await owned_character(db, account["id"], character_id)
        result = await db.execute("DELETE FROM memories WHERE character_id=? AND id=?", (character_id, memory_id))
        if result.rowcount != 1:
            raise HTTPException(404, "找不到该内容。")


def due_date(body: TodoBody) -> str | None:
    if body.due_at is None:
        return None
    if body.due_at.tzinfo is None:
        raise HTTPException(422, "截止时间需要时区。")
    return body.due_at.astimezone(timezone.utc).isoformat(timespec="milliseconds")


@router.get("/todos")
async def todos(account: dict = Depends(public_account)):
    async with database() as db:
        return await rows(db, """
            SELECT *, (completed=0 AND due_at IS NOT NULL AND due_at<=?) AS due
            FROM todos WHERE account_id=? ORDER BY completed,due_at IS NULL,due_at,id DESC
        """, (utc_now(), account["id"]))


@router.post("/todos", status_code=201)
async def create_todo(body: TodoBody, account: dict = Depends(public_account)):
    stamp = reminder_stamp(body.reminder_at)
    if body.completed and stamp:
        raise HTTPException(409, "请先恢复待办。")
    async with database(write=True) as db:
        todo_id = await insert(db, "INSERT INTO todos(account_id,title,due_at,completed,reminder_at) VALUES(?,?,?,?,?)",
                               (account["id"], required_text(body.title), due_date(body), int(body.completed), stamp))
        return await row(db, "SELECT * FROM todos WHERE id=?", (todo_id,))


@router.put("/todos/{todo_id}")
async def edit_todo(todo_id: int, body: TodoBody, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        todo = found(await row(db, "SELECT * FROM todos WHERE account_id=? AND id=?", (account["id"], todo_id)))
        stamp = todo["reminder_at"]
        if "reminder_at" in body.model_fields_set:
            stamp = reminder_stamp(body.reminder_at, stamp)
        changed = stamp != todo["reminder_at"]
        if body.completed and changed and stamp:
            raise HTTPException(409, "请先恢复待办。")
        await db.execute("""
            UPDATE todos SET title=?,due_at=?,completed=?,reminder_at=?,
              reminder_sent_at=CASE WHEN ? THEN NULL ELSE reminder_sent_at END WHERE id=?
        """, (required_text(body.title), due_date(body), int(body.completed), stamp, changed, todo_id))
        return await row(db, "SELECT * FROM todos WHERE id=?", (todo_id,))


@router.delete("/todos/{todo_id}", status_code=204)
async def delete_todo(todo_id: int, account: dict = Depends(public_account)):
    async with database(write=True) as db:
        result = await db.execute("DELETE FROM todos WHERE account_id=? AND id=?", (account["id"], todo_id))
        if result.rowcount != 1:
            raise HTTPException(404, "找不到该内容。")


@admin.get("/templates")
async def admin_templates():
    async with database() as db:
        return await rows(db, "SELECT * FROM templates ORDER BY id")


@admin.post("/templates", status_code=201)
async def create_template(body: TemplateBody):
    async with database(write=True) as db:
        template_id = await insert(db, """
            INSERT INTO templates(name,avatar,description,persona,greeting,published) VALUES(?,?,?,?,?,?)
        """, (*role_fields(body), int(body.published)))
        return await row(db, "SELECT * FROM templates WHERE id=?", (template_id,))


@admin.put("/templates/{template_id}")
async def edit_template(template_id: int, body: TemplateBody):
    async with database(write=True) as db:
        result = await db.execute("UPDATE templates SET name=?,avatar=?,description=?,persona=?,greeting=?,published=? WHERE id=?",
                                  (*role_fields(body), int(body.published), template_id))
        if result.rowcount != 1:
            raise HTTPException(404, "找不到该内容。")
        return await row(db, "SELECT * FROM templates WHERE id=?", (template_id,))


@admin.get("/quota")
async def quota_settings():
    async with database() as db:
        item = await row(db, "SELECT value AS daily_limit FROM settings WHERE key='daily_limit'")
        return item


@admin.put("/quota")
async def change_quota(body: QuotaBody):
    async with database(write=True) as db:
        await db.execute("UPDATE settings SET value=? WHERE key='daily_limit'", (body.daily_limit,))
    return body
