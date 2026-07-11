# LFBot Flutter 全端复刻 — 开发进度

> 项目路径: E:\MyProject\lfbot_flutter
> 设计文档: E:\MyProject\01_oldTa\docs\Flutter全端复刻设计文档.md
> 开始日期: 2026-06-25

---

## 总览

| 阶段 | 内容 | 状态 | 开始 | 完成 | 备注 |
|------|------|------|------|------|------|
| P1 | 框架搭建 + LLM + 聊天 | ✅ 完成 | 06-25 | 06-25 | 20个文件，编译通过 |
| P2 | 记忆系统 | ⬜ 未开始 | | | |
| P3 | 情绪引擎 + 主动聊天 | ⬜ 未开始 | | | |
| P4 | 多模态 (TTS/ASR/生图/视觉) | ⬜ 未开始 | | | |
| P5 | 配置页面 + 人格设定 | ⬜ 未开始 | | | |
| P6 | 高级功能 (增强/表情/提醒/日程) | ⬜ 未开始 | | | |

状态图例: ⬜ 未开始 | 🔵 进行中 | ✅ 完成 | ❌ 阻塞 | ⏸️ 暂缓

---

## P1 — 框架搭建 + LLM + 聊天（目标：能对话）✅

### 1.1 项目初始化 ✅
- [x] `flutter create` 创建项目 (Flutter 3.24.0 / Dart 3.5.0)
- [x] 添加核心依赖: dio/sqflite/riverpod/go_router/flutter_markdown/audioplayers/record/...
- [x] 搭建目录结构 (21个dart文件)
- [x] 配置 Material 3 主题 (暖色系伴侣风格，light+dark)
- [x] 配置 go_router 路由表 (5条路由: splash/onboarding/home/chat/:id/settings)

### 1.2 本地数据库 ✅
- [x] sqflite 初始化 + 版本管理 (AppDatabase 单例)
- [x] 建表: chat_messages (13字段+索引)
- [x] 建表: app_config (KV存储)
- [x] 建表: conversation_summaries
- [x] 建表: memory_items (含 embedding BLOB)
- [x] 建表: reminders
- [x] 建表: emotion_logs
- [x] ChatDao 实现 (insertMessage/getRecent/getAllSessions/deleteSession)
- [x] ConfigDao 实现 (getValue/setValue/getJson/setJson)

### 1.3 配置系统 ✅
- [x] ConfigDao 读写 app_config 表
- [x] 默认配置项 (LLM 8项参数)
- [x] SharedPreferences 集成

### 1.4 LLM API 调用 ✅
- [x] DioClient 封装 (超时/重试/日志拦截器)
- [x] 非流式 chat() — POST /chat/completions
- [x] 流式 chatStream() — SSE 解析 (dart:io HttpClient)
- [x] OpenAI 兼容协议 (yunwu/siliconflow/deepseek/qwen/openai)
- [x] testConnection() 连接测试

### 1.5 提示词组装 ✅
- [x] PromptAssembler.render() — 分层组装
- [x] 4个段落: 【角色身份】【行为规则】【能力与协议】【补充上下文】
- [x] DEFAULT_BEHAVIOR_RULES (10条中文规则)
- [x] 历史消息+当前输入拼接

### 1.6 聊天页面 ✅
- [x] ChatListPage — 会话列表（最新消息预览、时间、滑动删除）
- [x] ChatPage — 聊天详情（反向滚动ListView、自动滚动）
- [x] ChatBubble — 消息气泡（用户右/AI左、Markdown渲染、头像、时间）
- [x] ChatInput — 输入栏（发送按钮、Enter发送、流式时禁用）
- [x] 流式打字效果（逐token更新currentStreamText）
- [x] ChatProvider — Riverpod StateNotifier (loadMessages/sendMessage/streaming)

### 1.7 主页框架 ✅
- [x] HomePage — 底部4Tab导航
- [x] Tab1: 聊天（会话列表+FAB新建）
- [x] Tab2: 功能（占位）
- [x] Tab3: 工具（占位）
- [x] Tab4: 我的（占位）

### 1.8 首次引导 ✅
- [x] SplashPage — 检查API Key是否已配置→跳转
- [x] OnboardingPage — 服务商选择/API Key/模型/测试连接/保存

### 1.9 编译验证 ✅
- [x] flutter analyze 通过 (0 error，info级别为print命名风格提示)
- [x] 修复默认测试文件

---

## P2 — 记忆系统（目标：有记忆）

### 2.1 短期记忆
- [ ] ShortTermMemory — 从 DB 读取最近 N 轮历史
- [ ] 对话历史截断逻辑（超过上限时保留最近部分）
- [ ] 重启后从 DB 恢复历史（不丢上下文）

### 2.2 中期记忆（对话摘要）
- [ ] Summarizer — 调用 LLM 生成对话摘要
- [ ] 摘要触发逻辑（每 N 轮对话触发一次）
- [ ] SummaryDao — 摘要 CRUD
- [ ] 上下文注入：最近 2-5 条摘要加入 prompt

### 2.3 长期记忆（Embedding 检索）
- [ ] EmbeddingApi — 调用云端 Embedding API (text-embedding-v4)
- [ ] 存储时：获取向量 → 序列化为 BLOB → 存入 SQLite
- [ ] MemoryManager.search() — 余弦相似度计算
- [ ] 自动提取：对话中重要信息自动存为长期记忆
- [ ] 上下文注入：相关记忆加入 prompt（top-K=5, threshold=0.75）

### 2.4 待处理缓冲区
- [ ] PendingBuffer — 收集待写入记忆的消息
- [ ] 摘要完成后清空缓冲区
- [ ] 跨摘要的重叠消息保留

### 2.5 记忆管理页面
- [ ] MemoryManagePage — 记忆列表展示
- [ ] 统计卡片（短期/中期/长期/待处理数量）
- [ ] 长期记忆搜索
- [ ] 单条记忆删除
- [ ] 记忆配置（摘要间隔、保留轮数等）

---

## P3 — 情绪引擎 + 主动聊天（目标：有情绪）

### 3.1 情绪引擎移植
- [ ] CerebellumEngine — 核心 tick 逻辑
- [ ] EmotionState — 情绪状态模型
- [ ] ExternalStimulus — 外部刺激处理
- [ ] MotivationSignal — 动机信号触发
- [ ] 昼夜节律 + 自主漂移
- [ ] 状态持久化（JSON → app_config 表）

### 3.2 情绪与聊天联动
- [ ] 用户消息 → 情感倾向 → 注入刺激
- [ ] 情绪状态 → 注入 prompt 上下文
- [ ] 对话风格随情绪微调

### 3.3 主动聊天调度
- [ ] ProactiveScheduler — 定时检查
- [ ] 空闲检测 / 对话跟进 / 情绪驱动
- [ ] 本地通知推送

### 3.4 情绪面板页面
- [ ] CerebellumPage — 情绪状态展示
- [ ] 雷达图 / 条形图 / 历史趋势

---

## P4 — 多模态交互（目标：能说能看）

### 4.1 TTS 语音合成
- [ ] TTSApi — 启航 AI / Qwen TTS
- [ ] AudioPlayerWidget — 播放音频
- [ ] 聊天中自动合成 + 播放按钮

### 4.2 ASR 语音识别
- [ ] ASRApi — SiliconFlow / Qwen ASR
- [ ] VoiceRecordButton — 长按录音
- [ ] 录音 → 识别 → 发送

### 4.3 图像生成
- [ ] ImageGenApi — 多提供商
- [ ] GenImgParser — 触发词检测
- [ ] 生成结果内联展示

### 4.4 视觉识别
- [ ] VisionApi — 图片理解
- [ ] 拍照/选图 → 识别 → 融入对话

### 4.5 配置页
- [ ] TTSConfigPage / ASRConfigPage / ImageGenConfigPage / VisionConfigPage

---

## P5 — 配置 + 人格设定（目标：可自定义）

- [ ] SettingsPage — 分组设置列表
- [ ] LLM 配置页 (完整参数调整)
- [ ] PersonalityPage — 编辑 system_prompt / rules
- [ ] RoleplayPage — 情景模式
- [ ] MemoryConfigPage / EmotionConfigPage
- [ ] 用户信息页 / 关于页

---

## P6 — 高级功能（目标：功能完整）

- [ ] 提示词增强 (词库)
- [ ] 表情包系统
- [ ] 提醒系统
- [ ] 日程生成
- [ ] 伴侣模式增强
- [ ] 文本分段 / 消息防抖

---

## 已创建文件清单

```
lib/
├── main.dart                      # 入口 (ProviderScope + DB初始化)
├── app.dart                       # GoRouter 5条路由
├── config/
│   ├── env.dart                   # 环境常量
│   └── theme.dart                 # Material 3 主题
├── core/
│   ├── api/
│   │   ├── dio_client.dart        # Dio 封装 (重试/日志/超时)
│   │   └── llm_api.dart           # LLM 调用 (流式SSE + 非流式)
│   └── engine/
│       └── prompt_assembler.dart  # 提示词组装器
├── data/
│   ├── database.dart              # sqflite 初始化 (6表)
│   └── dao/
│       ├── chat_dao.dart          # 对话 CRUD
│       └── config_dao.dart        # 配置 KV
├── models/
│   ├── chat_message.dart          # ChatMessage
│   └── llm_config.dart            # LLMConfig
├── providers/
│   └── chat_provider.dart         # Riverpod 状态管理
└── pages/
    ├── splash_page.dart           # 启动页
    ├── onboarding_page.dart       # 首次引导
    ├── home_page.dart             # 主页 (4 Tab)
    └── chat/
        ├── chat_list_page.dart    # 会话列表
        ├── chat_page.dart         # 聊天详情
        ├── chat_bubble.dart       # 消息气泡
        └── chat_input.dart        # 输入栏
```

---

## 开发笔记

```
[2026-06-25] P1 完成
- Flutter 3.24.0 / Dart 3.5.0
- 21个dart文件，flutter analyze 0 error
- 3个子任务并行创建，总计耗时约10分钟
- LLM 流式调用使用 dart:io HttpClient 而非 Dio（Dio 对 SSE 支持不够好）
- 提示词组装器简化版（无情绪/长期记忆注入，P2+P3 会补充）
```

---

## 版本规划

| 版本 | 内容 | 目标日期 |
|------|------|---------|
| v0.1 | P1 完成：能聊天 | ✅ 2026-06-25 |
| v0.2 | P2 完成：有记忆 | |
| v0.3 | P3 完成：有情绪 | |
| v0.4 | P4 完成：多模态 | |
| v0.5 | P5 完成：可配置 | |
| v1.0 | P6 完成：功能完整 | |
