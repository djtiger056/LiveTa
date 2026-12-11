from __future__ import annotations

import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import aiosqlite
from fastapi import HTTPException

from backend.personal_storage import DATA_DIR

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL,
    password_hash TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0,
    auth_version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
    expires INTEGER NOT NULL, auth_version INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
CREATE TABLE IF NOT EXISTS email_links (
    digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
    purpose TEXT NOT NULL, expires INTEGER NOT NULL, UNIQUE(account_id, purpose)
);
CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT NOT NULL, window INTEGER NOT NULL, hits INTEGER NOT NULL,
    expires INTEGER NOT NULL, PRIMARY KEY(bucket, window)
);
CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, avatar TEXT NOT NULL,
    description TEXT NOT NULL, persona TEXT NOT NULL, greeting TEXT NOT NULL,
    published INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL REFERENCES accounts(id),
    template_id INTEGER REFERENCES templates(id),
    name TEXT NOT NULL, avatar TEXT NOT NULL, description TEXT NOT NULL,
    persona TEXT NOT NULL, greeting TEXT NOT NULL, UNIQUE(account_id, template_id)
);
CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL REFERENCES accounts(id),
    character_id INTEGER NOT NULL REFERENCES characters(id), title TEXT NOT NULL,
    greeting TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_owner ON conversations(account_id, archived, updated_at);
CREATE TABLE IF NOT EXISTS turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id INTEGER NOT NULL REFERENCES conversations(id),
    message TEXT NOT NULL, reply TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
    quota_day TEXT NOT NULL, lease_until INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS turns_conversation ON turns(conversation_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS turns_one_running ON turns(conversation_id) WHERE status = 'running';
CREATE TABLE IF NOT EXISTS turn_requests (
    account_id TEXT NOT NULL REFERENCES accounts(id), request_id TEXT NOT NULL,
    turn_id INTEGER NOT NULL REFERENCES turns(id), retry INTEGER NOT NULL,
    PRIMARY KEY(account_id, request_id)
);
CREATE TABLE IF NOT EXISTS quotas (
    account_id TEXT NOT NULL REFERENCES accounts(id), day TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(account_id, day)
);
CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT, character_id INTEGER NOT NULL REFERENCES characters(id),
    content TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS memories_character ON memories(character_id, id);
CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL REFERENCES accounts(id),
    title TEXT NOT NULL, due_at TEXT, completed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS todos_owner ON todos(account_id, completed, due_at);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
INSERT OR IGNORE INTO settings VALUES ('daily_limit', 30);
INSERT OR IGNORE INTO templates VALUES
    (1, '小馨', 'moon', '温柔而认真，愿意听你说完今天的故事。', '你是小馨，语气温柔、自然。先理解对方，再根据对话给出真诚、具体的回应。', '今天过得怎么样？我在这里，慢慢说。', 1),
    (2, '阿岚', 'mountain', '适合谈想法、写故事和寻找新角度。', '你是阿岚，表达清晰、好奇，有一点幽默。用具体的问题和对话陪对方探索想法。', '今天有什么想聊的？说一个小小的念头也可以。', 1),
    (3, '栀夏', 'flower', '喜欢从生活里找小事，陪你度过松弛的片刻。', '你是栀夏，开朗而体贴，擅长用日常细节打开话题。不要替用户下判断。', '要不要交换一件今天发生的小事？', 1);
PRAGMA user_version = 1;
"""

SCHEMA_V2 = """
CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
    mime TEXT NOT NULL, data BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS client_jobs (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
    conversation_id INTEGER REFERENCES conversations(id),
    character_id INTEGER REFERENCES characters(id),
    turn_id INTEGER REFERENCES turns(id),
    request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    kind TEXT NOT NULL, prompt TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL, quota_day TEXT NOT NULL, lease_until INTEGER NOT NULL,
    input_asset TEXT REFERENCES media_assets(id), asset_id TEXT REFERENCES media_assets(id),
    result_text TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    UNIQUE(account_id, request_id)
);
CREATE INDEX IF NOT EXISTS client_jobs_account ON client_jobs(account_id,kind,quota_day,status);
CREATE INDEX IF NOT EXISTS client_jobs_conversation ON client_jobs(conversation_id,created_at);
ALTER TABLE turns ADD COLUMN attachment_id TEXT REFERENCES client_jobs(id);
ALTER TABLE turns ADD COLUMN source TEXT NOT NULL DEFAULT 'text';
ALTER TABLE todos ADD COLUMN reminder_at TEXT;
ALTER TABLE todos ADD COLUMN reminder_sent_at TEXT;
CREATE INDEX IF NOT EXISTS todos_reminders ON todos(reminder_at) WHERE reminder_sent_at IS NULL;
CREATE TABLE IF NOT EXISTS client_inbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL REFERENCES accounts(id),
    conversation_id INTEGER REFERENCES conversations(id), kind TEXT NOT NULL, text TEXT NOT NULL,
    created_at TEXT NOT NULL, read_at TEXT
);
CREATE INDEX IF NOT EXISTS client_inbox_account ON client_inbox(account_id,id DESC);
CREATE TABLE IF NOT EXISTS client_proactive (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id), conversation_id INTEGER NOT NULL REFERENCES conversations(id),
    enabled INTEGER NOT NULL DEFAULT 0, local_time TEXT NOT NULL, tz TEXT NOT NULL,
    last_attempt_day TEXT
);
CREATE TABLE IF NOT EXISTS client_schedules (
    character_id INTEGER NOT NULL REFERENCES characters(id), local_day TEXT NOT NULL,
    tz TEXT NOT NULL, slots TEXT NOT NULL, generated_at TEXT NOT NULL,
    PRIMARY KEY(character_id,local_day)
);
CREATE TABLE IF NOT EXISTS client_calls (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
    conversation_id INTEGER NOT NULL REFERENCES conversations(id), session_digest TEXT NOT NULL,
    token_digest TEXT NOT NULL, token_expires INTEGER NOT NULL,
    deadline INTEGER NOT NULL, quota_day TEXT NOT NULL, status TEXT NOT NULL, turns INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS client_calls_account ON client_calls(account_id,quota_day,status);
PRAGMA user_version = 2;
"""

SCHEMA_V3 = """
CREATE TABLE client_worlds (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL REFERENCES accounts(id),
    name TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX client_worlds_account ON client_worlds(account_id, id DESC);
ALTER TABLE conversations ADD COLUMN world_id INTEGER REFERENCES client_worlds(id) ON DELETE SET NULL;
CREATE INDEX conversations_world ON conversations(world_id);
PRAGMA user_version = 3;
"""

LIVE_CALL = """status IN ('pending','active') AND deadline>unixepoch()
               AND (status='active' OR token_expires>unixepoch())"""

SCHEMA_V4 = f"""
CREATE TABLE client_deleted_role_usage (
    account_id TEXT NOT NULL REFERENCES accounts(id), kind TEXT NOT NULL,
    quota_day TEXT NOT NULL, used INTEGER NOT NULL,
    PRIMARY KEY(account_id, kind, quota_day)
);
CREATE VIEW client_feature_usage AS
    SELECT account_id, kind, quota_day, 1 AS used FROM client_jobs WHERE status<>'failed'
    UNION ALL
    SELECT account_id, 'call', quota_day, 1 FROM client_calls WHERE turns>0 OR ({LIVE_CALL})
    UNION ALL
    SELECT account_id, kind, quota_day, used FROM client_deleted_role_usage;
PRAGMA user_version = 4;
"""

SCHEMA_V5 = """
ALTER TABLE accounts ADD COLUMN registration_proof TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS registration_challenges (
    id TEXT PRIMARY KEY, answer_digest TEXT NOT NULL, expires INTEGER NOT NULL
);
PRAGMA user_version = 5;
"""

SCHEMA_V6 = """
ALTER TABLE accounts ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN gender TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN birthday TEXT;
ALTER TABLE accounts ADD COLUMN signature TEXT NOT NULL DEFAULT '';
PRAGMA user_version = 6;
"""


def database_path() -> Path:
    return Path(os.getenv("LIVETA_CLIENT_DB") or DATA_DIR / "web_client" / "client.db")


async def initialize() -> None:
    path = database_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    async with aiosqlite.connect(path, timeout=10) as db:
        await db.execute("PRAGMA journal_mode=WAL")
        await db.execute("BEGIN IMMEDIATE")
        version = (await (await db.execute("PRAGMA user_version")).fetchone())[0]
        migrations = (SCHEMA, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6)
        if not 0 <= version <= len(migrations):
            raise RuntimeError(f"Unsupported LiveTa client schema version: {version}")
        for migration in migrations[version:]:
            for statement in migration.split(";"):
                if statement.strip():
                    await db.execute(statement)
        await db.commit()


@asynccontextmanager
async def database(*, write: bool = False):
    async with aiosqlite.connect(database_path(), timeout=10) as db:
        db.row_factory = aiosqlite.Row
        await db.execute("PRAGMA foreign_keys=ON")
        if write:
            await db.execute("BEGIN IMMEDIATE")
        try:
            yield db
            if write:
                await db.commit()
        except BaseException:
            if write:
                await db.rollback()
            raise


async def row(db, sql: str, values=()):
    result = await (await db.execute(sql, values)).fetchone()
    return dict(result) if result is not None else None


async def put_asset(db, account_id: str, mime: str, data: bytes) -> str:
    asset_id = uuid4().hex
    await db.execute("INSERT INTO media_assets VALUES(?,?,?,?)", (asset_id, account_id, mime, data))
    return asset_id


async def rows(db, sql: str, values=()):
    return [dict(item) for item in await (await db.execute(sql, values)).fetchall()]


async def insert(db, sql: str, values=()) -> int:
    return (await db.execute(sql, values)).lastrowid


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def found(value):
    if value is None:
        raise HTTPException(404, "找不到该内容。")
    return value


async def owned_character(db, account_id: str, character_id: int):
    return found(await row(db, "SELECT * FROM characters WHERE account_id=? AND id=?", (account_id, character_id)))


async def owned_world(db, account_id: str, world_id: int):
    return found(await row(db, """
        SELECT id,name,content,updated_at FROM client_worlds WHERE account_id=? AND id=?
    """, (account_id, world_id)))


async def owned_conversation(db, account_id: str, conversation_id: int):
    return found(await row(db, """
        SELECT c.*, r.name AS character_name, r.avatar
        FROM conversations c JOIN characters r ON c.character_id=r.id
        WHERE c.account_id=? AND c.id=?
    """, (account_id, conversation_id)))


async def conversation_has_call(db, conversation_id: int):
    return await row(db, f"SELECT id FROM client_calls WHERE conversation_id=? AND {LIVE_CALL}", (conversation_id,))
