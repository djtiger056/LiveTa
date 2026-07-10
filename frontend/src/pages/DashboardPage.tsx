import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Badge, Spin, Tag, Tooltip } from 'antd'
import { GlassPage, GlassCard } from '@/components/ui'
import { motion } from 'framer-motion'
import {
  ApiOutlined,
  CloudServerOutlined,
  DashboardOutlined,
  HeartOutlined,
  MessageOutlined,
  ThunderboltOutlined,
  ClockCircleOutlined,
  RocketOutlined,
  BellOutlined,
  EyeOutlined,
  SmileOutlined,
  ReloadOutlined,
} from '@ant-design/icons'

/* ═══════════════════════════════════════════════════════════
   LiveTa 中控台 Dashboard
   设计灵感：aistupidlevel.info — 深色玻璃拟态 + 数据卡片
   ═══════════════════════════════════════════════════════════ */

// ── 类型 ──────────────────────────────────────────────────

interface DashboardStats {
  uptime: { seconds: number; formatted: string }
  messages: { today: number; total: number }
  latency: {
    recent: { latency_ms: number; stage: string }[]
    avg_ms: number
    p95_ms: number
    sample_count: number
  }
  emotion: {
    intensities: Record<string, number>
    baselines: Record<string, number>
    dominant_emotion: string
    dominant_emotion_label?: string
    last_updated_at: string
  } | null
  emotion_history: {
    timestamp: string
    intensities: Record<string, number>
    dominant_emotion: string
  }[]
  adapters: Record<string, boolean>
  llm: { provider: string; model: string; api_base: string }
  server_ts: number
}

interface EmotionMeta {
  key: string
  label: string
  color: string
  icon: string
}

// ── 常量 ──────────────────────────────────────────────────

const EMOTIONS: EmotionMeta[] = [
  { key: 'joy', label: '喜悦', color: '#ff8a3d', icon: '😄' },
  { key: 'anger', label: '愤怒', color: '#e5484d', icon: '😡' },
  { key: 'sadness', label: '悲伤', color: '#4c6fff', icon: '😢' },
  { key: 'pleasure', label: '愉悦', color: '#ffb84d', icon: '😊' },
  { key: 'surprise', label: '惊讶', color: '#00c9a7', icon: '😲' },
  { key: 'fatigue', label: '疲倦', color: '#6b7280', icon: '😴' },
]

const ADAPTER_LABELS: Record<string, { label: string; icon: React.ReactNode }> = {
  console: { label: '控制台', icon: <CloudServerOutlined /> },
  qq: { label: 'QQ', icon: <MessageOutlined /> },
  linyu: { label: '临语', icon: <ApiOutlined /> },
  proactive: { label: '主动消息', icon: <RocketOutlined /> },
  cerebellum: { label: '情绪引擎', icon: <HeartOutlined /> },
  agent_delegate: { label: 'Agent 委派', icon: <ThunderboltOutlined /> },
  reminder: { label: '待办提醒', icon: <BellOutlined /> },
}

// ── 辅助函数 ──────────────────────────────────────────────

function formatLatency(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function latencyColor(ms: number): string {
  if (ms < 1500) return '#10b981'
  if (ms < 3000) return '#f59e0b'
  return '#ef4444'
}

function getLatencyLevel(ms: number): { text: string; color: string } {
  if (ms < 1000) return { text: '极速', color: '#10b981' }
  if (ms < 2000) return { text: '良好', color: '#22d3ee' }
  if (ms < 3000) return { text: '一般', color: '#f59e0b' }
  if (ms < 5000) return { text: '较慢', color: '#f97316' }
  return { text: '超时风险', color: '#ef4444' }
}

// ── 组件 ──────────────────────────────────────────────────

/** 顶部大数字指标卡片 */
const MetricCard: React.FC<{
  icon: React.ReactNode
  label: string
  value: string
  sub?: string
  color: string
  glow?: boolean
}> = ({ icon, label, value, sub, color, glow }) => (
  <div
    className="dash-metric-card"
    style={{
      '--card-accent': color,
      '--card-glow': glow ? color : 'transparent',
    } as React.CSSProperties}
  >
    <div className="dash-metric-icon" style={{ color }}>{icon}</div>
    <div className="dash-metric-info">
      <span className="dash-metric-label">{label}</span>
      <span className="dash-metric-value">{value}</span>
      {sub && <span className="dash-metric-sub">{sub}</span>}
    </div>
  </div>
)

/** 情绪仪表盘条 */
const EmotionBar: React.FC<{ meta: EmotionMeta; value: number; baseline?: number }> = ({
  meta,
  value,
  baseline,
}) => (
  <div className="dash-emotion-row">
    <div className="dash-emotion-label">
      <span className="dash-emotion-icon">{meta.icon}</span>
      <span>{meta.label}</span>
    </div>
    <div className="dash-emotion-track">
      <div
        className="dash-emotion-fill"
        style={{
          width: `${Math.min(100, value * 100)}%`,
          background: `linear-gradient(90deg, ${meta.color}88, ${meta.color})`,
        }}
      />
      {baseline !== undefined && (
        <div
          className="dash-emotion-baseline"
          style={{ left: `${baseline * 100}%` }}
          title={`基线: ${baseline.toFixed(2)}`}
        />
      )}
    </div>
    <span className="dash-emotion-val" style={{ color: meta.color }}>
      {(value * 100).toFixed(0)}
    </span>
  </div>
)

/** 延迟折线图 (纯 SVG) */
const LatencyChart: React.FC<{ data: { latency_ms: number }[] }> = ({ data }) => {
  const W = 680
  const H = 180
  const PAD = { t: 20, r: 20, b: 28, l: 50 }
  const plotW = W - PAD.l - PAD.r
  const plotH = H - PAD.t - PAD.b

  if (!data.length) {
    return (
      <div className="dash-chart-empty">
        <ClockCircleOutlined style={{ fontSize: 32, opacity: 0.3 }} />
        <span>暂无延迟数据</span>
        <span className="dash-chart-empty-hint">发送消息后将在此显示响应延迟</span>
      </div>
    )
  }

  const values = data.map((d) => d.latency_ms)
  const maxVal = Math.max(...values, 500)
  const niceMax = Math.ceil(maxVal / 500) * 500

  const points = values.map((v, i) => {
    const x = PAD.l + (i / Math.max(1, values.length - 1)) * plotW
    const y = PAD.t + (1 - v / niceMax) * plotH
    return { x, y }
  })

  const pathD = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
  const areaD = `${pathD} L ${points[points.length - 1].x} ${PAD.t + plotH} L ${PAD.l} ${PAD.t + plotH} Z`

  // 网格线
  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    y: PAD.t + plotH * (1 - ratio),
    label: Math.round(niceMax * ratio),
  }))

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="dash-chart-svg">
      <defs>
        <linearGradient id="latencyGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="latencyStroke" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#06b6d4" />
          <stop offset="50%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#a78bfa" />
        </linearGradient>
        <filter id="glow">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* 网格 */}
      {gridLines.map((g, i) => (
        <g key={i}>
          <line
            x1={PAD.l}
            y1={g.y}
            x2={PAD.l + plotW}
            y2={g.y}
            stroke="#ffffff08"
            strokeDasharray="4 4"
          />
          <text x={PAD.l - 8} y={g.y + 4} textAnchor="end" className="dash-chart-label">
            {formatLatency(g.label)}
          </text>
        </g>
      ))}

      {/* 面积 */}
      <path d={areaD} fill="url(#latencyGrad)" />

      {/* 线条 */}
      <path d={pathD} fill="none" stroke="url(#latencyStroke)" strokeWidth="2.5" filter="url(#glow)" />

      {/* 数据点 */}
      {points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="3" fill="#22d3ee" opacity={0.8} />
      ))}

      {/* X 轴标签 */}
      <text x={PAD.l} y={H - 4} className="dash-chart-label">
        旧
      </text>
      <text x={PAD.l + plotW} y={H - 4} textAnchor="end" className="dash-chart-label">
        新
      </text>
    </svg>
  )
}

/** 情绪趋势图 (纯 SVG) */
const EmotionTrendChart: React.FC<{
  history: DashboardStats['emotion_history']
}> = ({ history }) => {
  const W = 680
  const H = 200
  const PAD = { t: 16, r: 16, b: 24, l: 40 }
  const plotW = W - PAD.l - PAD.r
  const plotH = H - PAD.t - PAD.b

  if (!history.length) {
    return (
      <div className="dash-chart-empty">
        <HeartOutlined style={{ fontSize: 32, opacity: 0.3 }} />
        <span>暂无情绪趋势数据</span>
      </div>
    )
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="dash-chart-svg">
      <defs>
        {EMOTIONS.map((e) => (
          <linearGradient key={e.key} id={`emo-${e.key}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={e.color} stopOpacity="0.6" />
            <stop offset="100%" stopColor={e.color} />
          </linearGradient>
        ))}
      </defs>

      {/* Y 轴 */}
      {[0, 0.5, 1].map((ratio) => (
        <g key={ratio}>
          <line
            x1={PAD.l}
            y1={PAD.t + plotH * (1 - ratio)}
            x2={PAD.l + plotW}
            y2={PAD.t + plotH * (1 - ratio)}
            stroke="#ffffff06"
            strokeDasharray="3 3"
          />
          <text
            x={PAD.l - 6}
            y={PAD.t + plotH * (1 - ratio) + 4}
            textAnchor="end"
            className="dash-chart-label"
          >
            {Math.round(ratio * 100)}
          </text>
        </g>
      ))}

      {/* 各情绪线条 */}
      {EMOTIONS.map((emo) => {
        const points = history.map((h, i) => {
          const v = h.intensities?.[emo.key] ?? 0
          const x = PAD.l + (i / Math.max(1, history.length - 1)) * plotW
          const y = PAD.t + (1 - Math.min(1, v)) * plotH
          return `${x},${y}`
        })
        return (
          <polyline
            key={emo.key}
            points={points.join(' ')}
            fill="none"
            stroke={`url(#emo-${emo.key})`}
            strokeWidth="1.8"
            opacity="0.8"
          />
        )
      })}
    </svg>
  )
}

/** 适配器状态卡片 */
const AdapterCard: React.FC<{
  name: string
  label: string
  icon: React.ReactNode
  active: boolean
}> = ({ name, label, icon, active }) => (
  <div className={`dash-adapter-card ${active ? 'active' : 'inactive'}`}>
    <div className="dash-adapter-icon">{icon}</div>
    <div className="dash-adapter-info">
      <span className="dash-adapter-name">{label}</span>
      <Badge
        status={active ? 'processing' : 'default'}
        text={<span className="dash-adapter-status">{active ? '运行中' : '已停止'}</span>}
      />
    </div>
  </div>
)

// ── 主页面 ────────────────────────────────────────────────

const DashboardPage: React.FC = () => {
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date())
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const fetchStats = async () => {
    try {
      const token = localStorage.getItem('token')
      const resp = await fetch('/api/dashboard/stats', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      setStats(data)
      setError(null)
      setLastRefresh(new Date())
    } catch (err: any) {
      setError(err.message || '加载失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchStats()
    timerRef.current = setInterval(fetchStats, 8000)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [])

  const dominantEmotion = useMemo(() => {
    if (!stats?.emotion) return null
    const key = stats.emotion.dominant_emotion
    return EMOTIONS.find((e) => e.key === key) || null
  }, [stats?.emotion])

  const latencyLevel = useMemo(() => {
    return getLatencyLevel(stats?.latency.avg_ms ?? 0)
  }, [stats?.latency.avg_ms])

  if (loading) {
    return (
      <div className="dash-loading">
        <Spin size="large" />
        <span>正在连接中控台...</span>
      </div>
    )
  }

  if (error) {
    return (
      <div className="dash-error">
        <span className="dash-error-icon">⚠️</span>
        <span>连接失败: {error}</span>
        <button onClick={fetchStats} className="dash-retry-btn">
          重试
        </button>
      </div>
    )
  }

  if (!stats) return null

  const adapterEntries = Object.entries(stats.adapters)
  const activeCount = adapterEntries.filter(([, v]) => v).length

  return (
    <GlassPage className="dash-root">
      {/* ── Hero 头部 ── */}
      <div className="dash-hero">
        <div className="dash-hero-left">
          <div className="dash-hero-title">
            <DashboardOutlined className="dash-hero-icon" />
            <span>LiveTa 中控台</span>
          </div>
          <div className="dash-hero-sub">
            实时监控服务状态 · 响应性能 · 情绪系统 · 适配器健康
          </div>
        </div>
        <div className="dash-hero-right">
          <Tag color="green" className="dash-hero-tag">
            ● 服务在线
          </Tag>
          <Tooltip title="上次刷新时间">
            <span className="dash-hero-time">
              <ClockCircleOutlined /> {lastRefresh.toLocaleTimeString()}
            </span>
          </Tooltip>
          <button onClick={fetchStats} className="dash-refresh-btn" title="手动刷新">
            <ReloadOutlined />
          </button>
        </div>
      </div>

      {/* ── 指标卡片行 ── */}
      <div className="dash-metrics-row">
        <MetricCard
          icon={<CloudServerOutlined />}
          label="运行时长"
          value={stats.uptime.formatted}
          color="#22d3ee"
        />
        <MetricCard
          icon={<MessageOutlined />}
          label="今日消息"
          value={String(stats.messages.today)}
          sub={`累计 ${stats.messages.total}`}
          color="#a78bfa"
        />
        <MetricCard
          icon={<ClockCircleOutlined />}
          label="平均延迟"
          value={formatLatency(stats.latency.avg_ms)}
          sub={`P95 ${formatLatency(stats.latency.p95_ms)}`}
          color={latencyLevel.color}
          glow={stats.latency.avg_ms > 3000}
        />
        <MetricCard
          icon={<HeartOutlined />}
          label="主导情绪"
          value={dominantEmotion?.label ?? '--'}
          sub={dominantEmotion?.icon}
          color={dominantEmotion?.color ?? '#6b7280'}
        />
        <MetricCard
          icon={<ApiOutlined />}
          label="活跃适配器"
          value={`${activeCount} / ${adapterEntries.length}`}
          color="#10b981"
        />
        <MetricCard
          icon={<EyeOutlined />}
          label="LLM 模型"
          value={stats.llm.model || '--'}
          sub={stats.llm.provider}
          color="#f59e0b"
        />
      </div>

      {/* ── 主体两列 ── */}
      <div className="dash-grid">
        {/* 左列：延迟图 + 情绪趋势 */}
        <div className="dash-col-left">
          {/* 延迟图表 */}
          <div className="dash-panel">
            <div className="dash-panel-head">
              <span>
                <ClockCircleOutlined /> 响应延迟
              </span>
              <div className="dash-panel-badges">
                <Tag color={latencyLevel.color}>{latencyLevel.text}</Tag>
                <Tag>最近 {stats.latency.sample_count} 次</Tag>
              </div>
            </div>
            <LatencyChart data={stats.latency.recent} />
          </div>

          {/* 情绪趋势 */}
          <div className="dash-panel">
            <div className="dash-panel-head">
              <span>
                <HeartOutlined /> 情绪趋势 (6h)
              </span>
              <div className="dash-emotion-legend">
                {EMOTIONS.map((e) => (
                  <span key={e.key} className="dash-legend-item">
                    <span className="dash-legend-dot" style={{ background: e.color }} />
                    {e.label}
                  </span>
                ))}
              </div>
            </div>
            <EmotionTrendChart history={stats.emotion_history} />
          </div>
        </div>

        {/* 右列：情绪仪表 + 适配器 */}
        <div className="dash-col-right">
          {/* 情绪仪表 */}
          <div className="dash-panel">
            <div className="dash-panel-head">
              <span>
                <SmileOutlined /> 实时情绪值
              </span>
              {dominantEmotion && (
                <Tag color={dominantEmotion.color}>
                  {dominantEmotion.icon} {dominantEmotion.label}
                </Tag>
              )}
            </div>
            <div className="dash-emotion-grid">
              {EMOTIONS.map((emo) => (
                <EmotionBar
                  key={emo.key}
                  meta={emo}
                  value={stats.emotion?.intensities?.[emo.key] ?? 0}
                  baseline={stats.emotion?.baselines?.[emo.key]}
                />
              ))}
            </div>
            <div className="dash-emotion-note">
              <span className="dash-baseline-marker" />
              <span>竖线 = 基线值</span>
            </div>
          </div>

          {/* 适配器状态 */}
          <div className="dash-panel">
            <div className="dash-panel-head">
              <span>
                <ApiOutlined /> 系统组件
              </span>
              <Tag>
                {activeCount} 活跃
              </Tag>
            </div>
            <div className="dash-adapter-grid">
              {adapterEntries.map(([key, active]) => {
                const meta = ADAPTER_LABELS[key] || { label: key, icon: <CloudServerOutlined /> }
                return (
                  <AdapterCard
                    key={key}
                    name={key}
                    label={meta.label}
                    icon={meta.icon}
                    active={active}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </GlassPage>
  )
}

export default DashboardPage
