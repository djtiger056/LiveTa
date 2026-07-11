from __future__ import annotations

from pathlib import Path
from typing import Optional

from backend.accounts import account_registry
from backend.personal_storage import PERSONAL_DATA_DIR
from backend.utils.companion_identity import (
    companion_user_id,
    parse_companion_memory_session_id,
    parse_companion_session_id,
    parse_companion_user_id,
)


COMPANION_SCHEDULES_DIR = PERSONAL_DATA_DIR / "companion_schedules"


def resolve_companion_scope_id(raw_companion_id: Optional[str]) -> Optional[str]:
    raw = str(raw_companion_id or "").strip()
    if not raw:
        return None

    companion_pk: Optional[int] = None

    if raw.isdigit():
        companion_pk = int(raw)
    elif raw.startswith("companion:linyu:"):
        legacy_ai_account_id = raw.rsplit(":", 1)[-1].strip()
        if legacy_ai_account_id.isdigit():
            companion_pk = account_registry.resolve_legacy_linyu_ai_companion_id(int(legacy_ai_account_id))
    else:
        companion_pk = parse_companion_user_id(raw)

    if companion_pk is None:
        return None

    if not account_registry.get_companion(
        companion_pk,
        include_bindings=False,
        include_platform_accounts=False,
    ):
        return None

    return companion_user_id(companion_pk)


def infer_companion_scope_id(
    user_id: Optional[str] = None,
    session_id: Optional[str] = None,
) -> Optional[str]:
    direct = resolve_companion_scope_id(user_id)
    if direct:
        return direct

    parsed_session = parse_companion_session_id(str(session_id or ""))
    if parsed_session:
        companion_pk = parsed_session.get("companion_id")
        if str(companion_pk or "").isdigit():
            return companion_user_id(int(str(companion_pk)))

    parsed_memory = parse_companion_memory_session_id(str(session_id or ""))
    if parsed_memory is not None:
        return companion_user_id(parsed_memory)

    return None


def companion_scope_key(companion_id: Optional[str]) -> str:
    resolved = resolve_companion_scope_id(companion_id)
    if not resolved:
        return "default"

    companion_pk = parse_companion_user_id(resolved)
    if companion_pk is None:
        return "default"
    return f"companion_{companion_pk}"


def companion_schedule_dir(companion_id: Optional[str] = None) -> Path:
    target = COMPANION_SCHEDULES_DIR / companion_scope_key(companion_id)
    target.mkdir(parents=True, exist_ok=True)
    return target

