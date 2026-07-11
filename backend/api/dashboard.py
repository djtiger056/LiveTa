"""
LFBot Dashboard API - 中控台仪表盘数据聚合接口
提供服务状态、响应延迟、情绪概览、系统指标等一站式数据。
"""
from __future__ import annotations

import time
import threading
from collections import deque
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])

# ── 启动时间 ──────────────────────────────────────────────
_start_time = time.time()

# ── 响应延迟环形缓冲 ─────────────────────────────────────
_LATENCY_MAX = 200
_latency_lock = threading.Lock()
_latency_ring: deque[Dict[str, Any]] = deque(maxlen=_LATENCY_MAX)


def record_latency(latency_ms: float, stage: str = "llm") -> None:
    """由 chat/stream 接口调用，记录一次响应延迟。"""
    with _latency_lock:
        _latency_ring.append({
            "latency_ms": round(latency_ms, 2),
            "stage": stage,
            "ts": time.time(),
        })


# ── 消息计数器 ────────────────────────────────────────────
_msg_lock = threading.Lock()
_msg_count_today: int = 0
_msg_count_total: int = 0
_msg_count_date: str = ""


def record_message_count() -> None:
    """由 chat 接口调用，累计消息计数。"""
    global _msg_count_today, _msg_count_total, _msg_count_date
    today = datetime.now().strftime("%Y-%m-%d")
    with _msg_lock:
        if _msg_count_date != today:
            _msg_count_date = today
            _msg_count_today = 0
        _msg_count_today += 1
        _msg_count_total += 1


def _get_msg_counts() -> Dict[str, int]:
    with _msg_lock:
        today = datetime.now().strftime("%Y-%m-%d")
        if _msg_count_date != today:
            return {"today": 0, "total": _msg_count_total}
        return {"today": _msg_count_today, "total": _msg_count_total}


# ── API 端点 ──────────────────────────────────────────────

@router.get("/stats")
async def get_dashboard_stats():
    """聚合中控台所有需要的一次性数据。"""
    uptime_sec = time.time() - _start_time
    h, m, s = int(uptime_sec // 3600), int((uptime_sec % 3600) // 60), int(uptime_sec % 60)

    # 响应延迟
    with _latency_lock:
        recent_latencies = list(_latency_ring)
    avg_latency = 0.0
    p95_latency = 0.0
    if recent_latencies:
        values = [r["latency_ms"] for r in recent_latencies]
        avg_latency = round(sum(values) / len(values), 2)
        sorted_v = sorted(values)
        p95_idx = int(len(sorted_v) * 0.95)
        p95_latency = round(sorted_v[min(p95_idx, len(sorted_v) - 1)], 2)

    msg_counts = _get_msg_counts()

    # 情绪状态 - 通过 cerebellum API 获取
    emotion_state = None
    emotion_history = []
    try:
        from .cerebellum import get_engine
        engine = get_engine()
        snap = engine.snapshot()
        emotion_state = snap.get("state")
        emotion_history = engine.history_snapshot(hours=6, limit=120)
    except Exception:
        pass

    # 适配器状态
    adapters_status = _get_adapters_status()

    # LLM 配置
    llm_info = {}
    try:
        from ..config import config as app_config
        llm_cfg = app_config.llm_config
        llm_info = {
            "provider": llm_cfg.get("provider", "unknown"),
            "model": llm_cfg.get("model", "unknown"),
            "api_base": llm_cfg.get("api_base", ""),
        }
    except Exception:
        pass

    return {
        "uptime": {
            "seconds": round(uptime_sec),
            "formatted": f"{h}h {m}m {s}s",
        },
        "messages": msg_counts,
        "latency": {
            "recent": [_strip_ts(r) for r in recent_latencies[-50:]],
            "avg_ms": avg_latency,
            "p95_ms": p95_latency,
            "sample_count": len(recent_latencies),
        },
        "emotion": emotion_state,
        "emotion_history": emotion_history,
        "adapters": adapters_status,
        "llm": llm_info,
        "server_ts": time.time(),
    }


def _strip_ts(item: Dict[str, Any]) -> Dict[str, Any]:
    return {"latency_ms": item["latency_ms"], "stage": item["stage"]}


def _get_adapters_status() -> Dict[str, Any]:
    """探测各适配器是否在运行。"""
    status: Dict[str, Any] = {
        "console": False,
        "qq": False,
        "linyu": False,
        "proactive": False,
        "cerebellum": False,
        "agent_delegate": False,
        "reminder": False,
    }
    try:
        from ..config import config as app_config
        adapters_cfg = app_config.adapters_config
        status["console"] = adapters_cfg.get("console", {}).get("enabled", False)
        status["qq"] = adapters_cfg.get("qq", {}).get("enabled", False)
    except Exception:
        pass

    try:
        from . import proactive as proactive_api
        status["proactive"] = proactive_api.scheduler_instance is not None
    except Exception:
        pass

    try:
        from .cerebellum import get_engine
        engine = get_engine()
        status["cerebellum"] = getattr(engine, "running", False)
    except Exception:
        pass

    try:
        from .bot_provider import get_bot
        bot = get_bot()
        if bot and bot.agent_delegator:
            status["agent_delegate"] = bot.agent_delegator.enabled
    except Exception:
        pass

    try:
        from . import reminder as reminder_api
        status["reminder"] = reminder_api.scheduler_instance is not None
    except Exception:
        pass

    try:
        from ..adapters.linyu_manager import get_linyu_session_manager
        mgr = get_linyu_session_manager()
        status["linyu"] = mgr is not None
    except Exception:
        pass

    return status
