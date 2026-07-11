# LFBot Flutter 全端复刻设计文档

> 版本: v2.0 | 日期: 2026-06-25
> 目标: 将 LFBot 全部功能复刻为 Flutter Android App，独立运行，无需服务器

---

## 1. 核心思路

### 1.1 旧架构 vs 新架构

```
旧架构:                          新架构:
┌──────────┐  HTTP  ┌──────────┐  ┌──────────────────────────┐
│ React    │───────→│ FastAPI  │  │      Flutter Android App  │
│ Web 前端 │←───────│ 后端     │  │                          │
└──────────┘        │          │  │  ┌──────────────────┐    │
                    │ ├──Bot   │  │  │ 业务逻辑 (Dart)   │    │
                    │ ├──Memory│  │  │ ├──ChatEngine     │    │
                    │ ├──TTS   │  │  │ ├──MemoryManager  │    │
                    │ ├──ASR   │  │  │ ├──EmotionEngine  │    │
                    │ ├──Image  │  │  │ ├──ProactiveChat  │    │
                    │ └──Vision│  │  │ └──...            │    │
                    └────┬─────┘  │  └──────┬───────────┘    │
                         │        │         │                │
                    ┌────▼─────┐  │  ┌──────▼───────────┐    │
                    │ 云端 API │  │  │ 云端 API (直连)    │    │
                    │ yunwu.ai │  │  │ yunwu.ai          │    │
                    │ Silicon  │  │  │ SiliconFlow       │    │
                    │ ModelScope│ │  │ ModelScope        │    │
                    └──────────┘  │  └──────────────────┘    │
                                  │  ┌──────────────────┐    │
                                  │  │ 本地存储 (SQLite)  │    │
                                  │  │ 配置/历史/记忆/状态│    │
                                  │  └──────────────────┘    │
                                  └──────────────────────────┘
```

**关键变化**：所有原来后端做的事情全部移到 App 本地，云端 API 只保留 LLM/TTS/ASR/生图/视觉这些需要 GPU 的服务。

### 1.2 为什么可行

| 原后端模块 | 能否在手机端运行 | 方案 |
|-----------|-----------------|------|
| LLM 调用 | ✅ 纯 HTTP 请求 | Dart HTTP → 云端 API |
| 流式聊天 | ✅ SSE 客户端 | Dart http.Stream → 云端 SSE |
| TTS 合成 | ✅ 纯 HTTP 请求 | Dart HTTP → 云端 API |
| ASR 识别 | ✅ 纯 HTTP 请求 | Dart HTTP → 云端 API |
| 图像生成 | ✅ 纯 HTTP 请求 | Dart HTTP → 云端 API |
| 视觉识别 | ✅ 纯 HTTP 请求 | Dart HTTP → 云端 API |
| 对话历史 | ✅ 内存+SQLite | sqflite 本地存储 |
| 记忆系统(短/中期) | ✅ SQLite | sqflite + 摘要逻辑 |
| 记忆系统(长期向量) | ⚠️ ChromaDB 不可用 | 云端 Embedding + 本地余弦相似度 |
| 情绪引擎 | ✅ 纯计算 | Dart 移植 CerebellumEngine |
| 主动聊天 | ✅ 本地定时器 | Timer + 本地通知 |
| 表情包 | ✅ 内置资源 | assets 打包 或 本地下载 |
| 提示词系统 | ✅ 文件读写 | Dart File/SharedPreferences |
| 提示词增强 | ✅ 词库+逻辑 | YAML 词库 → Dart 移植 |
| 日程生成 | ✅ LLM 调用 | 同聊天 |
| 提醒系统 | ✅ 本地调度 | flutter_local_notifications |
| 多用户 | ✅ SQLite | 本地用户表 |

**唯一需要变通的**：长期记忆的向量搜索。方案是调用云端 Embedding API 获取向量，本地用余弦相似度计算替代 ChromaDB。

---

## 2. 技术栈

| 类别 | 选型 | 说明 |
|------|------|------|
| 框架 | Flutter ≥3.22 | Material 3 |
| 状态管理 | Riverpod ^2.5 | 响应式状态 |
| HTTP | dio ^5.7 | 网络请求+SSE流 |
| 数据库 | sqflite ^2.3 | 本地 SQLite |
| 路由 | go_router ^14.0 | 声明式路由 |
| 音频播放 | audioplayers ^6.0 | TTS 播放 |
| 录音 | record ^5.0 | ASR 录音 |
| 图片 | cached_network_image ^3.4 | 缓存加载 |
| 本地通知 | flutter_local_notifications ^18.0 | 提醒/主动消息 |
| 安全存储 | flutter_secure_storage ^9.0 | API Key 加密存储 |
| Markdown | flutter_markdown ^0.7 | 消息渲染 |
| YAML | yaml ^3.1 | 配置/词库解析 |
| 定时器 | workmanager ^2.1 | 后台定时任务 |
| 设备信息 | device_info_plus ^11.0 | 获取设备特征 |

---

## 3. 项目目录结构

```
lib/
├── main.dart                          # 入口
├── app.dart                           # MaterialApp + 路由 + ProviderScope
│
├── config/
│   ├── env.dart                       # 环境常量（默认 API 地址等）
│   ├── theme.dart                     # Material 3 主题
│   └── app_config.dart               # 全局配置管理（读写本地配置）
│
├── core/
│   ├── api/                           # 云端 API 调用层
│   │   ├── dio_client.dart            # Dio 封装（超时、重试、日志）
│   │   ├── llm_api.dart              # LLM 调用（chat / chat_stream）
│   │   ├── tts_api.dart              # TTS 合成
│   │   ├── asr_api.dart              # ASR 识别
│   │   ├── image_gen_api.dart        # 图像生成
│   │   ├── video_gen_api.dart        # 视频生成
│   │   ├── vision_api.dart           # 视觉识别
│   │   └── embedding_api.dart        # 文本嵌入（长期记忆用）
│   │
│   ├── engine/                        # 业务引擎（从 Python 移植）
│   │   ├── chat_engine.dart           # Bot 核心：组装 prompt → 调用 LLM → 解析响应
│   │   ├── prompt_assembler.dart      # 提示词组装器
│   │   ├── context_builder.dart       # 上下文构建（记忆+历史+情绪→prompt）
│   │   ├── companion_mode.dart        # 伴侣模式（自发分享、关系反思）
│   │   ├── text_splitter.dart         # 智能文本分段
│   │   ├── gen_img_parser.dart        # 图像触发词检测
│   │   ├── gen_video_parser.dart      # 视频触发词检测
│   │   └── tts_tag_parser.dart        # TTS 标签解析
│   │
│   ├── memory/                        # 记忆系统
│   │   ├── memory_manager.dart        # 记忆管理器
│   │   ├── short_term.dart            # 短期记忆（最近 N 轮）
│   │   ├── mid_term.dart              # 中期记忆（对话摘要）
│   │   ├── long_term.dart             # 长期记忆（Embedding + 余弦检索）
│   │   ├── summarizer.dart            # 对话摘要（调用 LLM）
│   │   ├── pending_buffer.dart        # 待处理缓冲区
│   │   └── reminder_detector.dart     # 提醒检测（LLM 提取）
│   │
│   ├── emotion/                       # 小脑情绪引擎
│   │   ├── cerebellum_engine.dart     # 引擎核心（衰减、昼夜节律、动机）
│   │   ├── emotion_state.dart         # 情绪状态模型
│   │   ├── motivation_signal.dart     # 动机信号
│   │   └── circadian.dart             # 昼夜节律计算
│   │
│   ├── proactive/                     # 主动聊天
│   │   ├── proactive_scheduler.dart   # 主动消息调度器
│   │   ├── behavior.dart              # 行为规则（空闲问候、对话跟进）
│   │   └── notification_service.dart  # 本地通知推送
│   │
│   ├── emote/                         # 表情包
│   │   └── emote_manager.dart         # 表情包管理（本地 assets）
│   │
│   ├── prompt_enhancer/               # 提示词增强
│   │   ├── enhancer.dart              # 增强器核心
│   │   └── word_bank.dart             # 词库加载（从 assets）
│   │
│   └── asr/
│       └── asr_manager.dart           # ASR 管理器（录音→识别）
│
├── data/                              # 本地数据库层
│   ├── database.dart                  # sqflite 数据库初始化 + 表结构
│   ├── dao/
│   │   ├── chat_dao.dart              # 对话历史 CRUD
│   │   ├── memory_dao.dart            # 记忆条目 CRUD
│   │   ├── summary_dao.dart           # 对话摘要 CRUD
│   │   ├── reminder_dao.dart          # 提醒 CRUD
│   │   ├── config_dao.dart            # 配置读写
│   │   └── emotion_dao.dart           # 情绪历史 CRUD
│   └── models/                        # 数据库实体模型
│       ├── chat_message_entity.dart
│       ├── memory_item_entity.dart
│       ├── summary_entity.dart
│       ├── reminder_entity.dart
│       └── emotion_log_entity.dart
│
├── models/                            # 业务模型
│   ├── chat_message.dart
│   ├── memory_item.dart
│   ├── cerebellum_state.dart
│   ├── system_config.dart
│   ├── tts_config.dart
│   ├── asr_config.dart
│   ├── image_gen_config.dart
│   ├── video_gen_config.dart
│   ├── vision_config.dart
│   ├── llm_config.dart
│   ├── companion_config.dart
│   ├── emote_config.dart
│   ├── reminder.dart
│   └── schedule.dart
│
├── providers/                         # Riverpod Providers
│   ├── app_init_provider.dart         # 应用初始化（DB、配置加载）
│   ├── auth_provider.dart             # 当前用户状态
│   ├── chat_provider.dart             # 聊天状态管理
│   ├── config_provider.dart           # 全局配置
│   ├── memory_provider.dart           # 记忆系统
│   ├── emotion_provider.dart          # 情绪系统
│   ├── tts_provider.dart              # TTS 状态
│   └── theme_provider.dart            # 主题切换
│
├── pages/                             # 页面
│   ├── splash_page.dart               # 启动页/初始化
│   ├── onboarding_page.dart           # 首次引导（配置 API Key）
│   ├── home/
│   │   └── home_page.dart             # 底部导航主页
│   ├── chat/
│   │   ├── chat_list_page.dart        # 会话列表
│   │   ├── chat_page.dart             # 聊天详情（主核心页面）
│   │   ├── chat_bubble.dart           # 消息气泡组件
│   │   ├── chat_input.dart            # 输入栏
│   │   └── media_widgets.dart         # 图片/视频/表情展示
│   ├── settings/
│   │   ├── settings_page.dart         # 设置列表
│   │   ├── llm_config_page.dart       # LLM 配置
│   │   ├── tts_config_page.dart       # TTS 配置
│   │   ├── asr_config_page.dart       # ASR 配置
│   │   ├── image_gen_config_page.dart
│   │   ├── video_gen_config_page.dart
│   │   ├── vision_config_page.dart
│   │   ├── memory_config_page.dart
│   │   ├── emotion_config_page.dart
│   │   └── about_page.dart
│   ├── personality/
│   │   ├── personality_page.dart      # 人格设定（编辑 prompt）
│   │   └── roleplay_page.dart         # 情景模式
│   ├── memory/
│   │   ├── memory_manage_page.dart    # 记忆管理（列表/搜索/删除）
│   │   └── memory_search_page.dart    # 记忆搜索
│   ├── emotion/
│   │   └── cerebellum_page.dart       # 情绪面板
│   ├── tools/
│   │   ├── emote_manage_page.dart     # 表情包管理
│   │   ├── prompt_enhancer_page.dart
│   │   ├── reminder_page.dart         # 提醒管理
│   │   └── schedule_page.dart         # 日程管理
│   └── profile/
│       └── profile_page.dart          # 用户信息
│
├── widgets/                           # 通用组件
│   ├── loading_indicator.dart
│   ├── error_view.dart
│   ├── audio_player_widget.dart
│   ├── voice_record_button.dart
│   ├── emotion_radar_chart.dart       # 情绪雷达图
│   ├── slider_tile.dart
│   ├── switch_tile.dart
│   └── config_section.dart
│
├── utils/
│   ├── date_utils.dart
│   ├── text_utils.dart
│   ├── audio_utils.dart
│   └── json_utils.dart
│
└── assets/                            # 内置资源
    ├── emotes/                        # 表情包图片
    │   ├── happy/
    │   ├── 爱意/
    │   ├── 伤心/
    │   └── ...
    ├── word_banks/                    # 提示词增强词库
    │   └── portrait.yaml
    └── default_prompts/               # 默认提示词
        ├── system_prompt.md
        └── system_rules.md
```

---

## 4. 数据库设计 (SQLite)

### 4.1 表结构

```sql
-- 对话历史
CREATE TABLE chat_messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id    TEXT NOT NULL,        -- 会话ID
  role          TEXT NOT NULL,        -- 'user' | 'assistant' | 'system'
  content       TEXT NOT NULL,
  audio_data    BLOB,                 -- TTS 音频数据（可选缓存）
  audio_mime    TEXT,                 -- audio/mpeg 等
  emote_path    TEXT,                 -- 表情包路径
  image_data    BLOB,                 -- 生成图片数据
  image_prompt  TEXT,                 -- 生图提示词
  video_url     TEXT,                 -- 视频 URL
  voice_only    INTEGER DEFAULT 0,    -- 是否纯语音回复
  created_at    TEXT NOT NULL,        -- ISO8601
  metadata      TEXT                  -- JSON 扩展字段
);
CREATE INDEX idx_chat_session ON chat_messages(session_id, created_at);

-- 对话摘要（中期记忆）
CREATE TABLE conversation_summaries (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id        TEXT NOT NULL,
  summary           TEXT NOT NULL,
  conversation_range TEXT,            -- "msg_100~msg_120"
  fact_count        INTEGER DEFAULT 0,
  created_at        TEXT NOT NULL
);

-- 长期记忆
CREATE TABLE memory_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  content       TEXT NOT NULL,
  importance    REAL DEFAULT 0.5,     -- 0.0-1.0
  category      TEXT,                 -- 分类标签
  source        TEXT DEFAULT 'auto',  -- 'auto' | 'manual'
  embedding     BLOB,                 -- Float32List 序列化的向量
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_memory_importance ON memory_items(importance DESC);

-- 提醒
CREATE TABLE reminders (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  content         TEXT NOT NULL,
  trigger_time    TEXT NOT NULL,      -- ISO8601
  reminder_message TEXT,              -- 提醒时发送的消息
  status          TEXT DEFAULT 'pending', -- 'pending' | 'sent' | 'cancelled'
  created_at      TEXT NOT NULL
);

-- 情绪历史日志
CREATE TABLE emotion_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  emotions    TEXT NOT NULL,          -- JSON: {"joy": 0.7, "sadness": 0.1, ...}
  dominant    TEXT NOT NULL,
  trigger     TEXT,                   -- 触发原因
  created_at  TEXT NOT NULL
);

-- 配置存储（KV 型）
CREATE TABLE app_config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                -- JSON string
);
```

### 4.2 初始化配置（首次运行时写入）

```dart
// 默认配置（对应原 config.yaml 的核心字段）
const defaultConfig = {
  'llm': {
    'provider': 'yunwu',
    'model': 'gemini-3.1-flash-lite',
    'api_base': 'https://yunwu.ai/v1',
    'api_key': '',
    'temperature': 0.8,
    'max_tokens': 900,
    'frequency_penalty': 0.25,
    'presence_penalty': 0.2,
  },
  'tts': {
    'enabled': false,
    'provider': 'qihang',
    'qihang': {
      'api_base': 'https://api.qhaigc.net/v1',
      'api_key': '',
      'model': 'qhai-tts',
      'voice': '柔情萝莉',
    },
  },
  'asr': {
    'enabled': false,
    'provider': 'siliconflow',
    'siliconflow': {
      'api_base': 'https://api.siliconflow.cn/v1',
      'api_key': '',
      'model': 'FunAudioLLM/SenseVoiceSmall',
    },
  },
  'image_generation': {
    'enabled': false,
    'provider': 'modelscope',
    'modelscope': {
      'api_key': '',
      'model': 'Tongyi-MAI/Z-Image-Turbo',
    },
  },
  'cerebellum': {
    'enabled': true,
  },
  'memory': {
    'short_term_keep_rounds': 30,
    'mid_term_enabled': true,
    'long_term_enabled': true,
    'summary_interval': 20,
  },
};
```

---

## 5. 核心业务逻辑移植

### 5.1 LLM 调用（直接复用 OpenAI 协议）

原后端的 LLM 调用本质上就是标准的 OpenAI Chat Completions API：

```dart
// lib/core/api/llm_api.dart
class LLMApi {
  final Dio _dio;
  final LLMConfig config;

  LLMApi(this.config) : _dio = Dio(BaseOptions(
    baseUrl: config.apiBase,
    headers: {'Authorization': 'Bearer ${config.apiKey}'},
    connectTimeout: const Duration(seconds: 15),
  ));

  // 非流式调用
  Future<String> chat(List<Map<String, String>> messages, {
    double? temperature,
    int? maxTokens,
    double? frequencyPenalty,
    double? presencePenalty,
  }) async {
    final resp = await _dio.post('/chat/completions', data: {
      'model': config.model,
      'messages': messages,
      'temperature': temperature ?? config.temperature,
      'max_tokens': maxTokens ?? config.maxTokens,
      'frequency_penalty': frequencyPenalty ?? config.frequencyPenalty,
      'presence_penalty': presencePenalty ?? config.presencePenalty,
      'stream': false,
    });
    return _extractContent(resp.data);
  }

  // 流式调用（SSE）
  Stream<String> chatStream(List<Map<String, String>> messages) async* {
    final request = await HttpClient().postUrl(
      Uri.parse('${config.apiBase}/chat/completions'),
    );
    request.headers.set('Authorization', 'Bearer ${config.apiKey}');
    request.headers.contentType = ContentType.json;
    request.write(jsonEncode({
      'model': config.model,
      'messages': messages,
      'stream': true,
      'temperature': config.temperature,
      'max_tokens': config.maxTokens,
    }));

    final response = await request.close();
    // 解析 SSE 流: data: {...}\n
    await for (final chunk in response.transform(utf8.decoder)) {
      for (final line in chunk.split('\n')) {
        if (line.startsWith('data: ') && !line.contains('[DONE]')) {
          try {
            final obj = jsonDecode(line.substring(6));
            final delta = obj['choices']?[0]?['delta'];
            final content = delta?['content'];
            if (content != null) yield content;
          } catch (_) {}
        }
      }
    }
  }
}
```

### 5.2 对话引擎（移植 Bot 核心）

```dart
// lib/core/engine/chat_engine.dart
class ChatEngine {
  final LLMApi _llm;
  final MemoryManager _memory;
  final CerebellumEngine _emotion;
  final EmoteManager _emote;
  final TTSApi _tts;
  final ImageGenApi _imageGen;

  // 聊天核心流程
  Stream<ChatEvent> sendMessage(String userId, String sessionId, String message) async* {
    // 1. 记录用户消息到历史
    await _saveUserMessage(sessionId, message);

    // 2. 构建上下文（等价于原 ContextBuilder.build）
    final context = await _buildContext(userId, sessionId, message);

    // 3. 组装提示词（等价于原 PromptAssembler.render）
    final messages = _assemblePrompt(context);

    // 4. 检查是否触发图像生成
    final imgPrompt = _checkImageTrigger(message);
    if (imgPrompt != null) {
      yield ChatEvent.imageGenerating(imgPrompt);
      final img = await _imageGen.generate(imgPrompt);
      yield ChatEvent.imageResult(img);
    }

    // 5. 流式调用 LLM
    String fullResponse = '';
    await for (final token in _llm.chatStream(messages)) {
      fullResponse += token;
      yield ChatEvent.textToken(token);
    }

    // 6. 后处理
    // 6a. 检查 TTS 标签
    final ttsText = _extractTTSTag(fullResponse);
    if (ttsText != null) {
      final audio = await _tts.synthesize(ttsText);
      yield ChatEvent.audioResult(audio);
    }

    // 6b. 检查表情包
    final emote = _emote.pickEmote(fullResponse);
    if (emote != null) {
      yield ChatEvent.emoteResult(emote);
    }

    // 6c. 更新情绪状态
    _emotion.processStimulus(ExternalStimulus(
      stimulusType: 'user_message',
      intensity: 0.3,
      valence: 'positive',
      message: message,
    ));

    // 6d. 触发记忆摘要（如果达到间隔）
    await _memory.maybeSummarize(sessionId, userId);

    // 7. 保存助手回复到历史
    await _saveAssistantMessage(sessionId, fullResponse);

    yield ChatEvent.done();
  }

  // 上下文构建（对应原 bot.py 的 context_builder 逻辑）
  Future<BuildContext> _buildContext(String userId, String sessionId, String msg) async {
    final history = await _memory.getShortTermHistory(sessionId);
    final midTermSummaries = await _memory.getMidTermSummaries(sessionId);
    final longTermMemories = await _memory.searchLongTerm(msg);
    final companionHint = _buildCompanionHint(sessionId, history, msg);
    return BuildContext(
      history: history,
      midTermSummaries: midTermSummaries,
      longTermMemories: longTermMemories,
      companionHint: companionHint,
      emotionState: _emotion.currentState,
    );
  }
}
```

### 5.3 情绪引擎（Dart 移植）

原 Python 的 `CerebellumEngine` 纯计算逻辑，可 1:1 翻译：

```dart
// lib/core/emotion/cerebellum_engine.dart
class CerebellumEngine {
  // 情绪类型（对应原 EMOTIONS）
  static const emotions = ['joy', 'anger', 'sadness', 'pleasure', 'surprise', 'fatigue'];

  // 情绪标签
  static const labels = {
    'joy': '喜悦', 'anger': '愤怒', 'sadness': '悲伤',
    'pleasure': '愉悦', 'surprise': '惊讶', 'fatigue': '疲倦',
  };

  // 基线值（同原 DEFAULT_BASELINES）
  static const defaultBaselines = {
    'joy': 0.35, 'anger': 0.08, 'sadness': 0.15,
    'pleasure': 0.32, 'surprise': 0.12, 'fatigue': 0.20,
  };

  EmotionState _state;
  Timer _tickTimer;
  final CerebellumConfig config;

  // 核心 tick：衰减 + 昼夜节律 + 自主漂移
  // （直接翻译原 engine.py 的 _tick 方法）
  void _tick() {
    for (final emotion in emotions) {
      final baseline = _getBaselineWithCircadian(emotion);
      final current = _state.intensities[emotion] ?? baseline;
      // 向基线衰减
      final decayed = current + (baseline - current) * config.decayRate;
      _state.intensities[emotion] = clamp(decayed);
    }
    // 自主漂移
    if (config.autonomousDrift.enabled && Random().nextDouble() < config.autonomousDrift.driftProbability) {
      _applyAutonomousDrift();
    }
    // 检查动机触发
    _checkMotivations();
  }

  // 外部刺激处理（对话内容影响情绪）
  // （直接翻译原 engine.py 的 process_stimulus 方法）
  void processStimulus(ExternalStimulus stimulus) {
    final valence = stimulus.valence;
    final intensity = clamp(stimulus.intensity, 0, config.maxStimulusStep);
    // 根据 valence 影响对应情绪
    switch (valence) {
      case 'positive':
        _state.intensities['joy'] = clamp((_state.intensities['joy'] ?? 0) + intensity);
        _state.intensities['pleasure'] = clamp((_state.intensities['pleasure'] ?? 0) + intensity * 0.7);
        break;
      case 'negative':
        _state.intensities['sadness'] = clamp((_state.intensities['sadness'] ?? 0) + intensity);
        break;
      // ...
    }
  }

  // 昼夜节律基线调整
  double _getBaselineWithCircadian(String emotion) {
    final now = DateTime.now();
    final hour = now.hour;
    var baseline = config.baselines[emotion] ?? defaultBaselines[emotion] ?? 0.2;
    // 夜间调整（23:00-06:00）
    if (hour >= 23 || hour < 6) {
      final adj = config.circadian['night']?['baseline_adjustments']?[emotion] ?? 0.0;
      baseline += adj as double;
      if (emotion == 'fatigue') {
        baseline = config.circadian['night']?['fatigue_baseline'] ?? 0.55;
      }
    }
    return clamp(baseline);
  }
}
```

### 5.4 记忆系统

#### 短期记忆：最近 N 轮对话，直接从 SQLite 读取

```dart
// lib/core/memory/short_term.dart
class ShortTermMemory {
  final int keepRounds; // 原 short_term_keep_rounds = 30

  Future<List<ChatMessage>> getHistory(String sessionId) async {
    // SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?
    return await chatDao.getRecent(sessionId, limit: keepRounds * 2);
  }
}
```

#### 中期记忆：调用 LLM 生成摘要

```dart
// lib/core/memory/summarizer.dart
class Summarizer {
  final LLMApi _llm;

  // 对应原 memory/summarizer.py 的逻辑
  Future<String> summarize(String sessionId, List<ChatMessage> messages) async {
    final conversationText = messages.map((m) =>
      '${m.role == "user" ? "用户" : "AI"}: ${m.content}'
    ).join('\n');

    final prompt = '''请将以下对话压缩为简短摘要（不超过200字），保留关键信息：
$conversationText''';

    final summary = await _llm.chat([
      {'role': 'user', 'content': prompt}
    ], temperature: 0.2, maxTokens: 300);

    return summary;
  }
}
```

#### 长期记忆：云端 Embedding + 本地余弦相似度

```dart
// lib/core/memory/long_term.dart
class LongTermMemory {
  final EmbeddingApi _embeddingApi;  // 调用云端 Embedding API

  // 存储记忆时：调用 Embedding API 获取向量，存入 SQLite
  Future<void> store(String content, double importance) async {
    final vector = await _embeddingApi.embed(content);
    await memoryDao.insert(content, importance, vector);
  }

  // 搜索相关记忆：获取查询向量 → 本地余弦相似度计算
  Future<List<MemoryItem>> search(String query, {int topK = 5}) async {
    final queryVector = await _embeddingApi.embed(query);
    final allMemories = await memoryDao.getAll();

    // 本地计算余弦相似度
    final scored = allMemories.map((m) => MapEntry(
      m,
      _cosineSimilarity(queryVector, m.embedding),
    )).toList()
      ..sort((a, b) => b.value.compareTo(a.value));

    return scored.take(topK).map((e) => e.key).toList();
  }

  double _cosineSimilarity(List<double> a, List<double> b) {
    double dot = 0, normA = 0, normB = 0;
    for (int i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    return dot / (sqrt(normA) * sqrt(normB));
  }
}

// lib/core/api/embedding_api.dart
class EmbeddingApi {
  // 调用阿里云 text-embedding-v4 或其他 OpenAI 兼容接口
  Future<List<double>> embed(String text) async {
    final resp = await _dio.post('/embeddings', data: {
      'model': 'text-embedding-v4',
      'input': text,
    });
    return List<double>.from(resp.data['data'][0]['embedding']);
  }
}
```

### 5.5 主动聊天系统

```dart
// lib/core/proactive/proactive_scheduler.dart
class ProactiveScheduler {
  Timer _checkTimer;
  final ChatEngine _chatEngine;
  final CerebellumEngine _emotion;

  void start() {
    // 每60秒检查一次（对应原 check_interval_seconds: 60）
    _checkTimer = Timer.periodic(Duration(seconds: 60), (_) => _check());
  }

  Future<void> _check() async {
    final now = DateTime.now();

    // 1. 空闲检测：超过 N 小时没聊天 → 发主动问候
    final lastChat = await getLastUserActivity();
    if (now.difference(lastChat).inHours >= 6) {
      await _sendProactiveGreeting();
    }

    // 2. 情绪驱动：情绪引擎的动机信号
    final motivation = _emotion.popMotivation();
    if (motivation != null) {
      await _handleMotivation(motivation);
    }
  }

  Future<void> _sendProactiveGreeting() async {
    // 调用 LLM 生成自然的问候
    final response = await _chatEngine.generateProactiveReply();
    // 发送本地通知
    await NotificationService.show(
      title: '小馨',
      body: response,
    );
  }
}
```

### 5.6 提示词组装器

对应原 `prompt_assembly/assembler.py` 的分层架构：

```dart
// lib/core/engine/prompt_assembler.dart
class PromptAssembler {
  // 组装完整的 prompt 消息列表
  List<Map<String, String>> render({
    required String identityContent,    // system_prompt.md
    required String capabilityContent,  // system_rules.md
    required List<String> midTermSummaries,
    required List<MemoryItem> longTermMemories,
    required String companionHint,
    required String emotionContext,
    required List<ChatMessage> history,
    required String currentInput,
  }) {
    final systemParts = <String>[];

    // 【角色身份】
    systemParts.add('【角色身份】\n$identityContent');

    // 【行为规则】
    systemParts.add('【行为规则】\n- 保持角色与长期风格一致\n- 优先给出清晰、自然、直接的回复');

    // 【能力边界】
    if (capabilityContent.isNotEmpty) {
      systemParts.add('【能力与协议】\n$capabilityContent');
    }

    // 【补充上下文】
    final contextParts = <String>[];
    if (midTermSummaries.isNotEmpty) {
      contextParts.add('近期对话回顾：\n${midTermSummaries.map((s) => "- $s").join("\n")}');
    }
    if (longTermMemories.isNotEmpty) {
      contextParts.add('相关记忆：\n${longTermMemories.map((m) => "- ${m.content}").join("\n")}');
    }
    if (companionHint.isNotEmpty) {
      contextParts.add(companionHint);
    }
    if (contextParts.isNotEmpty) {
      systemParts.add('【补充上下文】\n${contextParts.join("\n\n")}');
    }

    // 构建消息列表
    final messages = <Map<String, String>>[
      {'role': 'system', 'content': systemParts.join('\n\n')},
      ...history.map((m) => {'role': m.role, 'content': m.content}),
      {'role': 'user', 'content': currentInput},
    ];

    return messages;
  }
}
```

---

## 6. 页面设计

### 6.1 首次启动引导 (OnboardingPage)

```
┌─────────────────────────────────────────┐
│         欢迎使用 LFBot 💕               │
│                                         │
│  请配置以下 API 密钥以开始使用：         │
│                                         │
│  ── 必填 ──                              │
│  🤖 LLM API Key    [________________]   │
│     服务商: [yunwu.ai ▾]                │
│     模型:   [gemini-3.1-flash-lite]     │
│                                         │
│  ── 可选（后续可配置）──                  │
│  🔊 TTS API Key     [跳过]  [配置]      │
│  🎤 ASR API Key     [跳过]  [配置]      │
│  🖼️ 图像 API Key   [跳过]  [配置]      │
│                                         │
│         [开始使用 →]                     │
│                                         │
└─────────────────────────────────────────┘
```

### 6.2 主页布局

```
┌─────────────────────────────────────────┐
│            LFBot 💕                      │
├─────────────────────────────────────────┤
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ 💬 与小馨聊天                    │    │
│  │    早上好呀~ ☀️                  │    │
│  │    08:30                   ▶    │    │
│  └─────────────────────────────────┘    │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ 💖 当前情绪                      │    │
│  │    开心 ████████░░ 0.72         │    │
│  │    爱意 ██████████ 0.89         │    │
│  └─────────────────────────────────┘    │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │ 📋 今日日程                      │    │
│  │    09:00 上课                    │    │
│  │    12:00 午餐                    │    │
│  └─────────────────────────────────┘    │
│                                         │
├────────┬────────┬────────┬──────────────┤
│ 💬聊天 │ 📋功能 │ 🔧工具 │   👤我的     │
└────────┴────────┴────────┴──────────────┘
```

### 6.3 聊天页面

与之前的线框图相同，但核心区别：
- **没有 loading 请求后端**，所有处理在本地引擎完成
- **流式回复**直接从云端 LLM SSE 流获取
- **图片/音频**在本地引擎处理后直接内联展示

### 6.4 设置页面结构

```
设置列表:
├── 🤖 LLM 配置
│   ├── 服务商（下拉：yunwu/openai/siliconflow/deepseek/qwen）
│   ├── 模型名称
│   ├── API Base URL
│   ├── API Key（密星显示）
│   ├── Temperature（滑块 0.0-2.0）
│   ├── Max Tokens（数字输入）
│   └── [测试连接]
│
├── 🔊 TTS 语音合成
│   ├── 启用/禁用
│   ├── 服务商（qihang/qwen）
│   ├── API Key
│   ├── 音色（下拉选择）
│   └── [测试播放]
│
├── 🎤 ASR 语音识别
│   ├── 启用/禁用
│   ├── 服务商（siliconflow/qwen）
│   ├── API Key
│   └── [测试录音]
│
├── 🖼️ 图像生成
│   ├── 启用/禁用
│   ├── 服务商（modelscope/yunwu/gpt_image/image_api）
│   ├── API Key
│   ├── 模型
│   ├── 分辨率/比例
│   └── [测试生成]
│
├── 🧠 记忆系统
│   ├── 短期记忆轮数（滑块 10-50）
│   ├── 中期摘要启用/间隔
│   ├── 长期记忆启用
│   ├── Embedding API 配置
│   └── 记忆管理入口
│
├── 💖 情绪系统
│   ├── 启用/禁用
│   ├── Tick 间隔（秒）
│   ├── 衰减率（滑块）
│   └── 情绪面板入口
│
├── 📝 人格设定 → [编辑页]
├── 🎭 情景模式 → [切换/编辑页]
├── 😊 表情包 → [管理页]
├── ✨ 提示词增强 → [配置页]
├── ⏰ 提醒 → [管理页]
├── 📅 日程 → [查看/生成]
└── ℹ️ 关于
```

---

## 7. 从 Python 移植的清单

以下是需要从原 Python 后端翻译为 Dart 的核心文件：

| 原 Python 文件 | Dart 目标文件 | 移植难度 | 说明 |
|---------------|-------------|---------|------|
| `core/bot.py` (2550行) | `core/engine/chat_engine.dart` | ⭐⭐⭐ | 核心聊天逻辑，最复杂 |
| `core/context_builder.py` | `core/engine/context_builder.dart` | ⭐⭐ | 上下文组装 |
| `prompt_assembly/assembler.py` | `core/engine/prompt_assembler.dart` | ⭐⭐ | 分层 prompt |
| `providers/openai_provider.py` | `core/api/llm_api.dart` | ⭐ | 标准 OpenAI 协议 |
| `tts/manager.py` + `providers/` | `core/api/tts_api.dart` | ⭐ | 纯 HTTP 调用 |
| `asr/providers/siliconflow_asr.py` | `core/api/asr_api.dart` | ⭐ | 纯 HTTP 调用 |
| `image_gen/manager.py` + `providers/` | `core/api/image_gen_api.dart` | ⭐ | 纯 HTTP 调用 |
| `vision/manager.py` | `core/api/vision_api.dart` | ⭐ | 纯 HTTP 调用 |
| `memory/manager.py` (615行) | `core/memory/memory_manager.dart` | ⭐⭐ | 替换 ChromaDB |
| `memory/summarizer.py` | `core/memory/summarizer.dart` | ⭐ | LLM 调用 |
| `memory/vector_store.py` | `core/memory/long_term.dart` | ⭐⭐ | 本地余弦替代 ChromaDB |
| `core/cerebellum/engine.py` (701行) | `core/emotion/cerebellum_engine.dart` | ⭐⭐ | 纯数学计算 |
| `core/cerebellum/models.py` | `core/emotion/` models | ⭐ | 数据结构定义 |
| `core/proactive/scheduler.py` | `core/proactive/proactive_scheduler.dart` | ⭐⭐ | 定时器 + 通知 |
| `core/proactive/behavior.py` | `core/proactive/behavior.dart` | ⭐ | 行为规则 |
| `emote/manager.py` | `core/emote/emote_manager.dart` | ⭐ | assets 文件管理 |
| `prompt_enhancer/enhancer.py` | `core/prompt_enhancer/enhancer.dart` | ⭐ | 词库随机抽取 |
| `core/gen_img_parser.py` | `core/engine/gen_img_parser.dart` | ⭐ | 正则匹配 |
| `core/gen_video_parser.py` | `core/engine/gen_video_parser.py` | ⭐ | 正则匹配 |
| `core/tts_tag_parser.py` | `core/engine/tts_tag_parser.dart` | ⭐ | 正则匹配 |
| `utils/text_splitter.py` | `utils/text_utils.dart` | ⭐ | 文本分段 |
| `mcp/daily_habits.py` | 简化为本地逻辑 | ⭐ | 简单规则 |
| `mcp/schedule_generator.py` | LLM 调用 | ⭐ | 同聊天 |

**总计约 20 个模块，~5000 行 Python → ~4000 行 Dart**

---

## 8. 移植策略与注意事项

### 8.1 逐模块移植顺序

```
Phase 1: 基础框架 + 聊天
  ├── 项目初始化、DB 建表
  ├── LLM API 调用 (OpenAI 兼容)
  ├── 短期记忆（SQLite 存取历史）
  ├── 提示词组装（简化版）
  ├── 流式聊天页面
  └── → 此时已可对话！

Phase 2: 记忆增强
  ├── 对话摘要（中期记忆）
  ├── Embedding API + 余弦检索（长期记忆）
  ├── 记忆管理页面
  └── → 有了跨会话记忆

Phase 3: 情绪引擎
  ├── CerebellumEngine 移植
  ├── 情绪状态持久化
  ├── 情绪面板页面
  ├── 主动聊天（空闲问候）
  └── → 伴侣开始有"情绪"

Phase 4: 多模态
  ├── TTS 配置 + 合成 + 播放
  ├── ASR 录音 + 识别
  ├── 图像生成（触发词检测 + 调用）
  ├── 视觉识别（发图片 → 理解）
  ├── 表情包系统
  └── → 聊天体验丰富

Phase 5: 高级功能
  ├── 提示词增强（词库）
  ├── 人格设定编辑
  ├── 情景模式
  ├── 提醒系统
  ├── 日程生成
  ├── 伴侣模式（自发分享）
  └── → 功能完整
```

### 8.2 async 差异处理

Python 用 `asyncio`，Dart 用 `Future/Stream`：
- `async def` → `Future<T>`
- `async for` → `await for`
- `asyncio.gather` → `Future.wait`
- `AsyncGenerator` → `Stream`

### 8.3 Embedding 向量存储

原系统用 ChromaDB（Python 库，不可移植到 Dart），替代方案：

1. **调用云端 Embedding API**：阿里云 `text-embedding-v4`（1024 维），每次存取时调用
2. **本地存储**：向量序列化为 `Float64List` 存入 SQLite BLOB 字段
3. **搜索**：全表扫描 + 余弦相似度（1000 条记忆在手机上计算 < 1ms）
4. **成本**：阿里云 Embedding API 极便宜，每次几厘钱

### 8.4 表情包资源

原系统表情包在 `data/emotes/` 目录，按情感分类：
- happy/、伤心/、爱意/、害怕/、惊讶/、担忧/、搞笑/、晚安/、疑惑/

方案：
1. **MVP**：将表情包复制到 `assets/emotes/`，打包进 APK
2. **后续**：支持从服务器下载更新（可选）

### 8.5 配置迁移

原 `config.yaml` 结构复杂（658行），Flutter 端需要简化：
- 使用 `SharedPreferences` 存储 JSON 格式配置
- 首次启动引导只收集必填项（LLM API Key）
- 高级配置在设置页面逐项配置

### 8.6 不需要移植的部分

| 模块 | 原因 |
|------|------|
| FastAPI 路由层 (api/*.py) | App 直接调用业务逻辑，不需要 HTTP 路由 |
| 平台适配器 (adapters/) | 没有 QQ/林语/控制台，App 本身就是界面 |
| 用户认证 (JWT) | 单机 App 无需认证 |
| CORS 中间件 | 不是 Web 服务 |
| WebRTC 语音通话 | 复杂度过高，MVP 不做 |
| Agent 委派 (Hermes) | 需要服务端中转，暂不做 |
| MCP 插件系统 | 服务端概念，App 端简化或去掉 |
| 视频生成 | API 支持保留，但优先级低 |
| 管理员功能 | 单用户 App 不需要 |

---

## 9. 开发环境与命令

```powershell
# 创建项目
cd E:\MyProject
flutter create --org com.lfbot --project-name lfbot_flutter lfbot_flutter
cd E:\MyProject\lfbot_flutter

# 添加依赖（一条命令）
flutter pub add dio sqflite flutter_riverpod go_router shared_preferences flutter_secure_storage audioplayers record cached_network_image flutter_markdown flutter_local_notifications yaml intl

# 启动模拟器
E:\DevTools\AndroidSDK\emulator\emulator.exe -avd Pixel_7_API_34

# 运行
flutter run

# 构建 APK
flutter build apk --release
```

---

## 10. 工作量估算

| 阶段 | 内容 | 预计工时 | 交付 |
|------|------|---------|------|
| P1 | 框架搭建 + LLM + 聊天页 | 3-5天 | **能对话** |
| P2 | 记忆系统（短/中/长期） | 3-4天 | 有记忆 |
| P3 | 情绪引擎 + 主动聊天 | 3-4天 | 有情绪 |
| P4 | TTS/ASR/生图/视觉 | 4-6天 | 多模态 |
| P5 | 设置页面 + 人格 + 配置 | 2-3天 | 可配置 |
| P6 | 提示词增强/表情包/提醒/日程 | 3-4天 | 功能完整 |
| | **总计** | **3-5周** | **完整 App** |

---

## 11. 与上一版设计文档的区别

| 方面 | v1（客户端模式） | v2（独立运行，本文档） |
|------|-----------------|---------------------|
| 架构 | App → FastAPI → 云端API | App → 云端API |
| 业务逻辑 | 在服务器上 | 在 App 本地 (Dart) |
| 数据库 | 服务器 SQLite | App 本地 SQLite |
| 认证 | JWT | 无需 |
| 记忆 | ChromaDB | 云端Embedding + 本地余弦 |
| 主动消息 | 服务端定时器 | App 本地定时器 + 通知 |
| 表情包 | 服务端 URL | assets 打包 |
| 部署 | 需要服务器 | 只需 APK |
