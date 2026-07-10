"""
每日作息生成 API

提供手动触发生成、查看当前状态、查看今日作息表等接口。
"""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from .bot_provider import get_bot
from ..mcp.schedule_generator import (
    DailyScheduleGenerator,
    default_generated_path,
    load_daily_schedule_generation_config,
)
from ..config import config
from ..utils.companion_schedule import resolve_companion_scope_id

router = APIRouter(prefix="/api/daily-schedule", tags=["daily_schedule"])


# --------------------------------------------------------------------------- #
#  请求/响应模型
# --------------------------------------------------------------------------- #

class GenerateRequest(BaseModel):
    force: bool = False  # True 时强制重新生成（即使今天已生成）


class DailyScheduleConfigRequest(BaseModel):
    enabled: bool = True
    generate_window_start: str = "00:00"
    generate_window_end: str = "06:00"
    persona_name: str = ""
    persona_desc: str = ""
    prompt_template: str = ""
    timezone: str = ""
    llm: Optional[Dict[str, Any]] = None


# --------------------------------------------------------------------------- #
#  工具函数
# --------------------------------------------------------------------------- #

def _resolve_companion_id_or_raise(companion_id: Optional[str]) -> Optional[str]:
    raw = str(companion_id or "").strip()
    if not raw:
        return None
    resolved = resolve_companion_scope_id(raw)
    if not resolved:
        raise HTTPException(status_code=400, detail="无效的 companion_id")
    return resolved


def _get_generator(companion_id: Optional[str] = None) -> DailyScheduleGenerator:
    bot = get_bot()
    resolved_companion_id = _resolve_companion_id_or_raise(companion_id)
    gen_cfg = load_daily_schedule_generation_config(resolved_companion_id)
    tz = gen_cfg.get("timezone") or config.get("proactive_chat", {}).get("timezone", "Asia/Shanghai")
    return DailyScheduleGenerator(
        bot=bot,
        timezone_name=tz,
        companion_id=resolved_companion_id,
    )


def _read_generated_file(companion_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    path = default_generated_path(_resolve_companion_id_or_raise(companion_id))
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _build_config_payload(cfg: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    raw = cfg or {}
    return {
        "enabled": raw.get("enabled", True),
        "generate_window_start": raw.get("generate_window_start", "00:00"),
        "generate_window_end": raw.get("generate_window_end", "06:00"),
        "persona_name": raw.get("persona_name", ""),
        "persona_desc": raw.get("persona_desc", ""),
        "prompt_template": raw.get("prompt_template", ""),
        "timezone": raw.get("timezone", ""),
        "llm": raw.get("llm"),
    }


# --------------------------------------------------------------------------- #
#  路由
# --------------------------------------------------------------------------- #

@router.get("/status")
async def get_status(companion_id: Optional[str] = Query(default=None)):
    """
    获取今日作息生成状态。

    返回：
    - generated: 今天是否已生成
    - date: 已生成的日期
    - generated_at: 生成时间
    - slot_count: 时间段数量
    - config_enabled: 配置中是否启用了自动生成
    """
    resolved_companion_id = _resolve_companion_id_or_raise(companion_id)
    gen_cfg = load_daily_schedule_generation_config(resolved_companion_id)
    data = _read_generated_file(resolved_companion_id)
    generator = _get_generator(resolved_companion_id)

    if data and generator.is_generated_today():
        return {
            "generated": True,
            "date": data.get("date"),
            "generated_at": data.get("generated_at"),
            "companion_id": resolved_companion_id,
            "slot_count": len(data.get("slots", [])),
            "config_enabled": gen_cfg.get("enabled", True),
        }
    return {
        "generated": False,
        "date": data.get("date") if data else None,
        "generated_at": data.get("generated_at") if data else None,
        "companion_id": resolved_companion_id,
        "slot_count": 0,
        "config_enabled": gen_cfg.get("enabled", True),
    }


@router.get("/today")
async def get_today_schedule(companion_id: Optional[str] = Query(default=None)):
    """
    获取今日完整作息表（LLM 生成的）。

    若今天尚未生成，返回 404。
    """
    resolved_companion_id = _resolve_companion_id_or_raise(companion_id)
    data = _read_generated_file(resolved_companion_id)
    if not data:
        raise HTTPException(status_code=404, detail="今日作息表尚未生成")

    generator = _get_generator(resolved_companion_id)
    if not generator.is_generated_today():
        raise HTTPException(status_code=404, detail="今日作息表尚未生成（文件为昨天或更早）")

    return data


@router.post("/generate")
async def trigger_generate(req: GenerateRequest, companion_id: Optional[str] = Query(default=None)):
    """
    手动触发生成今日作息表。

    - force=false（默认）：若今天已生成则跳过
    - force=true：强制重新生成
    """
    try:
        resolved_companion_id = _resolve_companion_id_or_raise(companion_id)
        generator = _get_generator(resolved_companion_id)

        # 先检查是否已生成，给出更明确的提示
        if not req.force and generator.is_generated_today():
            data = _read_generated_file(resolved_companion_id)
            return {
                "success": False,
                "message": "今日作息表已存在，如需重新生成请传 force=true",
                "companion_id": resolved_companion_id,
                "slot_count": len(data.get("slots", [])) if data else 0,
                "generated_at": data.get("generated_at") if data else None,
            }

        success = await generator.generate_for_today(force=req.force)
        if success:
            data = _read_generated_file(resolved_companion_id)
            return {
                "success": True,
                "message": "作息表生成成功",
                "companion_id": resolved_companion_id,
                "slot_count": len(data.get("slots", [])) if data else 0,
                "generated_at": data.get("generated_at") if data else None,
            }
        else:
            # generate_for_today 返回 False 但不是因为已存在，说明是 enabled=False 或 LLM 失败
            gen_cfg = load_daily_schedule_generation_config(resolved_companion_id)
            if not gen_cfg.get("enabled", True):
                return {
                    "success": False,
                    "message": "作息生成功能已禁用，请在配置中启用 daily_schedule_generation.enabled",
                    "companion_id": resolved_companion_id,
                    "slot_count": 0,
                    "generated_at": None,
                }
            return {
                "success": False,
                "message": "作息表生成失败（LLM 调用失败或返回格式异常），请检查后端日志",
                "companion_id": resolved_companion_id,
                "slot_count": 0,
                "generated_at": None,
            }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"生成失败: {exc}")


@router.get("/config")
async def get_schedule_config(companion_id: Optional[str] = Query(default=None)):
    resolved_companion_id = _resolve_companion_id_or_raise(companion_id)
    return {
        "companion_id": resolved_companion_id,
        "config": _build_config_payload(load_daily_schedule_generation_config(resolved_companion_id)),
    }


@router.post("/config")
async def save_schedule_config(
    request: DailyScheduleConfigRequest,
    companion_id: Optional[str] = Query(default=None),
):
    resolved_companion_id = _resolve_companion_id_or_raise(companion_id)
    payload = request.model_dump()

    if resolved_companion_id:
        current = config.get("daily_schedule_generation", {}) or {}
        per_companion = dict(current.get("per_companion") or {})
        per_companion[resolved_companion_id] = payload
        update_payload = {"per_companion": per_companion}
    else:
        update_payload = payload

    config.update_config("daily_schedule_generation", update_payload)
    config.refresh_from_file()
    return {"success": True, "companion_id": resolved_companion_id}
