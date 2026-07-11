from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest

import backend.mcp.daily_habits as daily_habits_module
import backend.mcp.schedule_generator as schedule_generator_module
import backend.utils.companion_schedule as companion_schedule_module
from backend.core.proactive.scheduler import ProactiveChatScheduler
from backend.mcp.daily_habits import DailyHabitsPlugin
from backend.mcp.schedule_generator import DailyScheduleGenerator, default_generated_path, load_daily_schedule_generation_config
from backend.providers.openai_provider import OpenAIProvider
from backend.utils.companion_schedule import companion_schedule_dir, companion_scope_key


def test_companion_schedule_paths_are_isolated(monkeypatch):
    monkeypatch.setattr(companion_schedule_module, "resolve_companion_scope_id", lambda raw: str(raw))
    assert companion_scope_key("companion:7") == "companion_7"
    assert companion_schedule_dir("companion:7").name == "companion_7"
    assert default_generated_path("companion:7").as_posix().endswith(
        "data/personal/companion_schedules/companion_7/generated_schedule.json"
    )


def test_daily_habits_infers_companion_from_session(monkeypatch):
    monkeypatch.setattr(daily_habits_module, "resolve_companion_scope_id", lambda raw: str(raw) if raw else None)
    monkeypatch.setattr(daily_habits_module, "infer_companion_scope_id", lambda user_id=None, session_id=None: "companion:12")
    plugin = DailyHabitsPlugin(companion_id="companion:12")
    now = datetime.fromisoformat("2026-06-08T08:30:00+08:00")
    status = plugin._current_status(
        at=now,
        user_id="companion:12",
        session_id="companion_session:12:linyu:test_user",
    )
    assert status is not None
    assert status.get("companion_id") == "companion:12"


def test_load_daily_schedule_generation_config_merges_per_companion(monkeypatch):
    monkeypatch.setattr(schedule_generator_module, "resolve_companion_scope_id", lambda raw: str(raw) if raw else None)

    class DummyConfig:
        def get(self, key, default=None):
            if key != "daily_schedule_generation":
                return default
            return {
                "enabled": True,
                "timezone": "Asia/Shanghai",
                "persona_name": "全局",
                "per_companion": {
                    "companion:5": {
                        "persona_name": "伴侣五号",
                        "timezone": "UTC+8",
                    }
                },
            }

    import backend.config as backend_config_module

    monkeypatch.setattr(backend_config_module, "config", DummyConfig())
    merged = load_daily_schedule_generation_config("companion:5")
    assert merged["enabled"] is True
    assert merged["persona_name"] == "伴侣五号"
    assert merged["timezone"] == "UTC+8"
    assert "per_companion" not in merged


def test_schedule_generator_parses_wrapped_object_payload(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(schedule_generator_module, "resolve_companion_scope_id", lambda raw: str(raw) if raw else None)
    generator = DailyScheduleGenerator(
        bot=SimpleNamespace(provider=object()),
        output_path=tmp_path / "generated_schedule.json",
        timezone_name="Asia/Shanghai",
    )
    raw = """
    下面是结果：
    ```json
    {
      "slots": [
        {"time": "08:00-09:00", "activity": "起床洗漱", "description": "我刚醒，先慢慢收拾一下。"},
        {"start_time": "09:00", "end_time": "10:00", "name": "早餐", "desc": "去吃早餐，顺便看看今天安排。"}
      ]
    }
    ```
    """
    slots = generator._parse_slots(raw)
    assert slots == [
        {"start": "08:00", "end": "09:00", "activity": "起床洗漱", "desc": "我刚醒，先慢慢收拾一下。"},
        {"start": "09:00", "end": "10:00", "activity": "早餐", "desc": "去吃早餐，顺便看看今天安排。"},
    ]


def test_schedule_generator_respects_auto_window(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(schedule_generator_module, "resolve_companion_scope_id", lambda raw: str(raw) if raw else None)
    generator = DailyScheduleGenerator(
        bot=SimpleNamespace(provider=object()),
        output_path=tmp_path / "generated_schedule.json",
        timezone_name="Asia/Shanghai",
    )
    monkeypatch.setattr(
        generator,
        "_load_gen_config",
        lambda: {
            "enabled": True,
            "generate_window_start": "00:00",
            "generate_window_end": "06:00",
        },
    )
    assert generator.should_auto_generate_at(datetime.fromisoformat("2026-06-08T02:30:00+08:00")) is True
    assert generator.should_auto_generate_at(datetime.fromisoformat("2026-06-08T09:30:00+08:00")) is False


@pytest.mark.asyncio
async def test_daily_habits_auto_context_generates_today_when_missing(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(daily_habits_module, "resolve_companion_scope_id", lambda raw: str(raw) if raw else None)
    monkeypatch.setattr(daily_habits_module, "infer_companion_scope_id", lambda user_id=None, session_id=None: "companion:9")
    monkeypatch.setattr(daily_habits_module.DailyHabitsPlugin, "default_config_path", staticmethod(lambda companion_id=None: tmp_path / "daily_habits.json"))
    monkeypatch.setattr(daily_habits_module, "default_generated_path", lambda companion_id=None: tmp_path / "generated_schedule.json")
    monkeypatch.setattr(
        daily_habits_module,
        "load_daily_schedule_generation_config",
        lambda companion_id=None: {"enabled": True, "timezone": "Asia/Shanghai"},
    )
    monkeypatch.setattr(DailyHabitsPlugin, "_is_runtime_today", lambda self, now: True)

    class DummyGenerator:
        def __init__(self, *args, **kwargs):
            self.slots = [
                {"start": "08:00", "end": "10:00", "activity": "早餐", "desc": "我在吃早餐。"},
            ]

        def is_generated_today(self):
            return False

        def get_today_slots(self):
            return self.slots

        async def generate_for_today(self, force: bool = False):
            payload = {
                "date": "2026-06-08",
                "generated_at": "2026-06-08T08:01:00+08:00",
                "companion_id": "companion:9",
                "slots": self.slots,
            }
            (tmp_path / "generated_schedule.json").write_text(
                json.dumps(payload, ensure_ascii=False),
                encoding="utf-8",
            )
            return True

    monkeypatch.setattr(daily_habits_module, "DailyScheduleGenerator", DummyGenerator)
    plugin = DailyHabitsPlugin(companion_id="companion:9")
    monkeypatch.setitem(sys.modules, "backend.api.bot_provider", SimpleNamespace(get_bot=lambda: None))

    status = await plugin._current_status_async(
        at=datetime.fromisoformat("2026-06-08T08:30:00+08:00"),
        user_id="companion:9",
        session_id="companion_session:9:linyu:test_user",
    )
    assert status is not None
    assert status["schedule"] == "generated"
    assert status["activity"] == "早餐"


@pytest.mark.asyncio
async def test_proactive_scheduler_only_auto_generates_inside_window(monkeypatch):
    scheduler = ProactiveChatScheduler(SimpleNamespace())
    scheduler._config = {"timezone": "Asia/Shanghai"}

    monkeypatch.setattr(schedule_generator_module, "load_daily_schedule_generation_config", lambda scope=None: {"enabled": True, "timezone": "Asia/Shanghai"})
    monkeypatch.setattr("backend.core.proactive.scheduler.account_registry.list_companions", lambda enabled=True: [])

    calls = []

    class DummyGenerator:
        def __init__(self, *args, **kwargs):
            pass

        def is_generated_today(self):
            return False

        def should_auto_generate_at(self, at):
            return at.hour < 6

        async def generate_for_today(self, force: bool = False):
            calls.append(force)
            return True

    monkeypatch.setattr("backend.core.proactive.scheduler.DailyScheduleGenerator", DummyGenerator, raising=False)
    monkeypatch.setattr("backend.mcp.schedule_generator.DailyScheduleGenerator", DummyGenerator)

    await scheduler._check_and_generate_daily_schedule(datetime.fromisoformat("2026-06-08T09:00:00+08:00"))
    assert calls == []

    await scheduler._check_and_generate_daily_schedule(datetime.fromisoformat("2026-06-08T02:00:00+08:00"))
    assert calls == [False]


def test_openai_provider_extracts_text_from_content_blocks():
    provider = object.__new__(OpenAIProvider)
    result = {
        "choices": [
            {
                "message": {
                    "content": [
                        {"type": "text", "text": "{\"slots\": [{\"start\": \"08:00\", \"end\": \"09:00\", \"activity\": \"早餐\", \"desc\": \"我在吃早餐。\"}]}"}
                    ]
                }
            }
        ]
    }
    extracted = provider._extract_message_text(result)
    assert "\"slots\"" in extracted


def test_openai_provider_falls_back_when_content_is_null():
    provider = object.__new__(OpenAIProvider)
    result = {
        "choices": [
            {
                "message": {
                    "content": None,
                    "output_text": "```json\n[{\"start\":\"08:00\",\"end\":\"09:00\",\"activity\":\"早餐\",\"desc\":\"我在吃早餐。\"}]\n```",
                }
            }
        ]
    }
    extracted = provider._extract_message_text(result)
    assert "早餐" in extracted


def test_schedule_generator_uses_non_thinking_kwargs_for_deepseek(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(schedule_generator_module, "resolve_companion_scope_id", lambda raw: str(raw) if raw else None)

    class DummyProvider:
        provider_name = "deepseek"
        model = "deepseek-v4-pro"
        api_base = "https://api.deepseek.com"

    generator = DailyScheduleGenerator(
        bot=SimpleNamespace(provider=DummyProvider()),
        output_path=tmp_path / "generated_schedule.json",
        timezone_name="Asia/Shanghai",
    )
    kwargs = generator._build_generation_call_kwargs(DummyProvider(), {"llm": {"max_tokens": 900}})
    assert kwargs["max_tokens"] >= 2000
    assert kwargs["extra_body"] == {"thinking": {"type": "disabled"}}
