"""
每日作息生成器

在每天凌晨固定时间段（默认 00:00-06:00）调用 LLM，
根据提示词模板生成一整天的详细作息表，写入 data/generated_schedule.json。
DailyHabitsPlugin 优先读取该文件，实现"AI 有真实生活状态"的效果。
"""

from __future__ import annotations

import ast
import json
import logging
import re
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from backend.prompt_assembly import PromptAssembler, PromptBlueprint, invoke_provider_chat
from backend.utils.companion_schedule import companion_schedule_dir, resolve_companion_scope_id

try:
    from zoneinfo import ZoneInfo
except Exception:  # pragma: no cover
    ZoneInfo = None  # type: ignore

logger = logging.getLogger(__name__)

TIME_RANGE_RE = re.compile(
    r"(?P<start>\d{1,2}[:：]\d{2})\s*(?:-|~|—|–|至|到)\s*(?P<end>\d{1,2}[:：]\d{2})"
)

# --------------------------------------------------------------------------- #
#  默认提示词模板
# --------------------------------------------------------------------------- #

DEFAULT_GENERATION_PROMPT = """\
今天是 {weekday_cn}（{date_str}），请你以"{persona_name}"的身份，
为今天生成一份真实、自然、有随机性的详细作息时间表。

要求：
1. 时间段覆盖全天 00:00-24:00，不留空白，相邻时间段首尾相接。
2. 每个时间段包含：开始时间、结束时间、活动名称（简短，4-10字）、活动描述（15-40字，第一人称，口语化，体现当下状态和心情）。
3. 作息要有真实感和随机性：
   - 睡眠时间可在 22:30-01:30 之间随机入睡，07:00-09:30 之间随机起床（周末可更晚）。
   - 三餐时间可在合理范围内浮动 ±30 分钟。
   - 加入 1-3 个"意外小插曲"（如突然刷到有趣视频、和室友聊天、出去买零食等）。
   - 今天是{weekday_cn}，{weekday_hint}。
4. 描述要符合"{persona_name}"的人设：{persona_desc}
5. 严格按照以下 JSON 格式输出，不要有任何额外文字：

```json
[
  {{"start": "HH:MM", "end": "HH:MM", "activity": "活动名称", "desc": "活动描述"}},
  ...
]
```
"""

WEEKDAY_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
WEEKDAY_HINTS = {
    0: "工作日，有课，需要早起",
    1: "工作日，有课，需要早起",
    2: "工作日，有课，需要早起",
    3: "工作日，有课，需要早起",
    4: "工作日，明天就周末了，心情轻松一些",
    5: "周末，可以睡懒觉，不用上课",
    6: "周末，明天要上课了，可能有点小焦虑",
}


def load_daily_schedule_generation_config(companion_id: Optional[str] = None) -> Dict[str, Any]:
    try:
        from backend.config import config as global_config

        cfg = global_config.get("daily_schedule_generation", {}) or {}
        resolved_companion_id = resolve_companion_scope_id(companion_id)
        per_companion = cfg.get("per_companion") or {}
        if resolved_companion_id and isinstance(per_companion, dict):
            scoped = per_companion.get(resolved_companion_id)
            if not scoped:
                companion_pk = resolved_companion_id.split(":", 1)[-1]
                scoped = per_companion.get(companion_pk)
            if isinstance(scoped, dict):
                merged = json.loads(json.dumps(cfg, ensure_ascii=False))
                merged.pop("per_companion", None)
                merged.update(scoped)
                return merged

        cfg = json.loads(json.dumps(cfg, ensure_ascii=False))
        cfg.pop("per_companion", None)
        return cfg
    except Exception:
        return {}


# --------------------------------------------------------------------------- #
#  生成结果存储路径
# --------------------------------------------------------------------------- #

def default_generated_path(companion_id: Optional[str] = None) -> Path:
    if companion_id:
        return companion_schedule_dir(companion_id) / "generated_schedule.json"
    return Path("data") / "generated_schedule.json"


# --------------------------------------------------------------------------- #
#  核心生成器
# --------------------------------------------------------------------------- #

class DailyScheduleGenerator:
    """
    调用 LLM 生成当天作息表，并持久化到 data/generated_schedule.json。

    外部调用方式：
        generator = DailyScheduleGenerator(bot)
        await generator.generate_for_today()
    """

    def __init__(
        self,
        bot,
        output_path: Optional[Path] = None,
        timezone_name: str = "Asia/Shanghai",
        companion_id: Optional[str] = None,
    ):
        self.bot = bot
        self.companion_id = resolve_companion_scope_id(companion_id)
        self.output_path = Path(output_path or default_generated_path(self.companion_id))
        self.output_path.parent.mkdir(parents=True, exist_ok=True)
        self._tz = self._resolve_tz(timezone_name)
        self._prompt_assembler = PromptAssembler()

    # ------------------------------------------------------------------ #
    #  公开接口
    # ------------------------------------------------------------------ #

    async def generate_slots(self, today: date, name: str, persona: str, provider) -> List[Dict[str, Any]]:
        prompt = self._build_prompt(today, {"persona_name": name, "persona_desc": persona})
        options = self._build_generation_call_kwargs(provider, {})
        options["max_tokens"] = None
        retry_prompt = (
            f"请为角色 {name} 生成 {today.isoformat()} 的作息。人设：{persona}\n"
            '只返回 JSON 数组，每项包含 start、end、activity、desc，使用简短描述。'
            '用 HH:MM 表示时间，从 00:00 开始，连续覆盖全天，最后在 24:00 结束。'
        )
        for instruction in (prompt, retry_prompt):
            response = await invoke_provider_chat(provider, [{"role": "user", "content": instruction}], **options)
            slots = self._parse_slots(response)
            if slots and slots[-1]["start"] != "00:00" and slots[-1]["end"] == "00:00":
                slots[-1]["end"] = "24:00"
            if (slots and slots[0]["start"] == "00:00" and slots[-1]["end"] == "24:00"
                    and all(slot["start"] < slot["end"] for slot in slots)
                    and all(slot["end"] == following["start"] for slot, following in zip(slots, slots[1:]))):
                return slots
        return []

    async def generate_for_today(self, force: bool = False) -> bool:
        """
        生成今天的作息表。

        Args:
            force: True 时忽略"今天已生成"检查，强制重新生成。

        Returns:
            True 表示成功生成并写入，False 表示跳过或失败。
        """
        today = self._today()

        if not force and self._already_generated(today):
            logger.info("[ScheduleGen] 今天（%s）已生成过作息表，跳过。", today)
            return False

        cfg = self._load_gen_config()
        if not cfg.get("enabled", True):
            logger.info("[ScheduleGen] 作息生成功能已禁用，跳过。")
            return False

        prompt = self._build_prompt(today, cfg)
        logger.debug("[ScheduleGen] 开始为 %s 生成作息表。", today)

        try:
            raw = await self._call_llm(prompt, cfg)
        except Exception as exc:
            logger.error("[ScheduleGen] LLM 调用失败: %s", exc)
            return False

        slots = self._parse_slots(raw)
        if not slots:
            logger.error(
                "[ScheduleGen] LLM 返回内容解析失败，未写入今日作息表。raw=%s",
                self._preview_raw(raw),
            )
            return False

        self._write(today, slots)
        logger.debug("[ScheduleGen] 作息表已生成，共 %d 个时间段。", len(slots))
        return True

    def get_today_slots(self) -> Optional[List[Dict[str, Any]]]:
        """读取今天已生成的作息槽位，若不存在返回 None。"""
        today = self._today()
        if not self._already_generated(today):
            return None
        try:
            data = json.loads(self.output_path.read_text(encoding="utf-8"))
            return data.get("slots") or []
        except Exception:
            return None

    def is_generated_today(self) -> bool:
        return self._already_generated(self._today())

    def should_auto_generate_at(self, at: Optional[datetime] = None) -> bool:
        """
        判断某个时刻是否处于“每日自动预生成”的时间窗内。

        手动生成与运行时缺失补生成不受该窗口限制。
        """
        cfg = self._load_gen_config()
        if not cfg.get("enabled", True):
            return False

        now = at.astimezone(self._tz) if at else datetime.now(self._tz)
        if self._already_generated(now.date()):
            return False

        start_t, end_t = self._auto_generate_window(cfg)
        return self._is_within_window(now, start_t, end_t)

    # ------------------------------------------------------------------ #
    #  内部方法
    # ------------------------------------------------------------------ #

    def _today(self) -> date:
        return datetime.now(self._tz).date()

    def _already_generated(self, today: date) -> bool:
        if not self.output_path.exists():
            return False
        try:
            data = json.loads(self.output_path.read_text(encoding="utf-8"))
            stored = data.get("date")
            return stored == str(today)
        except Exception:
            return False

    def _load_gen_config(self) -> Dict[str, Any]:
        """从全局 config 读取 daily_schedule_generation 节。"""
        return load_daily_schedule_generation_config(self.companion_id)

    def _auto_generate_window(self, cfg: Dict[str, Any]) -> Tuple[time, time]:
        start_t = self._parse_window_time(cfg.get("generate_window_start"), default="00:00")
        end_t = self._parse_window_time(cfg.get("generate_window_end"), default="06:00")
        return start_t, end_t

    def _parse_window_time(self, value: Any, default: str) -> time:
        normalized = self._normalize_time_value(value) or default
        if normalized == "24:00":
            normalized = "00:00"
        try:
            return time.fromisoformat(normalized)
        except ValueError:
            return time.fromisoformat(default)

    @staticmethod
    def _is_within_window(now: datetime, start_t: time, end_t: time) -> bool:
        if start_t == end_t:
            return True

        start_dt = datetime.combine(now.date(), start_t, tzinfo=now.tzinfo)
        end_dt = datetime.combine(now.date(), end_t, tzinfo=now.tzinfo)

        if end_dt > start_dt:
            return start_dt <= now <= end_dt

        prev_start = start_dt - timedelta(days=1)
        next_end = end_dt + timedelta(days=1)
        return prev_start <= now <= end_dt or start_dt <= now <= next_end

    def _build_prompt(self, today: date, cfg: Dict[str, Any]) -> str:
        weekday_idx = today.weekday()  # 0=Monday
        weekday_cn = WEEKDAY_CN[weekday_idx]
        weekday_hint = WEEKDAY_HINTS.get(weekday_idx, "")
        date_str = today.strftime("%Y年%m月%d日")

        # 从 system_prompt 里提取人设名称和描述（简单截取前 200 字）
        persona_name = cfg.get("persona_name", "小馨")
        persona_desc = cfg.get("persona_desc", "温柔黏人的大三女生，异地恋，校园生活")

        template = cfg.get("prompt_template") or DEFAULT_GENERATION_PROMPT
        return template.format(
            weekday_cn=weekday_cn,
            date_str=date_str,
            weekday_hint=weekday_hint,
            persona_name=persona_name,
            persona_desc=persona_desc,
        )

    async def _call_llm(self, prompt: str, cfg: Dict[str, Any]) -> str:
        """调用 LLM 生成作息表文本。"""
        # 优先使用专用 LLM 配置（可在 daily_schedule_generation.llm 中覆盖）
        llm_override = cfg.get("llm") or {}

        if llm_override:
            # 使用独立 provider
            from backend.providers import get_provider
            provider = get_provider(
                llm_override.get("provider", "openai"),
                llm_config=llm_override,
            )
        else:
            # 复用 bot 的默认 provider
            provider = getattr(self.bot, "provider", None)
            if provider is None:
                raise RuntimeError("Bot provider 未初始化")

        rendered = self._prompt_assembler.render_messages(
            PromptBlueprint(name="daily_schedule_generation_v2"),
            [
                self._prompt_assembler.make_identity_block(
                    block_id="schedule_role",
                    title="角色定位",
                    content="你是一个作息表生成助手。",
                    stability="static",
                ),
                self._prompt_assembler.make_behavior_block(
                    block_id="schedule_rules",
                    title="输出原则",
                    rules=[
                        "输出必须是 JSON 数组，不要附加解释文字。",
                        "时间段必须覆盖全天且首尾相接。",
                        "作息要真实、自然、可执行。",
                    ],
                    stability="static",
                ),
                self._prompt_assembler.make_task_block(
                    block_id="schedule_task",
                    title="输出目标",
                    content="生成当天的详细作息时间表。",
                    stability="turn",
                ),
                self._prompt_assembler.make_input_block(
                    block_id="schedule_input",
                    title="生成要求",
                    content=prompt,
                    stability="turn",
                ),
            ],
        )

        call_kwargs = self._build_generation_call_kwargs(provider, cfg)
        if hasattr(provider, "chat"):
            return await invoke_provider_chat(
                provider,
                rendered.messages,
                prompt_trace=rendered.trace,
                **call_kwargs,
            )
        raise RuntimeError(f"Provider {provider} 不支持 chat 方法")

    def _build_generation_call_kwargs(self, provider: Any, cfg: Dict[str, Any]) -> Dict[str, Any]:
        call_kwargs: Dict[str, Any] = {
            "temperature": cfg.get("temperature", 0.3),
            "max_tokens": self._suggest_max_tokens(cfg),
        }

        provider_name = str(getattr(provider, "provider_name", "") or "").strip().lower()
        model_name = str(getattr(provider, "model", "") or "").strip().lower()
        api_base = str(getattr(provider, "api_base", "") or "").strip().lower()

        if provider_name == "deepseek" or "deepseek" in model_name or "deepseek" in api_base:
            call_kwargs["extra_body"] = {
                "thinking": {
                    "type": "disabled",
                }
            }

        return call_kwargs

    @staticmethod
    def _suggest_max_tokens(cfg: Dict[str, Any]) -> int:
        raw = cfg.get("llm", {}).get("max_tokens") if isinstance(cfg.get("llm"), dict) else None
        try:
            parsed = int(raw) if raw is not None else 0
        except (TypeError, ValueError):
            parsed = 0
        return max(parsed, 2000, 1200)

    def _parse_slots(self, raw: Any) -> List[Dict[str, Any]]:
        """从 LLM 输出中提取并规范化作息槽位。"""
        for payload in self._candidate_payloads(raw):
            slots = self._normalize_slots_payload(payload)
            if slots:
                return slots
        return []

    def _candidate_payloads(self, raw: Any) -> List[Any]:
        candidates: List[Any] = []

        if isinstance(raw, (list, dict)):
            candidates.append(raw)
            nested_text = self._extract_text_like_value(raw)
            if nested_text:
                candidates.extend(self._candidate_payloads(nested_text))
            return candidates

        raw_text = self._coerce_raw_text(raw)
        if not raw_text:
            return candidates

        direct = self._safe_load_json(raw_text)
        if direct is not None:
            candidates.append(direct)

        seen_fragments: set[str] = set()
        for fragment in self._extract_json_fragments(raw_text):
            fragment = fragment.strip()
            if not fragment or fragment in seen_fragments:
                continue
            seen_fragments.add(fragment)
            parsed = self._safe_load_json(fragment)
            if parsed is not None:
                candidates.append(parsed)

        return candidates

    def _normalize_slots_payload(self, payload: Any) -> List[Dict[str, Any]]:
        slot_items: Optional[List[Any]] = None

        if isinstance(payload, list):
            slot_items = payload
        elif isinstance(payload, dict):
            for key in ("slots", "schedule", "schedules", "timeline", "items", "data", "result"):
                value = payload.get(key)
                if isinstance(value, list):
                    slot_items = value
                    break
                if isinstance(value, dict):
                    nested = self._normalize_slots_payload(value)
                    if nested:
                        return nested

        if not isinstance(slot_items, list):
            return []

        valid: List[Dict[str, Any]] = []
        for item in slot_items:
            normalized = self._normalize_slot(item)
            if normalized:
                valid.append(normalized)
        return valid

    def _normalize_slot(self, item: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(item, dict):
            return None

        start = self._pick_first_text(
            item,
            ["start", "start_time", "begin", "from", "开始", "开始时间"],
        )
        end = self._pick_first_text(
            item,
            ["end", "end_time", "finish", "to", "结束", "结束时间"],
        )

        if not start or not end:
            time_range = self._pick_first_text(
                item,
                ["time", "time_range", "period", "slot", "range", "时段", "时间", "时间段"],
            )
            parsed_range = self._extract_time_range(time_range)
            if parsed_range:
                start = start or parsed_range[0]
                end = end or parsed_range[1]

        activity = self._pick_first_text(
            item,
            ["activity", "name", "title", "event", "task", "活动", "活动名称"],
        )
        desc = self._pick_first_text(
            item,
            ["desc", "description", "detail", "content", "备注", "描述", "活动描述"],
        ) or ""

        start = self._normalize_time_value(start)
        end = self._normalize_time_value(end)
        activity = str(activity or "").strip()
        desc = str(desc or "").strip()

        if not activity and desc:
            activity = desc[:10]
        if not desc and activity:
            desc = activity

        if not start or not end or not activity:
            return None

        return {
            "start": start,
            "end": end,
            "activity": activity,
            "desc": desc,
        }

    @staticmethod
    def _pick_first_text(item: Dict[str, Any], keys: List[str]) -> str:
        for key in keys:
            value = item.get(key)
            if value is None:
                continue
            if isinstance(value, (dict, list)):
                continue
            text = str(value).strip()
            if text:
                return text
        return ""

    def _extract_time_range(self, value: Any) -> Optional[Tuple[str, str]]:
        text = str(value or "").strip()
        if not text:
            return None

        match = TIME_RANGE_RE.search(text)
        if not match:
            return None

        start = self._normalize_time_value(match.group("start"))
        end = self._normalize_time_value(match.group("end"))
        if not start or not end:
            return None
        return start, end

    @staticmethod
    def _normalize_time_value(value: Any) -> Optional[str]:
        text = str(value or "").strip().replace("：", ":")
        if not text:
            return None

        match = re.fullmatch(r"(\d{1,2}):(\d{2})", text)
        if not match:
            return None

        hour = int(match.group(1))
        minute = int(match.group(2))
        if minute < 0 or minute > 59:
            return None
        if hour == 24 and minute == 0:
            return "24:00"
        if hour < 0 or hour > 23:
            return None
        return f"{hour:02d}:{minute:02d}"

    def _extract_text_like_value(self, payload: Any) -> str:
        if isinstance(payload, str):
            return payload.strip()

        if isinstance(payload, list):
            pieces: List[str] = []
            for item in payload:
                text = self._extract_text_like_value(item)
                if text:
                    pieces.append(text)
            return "\n".join(piece for piece in pieces if piece).strip()

        if not isinstance(payload, dict):
            return ""

        for key in ("content", "text", "message", "output", "answer", "response"):
            value = payload.get(key)
            text = self._extract_text_like_value(value)
            if text:
                return text
        return ""

    def _coerce_raw_text(self, raw: Any) -> str:
        if raw is None:
            return ""
        if isinstance(raw, str):
            return raw
        if isinstance(raw, (dict, list)):
            nested = self._extract_text_like_value(raw)
            if nested:
                return nested
            try:
                return json.dumps(raw, ensure_ascii=False)
            except Exception:
                return str(raw)
        return str(raw)

    def _extract_json_fragments(self, text: str) -> List[str]:
        fragments: List[str] = []

        for block_match in re.finditer(r"```(?:json)?\s*([\s\S]*?)\s*```", text, re.IGNORECASE):
            fragment = block_match.group(1).strip()
            if fragment:
                fragments.append(fragment)

        array_fragment = self._extract_first_balanced_fragment(text, "[", "]")
        if array_fragment:
            fragments.append(array_fragment)

        object_fragment = self._extract_first_balanced_fragment(text, "{", "}")
        if object_fragment:
            fragments.append(object_fragment)

        return fragments

    @staticmethod
    def _extract_first_balanced_fragment(text: str, opener: str, closer: str) -> Optional[str]:
        start_idx = text.find(opener)
        while start_idx != -1:
            depth = 0
            in_string = False
            escaped = False

            for idx in range(start_idx, len(text)):
                ch = text[idx]
                if in_string:
                    if escaped:
                        escaped = False
                    elif ch == "\\":
                        escaped = True
                    elif ch == '"':
                        in_string = False
                    continue

                if ch == '"':
                    in_string = True
                    continue
                if ch == opener:
                    depth += 1
                elif ch == closer:
                    depth -= 1
                    if depth == 0:
                        return text[start_idx : idx + 1]

            start_idx = text.find(opener, start_idx + 1)
        return None

    def _safe_load_json(self, text: str) -> Optional[Any]:
        cleaned = self._sanitize_json_text(text)
        attempts = [cleaned, re.sub(r",\s*([}\]])", r"\1", cleaned)]

        for candidate in attempts:
            try:
                return json.loads(candidate)
            except Exception:
                pass
            try:
                value = ast.literal_eval(candidate)
                if isinstance(value, (list, dict)):
                    return value
            except Exception:
                pass

        return None

    @staticmethod
    def _sanitize_json_text(text: str) -> str:
        return (
            str(text or "")
            .strip()
            .lstrip("\ufeff")
            .replace("“", '"')
            .replace("”", '"')
            .replace("‘", "'")
            .replace("’", "'")
        )

    def _preview_raw(self, raw: Any, limit: int = 280) -> str:
        text = " ".join(self._coerce_raw_text(raw).split())
        if len(text) <= limit:
            return text
        return text[:limit] + "..."

    def _write(self, today: date, slots: List[Dict[str, Any]]):
        """将生成结果写入 JSON 文件。"""
        data = {
            "date": str(today),
            "generated_at": datetime.now(self._tz).isoformat(),
            "companion_id": self.companion_id,
            "slots": slots,
        }
        self.output_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    @staticmethod
    def _resolve_tz(tz_name: str):
        if ZoneInfo:
            try:
                return ZoneInfo(tz_name)
            except Exception:
                pass
        # fallback UTC+8
        return timezone(timedelta(hours=8))
