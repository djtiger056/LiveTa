import React, { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Button,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Typography,
  message,
  Result,
} from 'antd'
import {
  ApiOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  ExperimentOutlined,
  MessageOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyOutlined,
  SaveOutlined,
} from '@ant-design/icons'
import { motion } from 'framer-motion'
import api, { configApi } from '@/services/api'
import { deepMerge } from '@/utils/config'
import { useAuth } from '../contexts/AuthContext'
import { GlassCard, GlassPage, SectionMenu } from '@/components/ui'

const { Text } = Typography
const { TextArea } = Input

type LLMTemplate = {
  id: string
  name: string
  config: Record<string, any>
}

const llmProviderOptions = [
  { value: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', modelPlaceholder: 'gpt-4o-mini' },
  { value: 'siliconflow', label: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', modelPlaceholder: 'deepseek-ai/DeepSeek-V3' },
  { value: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', modelPlaceholder: 'deepseek-chat' },
  { value: 'qwen', label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', modelPlaceholder: 'qwen-plus' },
  { value: 'yunwu', label: 'Yunwu', baseUrl: 'https://yunwu.ai/v1', modelPlaceholder: 'gpt-4o-mini' },
  { value: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', modelPlaceholder: 'qwen2.5:7b' },
]

const segmentStrategyOptions = [
  { value: 'sentence', label: '按句子分段（更自然）' },
  { value: 'length', label: '按长度分段（更均匀）' },
]

const cloneLlmConfig = (config: Record<string, any> | undefined | null) =>
  JSON.parse(JSON.stringify(config || {}))

const buildTemplateId = () => `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

const normalizeTemplates = (value: any): LLMTemplate[] => {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((item: any, index: number) => ({
      id: String(item?.id || `template_${index}`),
      name: String(item?.name || '').trim(),
      config: cloneLlmConfig(item?.config),
    }))
    .filter((item: LLMTemplate) => !!item.name)
}

const sectionItems = [
  { key: 'auth', label: '身份验证', icon: <SafetyOutlined /> },
  { key: 'llm', label: 'LLM', icon: <RobotOutlined /> },
  { key: 'adapters', label: '适配器', icon: <ApiOutlined /> },
  { key: 'message-sending', label: '消息策略', icon: <MessageOutlined /> },
  { key: 'daily-schedule', label: '作息生成', icon: <ClockCircleOutlined /> },
]

const scrollToSection = (key: string) => {
  const el = document.getElementById(`settings-${key}`)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

const SectionCard: React.FC<{ id: string; title: string; children: React.ReactNode }> = ({
  id,
  title,
  children,
}) => (
  <div id={id} style={{ scrollMarginTop: 24 }}>
    <GlassCard title={title}>
      {children}
    </GlassCard>
  </div>
)

const renderSegmentConfig = (adapterKey: 'qq' | 'linyu') => (
  <>
    <Divider plain>分段发送</Divider>
    <Form.Item
      name={['adapters', adapterKey, 'segment_config', 'enabled']}
      label="启用分段发送"
      valuePropName="checked"
      help="将长消息拆分为多段发送，避免长回复一次性刷屏。"
    >
      <Switch checkedChildren="启用" unCheckedChildren="禁用" />
    </Form.Item>
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item name={['adapters', adapterKey, 'segment_config', 'max_segment_length']} label="每段最大长度">
          <InputNumber min={10} max={500} step={10} style={{ width: '100%' }} placeholder="100" />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name={['adapters', adapterKey, 'segment_config', 'min_segment_length']} label="每段最小长度">
          <InputNumber min={1} max={100} style={{ width: '100%' }} placeholder="5" />
        </Form.Item>
      </Col>
    </Row>
    <Form.Item label="段间延迟范围（秒）" help="每段消息之间随机等待的最小/最大秒数。">
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <Form.Item name={['adapters', adapterKey, 'segment_config', 'delay_range', 0]} noStyle>
            <InputNumber min={0.1} max={30} step={0.5} style={{ width: '100%' }} placeholder="最小 0.5" />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item name={['adapters', adapterKey, 'segment_config', 'delay_range', 1]} noStyle>
            <InputNumber min={0.1} max={30} step={0.5} style={{ width: '100%' }} placeholder="最大 2.0" />
          </Form.Item>
        </Col>
      </Row>
    </Form.Item>
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item name={['adapters', adapterKey, 'segment_config', 'strategy']} label="分割策略">
          <Select options={segmentStrategyOptions} />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name={['adapters', adapterKey, 'segment_config', 'min_sentences_to_split']} label="最小句子数阈值">
          <InputNumber min={1} max={10} style={{ width: '100%' }} placeholder="2" />
        </Form.Item>
      </Col>
    </Row>
  </>
)

const renderDebounceConfig = (adapterKey: 'qq' | 'linyu') => (
  <>
    <Divider plain>消息防抖（合并）</Divider>
    <Form.Item
      name={['adapters', adapterKey, 'debounce', 'enabled']}
      label="启用消息防抖"
      valuePropName="checked"
      help="用户短时间连续发送多条消息时，先合并再回复，避免 AI 多次打断。"
    >
      <Switch checkedChildren="启用" unCheckedChildren="禁用" />
    </Form.Item>
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item
          name={['adapters', adapterKey, 'debounce', 'delay']}
          label="等待时间（秒）"
          help="最后一条消息后等待多久再回复。"
        >
          <InputNumber min={1} max={30} step={0.5} style={{ width: '100%' }} placeholder="3.0" />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item
          name={['adapters', adapterKey, 'debounce', 'max_wait']}
          label="最大等待时间（秒）"
          help="防止用户一直输入导致机器人永远不回复。"
        >
          <InputNumber min={5} max={60} step={1} style={{ width: '100%' }} placeholder="15.0" />
        </Form.Item>
      </Col>
    </Row>
  </>
)

const UserSettingsPage: React.FC = () => {
  const [form] = Form.useForm()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [llmTesting, setLlmTesting] = useState(false)
  const [llmTemplates, setLlmTemplates] = useState<LLMTemplate[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>()
  const [templateName, setTemplateName] = useState('')
  const [rawConfig, setRawConfig] = useState<Record<string, any> | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState('auth')
  const [showInfoTip, setShowInfoTip] = useState(true)
  const { refreshUser } = useAuth()
  const currentProvider = Form.useWatch(['llm', 'provider'], form)
  const authEnabled = Form.useWatch(['auth', 'ui_auth', 'enabled'], form)
  Form.useWatch([], form)
  const isDirty = form.isFieldsTouched()

  const providerMeta = useMemo(
    () => llmProviderOptions.find((item) => item.value === currentProvider),
    [currentProvider]
  )

  const load = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [cfg, auth] = await Promise.all([
        configApi.getConfig(),
        api.get('/auth/settings'),
      ])
      setRawConfig(cfg as Record<string, any>)
      form.setFieldsValue({
        ...cfg,
        auth: { ui_auth: auth.data },
      })
      setLlmTemplates(normalizeTemplates((cfg as any)?.llm_templates))
      setSelectedTemplateId(undefined)
      setTemplateName('')
    } catch (error: any) {
      const detail = error.response?.data?.detail || '加载配置失败'
      setLoadError(detail)
      message.error(detail)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const save = async () => {
    setSaving(true)
    try {
      const values = await form.validateFields()
      const auth = values.auth?.ui_auth || {}
      const merged = deepMerge(rawConfig ?? {}, values)
      merged.llm_templates = llmTemplates
      await configApi.updateConfig(merged as any)
      await api.put('/auth/settings', auth)
      message.success('系统配置已保存')
      form.resetFields()
      setShowInfoTip(false)
      await refreshUser()
      await load()
    } catch (error: any) {
      if (error?.errorFields) {
        message.error('请检查表单填写是否正确')
      } else {
        message.error(error.response?.data?.detail || '保存失败')
      }
    } finally {
      setSaving(false)
    }
  }

  const handleProviderChange = (provider: string) => {
    const nextProvider = llmProviderOptions.find((item) => item.value === provider)
    if (!nextProvider?.baseUrl) {
      return
    }
    form.setFieldValue(['llm', 'api_base'], nextProvider.baseUrl)
  }

  const handleTestLLM = async () => {
    const llm = cloneLlmConfig(form.getFieldValue('llm'))
    if (!String(llm.provider || '').trim()) {
      message.error('请先选择 LLM 提供商')
      return
    }
    if (!String(llm.api_base || '').trim()) {
      message.error('请先填写 API 地址')
      return
    }
    if (!String(llm.api_key || '').trim()) {
      message.error('请先填写 API Key')
      return
    }
    if (!String(llm.model || '').trim()) {
      message.error('请先填写模型名称')
      return
    }

    try {
      setLlmTesting(true)
      const ok = await configApi.testLLMConnection()
      if (ok) {
        message.success('当前 LLM 配置测试成功')
      } else {
        message.error('当前 LLM 配置测试失败')
      }
    } finally {
      setLlmTesting(false)
    }
  }

  const handleSaveTemplate = () => {
    const trimmedName = templateName.trim()
    if (!trimmedName) {
      message.error('请先输入模板名称')
      return
    }

    const llm = cloneLlmConfig(form.getFieldValue('llm'))
    if (!String(llm.provider || '').trim() || !String(llm.model || '').trim()) {
      message.error('请先填写完整的提供商和模型，再保存模板')
      return
    }

    let nextSelectedId = selectedTemplateId
    let updated = false
    const nextTemplates = llmTemplates.map((item) => {
      if (item.name === trimmedName) {
        updated = true
        nextSelectedId = item.id
        return {
          ...item,
          config: llm,
        }
      }
      return item
    })

    if (!updated) {
      const newTemplate: LLMTemplate = {
        id: buildTemplateId(),
        name: trimmedName,
        config: llm,
      }
      nextTemplates.unshift(newTemplate)
      nextSelectedId = newTemplate.id
    }

    setLlmTemplates(nextTemplates)
    setSelectedTemplateId(nextSelectedId)
    message.success(updated ? 'LLM 模板已更新' : 'LLM 模板已保存')
  }

  const handleLoadTemplate = () => {
    const template = llmTemplates.find((item) => item.id === selectedTemplateId)
    if (!template) {
      message.error('请先选择一个模板')
      return
    }
    form.setFieldValue('llm', cloneLlmConfig(template.config))
    setTemplateName(template.name)
    message.success(`已载入模板：${template.name}`)
  }

  const handleDeleteTemplate = () => {
    const template = llmTemplates.find((item) => item.id === selectedTemplateId)
    if (!template) {
      message.error('请先选择一个模板')
      return
    }
    setLlmTemplates(llmTemplates.filter((item) => item.id !== template.id))
    setSelectedTemplateId(undefined)
    if (templateName.trim() === template.name) {
      setTemplateName('')
    }
    message.success(`已删除模板：${template.name}`)
  }

  return (
    <GlassPage>
      <Spin spinning={loading}>
        <GlassCard
          title={
            <motion.span
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.4 }}
            >
              系统配置
            </motion.span>
          }
          extra={
            <Space>
              <Button icon={<ReloadOutlined />} onClick={load}>刷新</Button>
              <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>保存配置</Button>
            </Space>
          }
        >
          {isDirty && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
            >
              <Alert
                message="您有未保存的更改"
                description="保存后修改才会生效。"
                type="warning"
                showIcon
                style={{ marginBottom: 20 }}
              />
            </motion.div>
          )}
          {showInfoTip && (
            <Alert
              message="当前页面使用 data/personal/config.yaml 作为唯一配置来源。修改适配器连接参数后，部分后台连接可能需要重启服务。"
              description="LLM 模板会跟随当前配置一起保存，方便快速切换不同提供商、模型和密钥组合。"
              type="info"
              showIcon
              style={{ marginBottom: 20 }}
            />
          )}

          {loadError ? (
            <Result
              status="error"
              title="配置加载失败"
              subTitle={loadError}
              extra={
                <Button type="primary" icon={<ReloadOutlined />} onClick={load}>
                  重试
                </Button>
              }
            />
          ) : (
            <Row gutter={[24, 24]}>
              <Col xs={24} lg={5}>
                <SectionMenu
                  activeKey={activeSection}
                  items={sectionItems}
                  onSelect={(key) => {
                    setActiveSection(key)
                    scrollToSection(key)
                  }}
                />
              </Col>
              <Col xs={24} lg={19}>
                <Form form={form} layout="vertical">
                  <SectionCard id="settings-auth" title="身份验证">
                    <Form.Item name={['auth', 'ui_auth', 'enabled']} label="启用控制台身份验证" valuePropName="checked">
                      <Switch checkedChildren="启用" unCheckedChildren="关闭" />
                    </Form.Item>
                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name={['auth', 'ui_auth', 'username']}
                          label="管理账号"
                          rules={[{ required: authEnabled, message: '请输入管理账号' }]}
                        >
                          <Input autoComplete="username" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item
                          name={['auth', 'ui_auth', 'password']}
                          label="管理密码"
                          rules={[{ required: authEnabled, message: '请输入管理密码' }]}
                        >
                          <Input.Password autoComplete="current-password" />
                        </Form.Item>
                      </Col>
                    </Row>
                  </SectionCard>

                  <SectionCard id="settings-llm" title="LLM 配置">
                    <GlassCard size="small" title="LLM 模板" style={{ marginBottom: 16 }} hover={false}>
                      <Row gutter={12} align="bottom">
                        <Col xs={24} md={12}>
                          <Form.Item label="已保存模板" style={{ marginBottom: 12 }}>
                            <Select
                              allowClear
                              placeholder={llmTemplates.length ? '选择一个模板' : '暂无模板'}
                              value={selectedTemplateId}
                              onChange={(value) => {
                                setSelectedTemplateId(value)
                                const template = llmTemplates.find((item) => item.id === value)
                                if (template) {
                                  setTemplateName(template.name)
                                }
                              }}
                              options={llmTemplates.map((item) => ({
                                value: item.id,
                                label: item.name,
                              }))}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Space wrap style={{ marginBottom: 12 }}>
                            <Button onClick={handleLoadTemplate}>读取模板</Button>
                            <Button danger icon={<DeleteOutlined />} onClick={handleDeleteTemplate}>删除模板</Button>
                          </Space>
                        </Col>
                      </Row>

                      <Row gutter={12} align="bottom">
                        <Col xs={24} md={16}>
                          <Form.Item label="模板名称" style={{ marginBottom: 0 }}>
                            <Input
                              placeholder="例如：DeepSeek 日常对话 / OpenAI 高质量模式"
                              value={templateName}
                              onChange={(event) => setTemplateName(event.target.value)}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={8}>
                          <Button type="primary" icon={<SaveOutlined />} onClick={handleSaveTemplate} block>
                            保存当前配置为模板
                          </Button>
                        </Col>
                      </Row>

                      <div style={{ marginTop: 12 }}>
                        <Text type="secondary">
                          已保存 {llmTemplates.length} 个模板。保存配置后，这些模板会一并写入配置文件。
                        </Text>
                      </div>
                    </GlassCard>

                    <Row gutter={16}>
                      <Col xs={24} md={18}>
                        <Form.Item name={['llm', 'provider']} label="提供商">
                          <Select options={llmProviderOptions.map(({ value, label }) => ({ value, label }))} onChange={handleProviderChange} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={6}>
                        <Form.Item label="连通性检测">
                          <Button
                            icon={<ExperimentOutlined />}
                            onClick={handleTestLLM}
                            loading={llmTesting}
                            block
                          >
                            测试当前配置
                          </Button>
                        </Form.Item>
                      </Col>
                    </Row>

                    <Form.Item
                      name={['llm', 'api_base']}
                      label="API 地址"
                      help={
                        currentProvider === 'yunwu'
                          ? '如遇兼容问题，可尝试 https://yunwu.ai 或 https://yunwu.ai/v1。'
                          : currentProvider === 'ollama'
                            ? '本地 Ollama 常见兼容地址为 http://127.0.0.1:11434/v1。'
                            : undefined
                      }
                    >
                      <Input placeholder={providerMeta?.baseUrl || 'https://api.openai.com/v1'} />
                    </Form.Item>

                    <Form.Item name={['llm', 'api_key']} label="API Key">
                      <Input.Password />
                    </Form.Item>

                    <Form.Item name={['llm', 'model']} label="模型">
                      <Input placeholder={providerMeta?.modelPlaceholder || '请输入模型名称'} />
                    </Form.Item>

                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item name={['llm', 'temperature']} label="Temperature">
                          <InputNumber min={0} max={2} step={0.1} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item name={['llm', 'max_tokens']} label="Max Tokens">
                          <InputNumber min={1} max={128000} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </SectionCard>

                  <SectionCard id="settings-adapters" title="适配器">
                    <Form.Item name={['adapters', 'console', 'enabled']} label="启用控制台适配器" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <GlassCard size="small" title="QQ" style={{ marginBottom: 16 }} hover={false}>
                      <Form.Item name={['adapters', 'qq', 'enabled']} label="启用 QQ" valuePropName="checked"><Switch /></Form.Item>
                      <Row gutter={16}>
                        <Col xs={24} md={16}><Form.Item name={['adapters', 'qq', 'ws_host']} label="WebSocket 地址"><Input /></Form.Item></Col>
                        <Col xs={24} md={8}><Form.Item name={['adapters', 'qq', 'ws_port']} label="端口"><InputNumber min={1} max={65535} style={{ width: '100%' }} /></Form.Item></Col>
                      </Row>
                      <Form.Item name={['adapters', 'qq', 'access_token']} label="访问令牌"><Input.Password /></Form.Item>
                      <Form.Item name={['adapters', 'qq', 'need_at']} label="群聊需要 @ 机器人" valuePropName="checked"><Switch /></Form.Item>
                    </GlassCard>
                    <GlassCard size="small" title="Linyu" hover={false}>
                      <Form.Item name={['adapters', 'linyu', 'enabled']} label="启用 Linyu 适配器" valuePropName="checked"><Switch /></Form.Item>
                      <Row gutter={16}>
                        <Col xs={24} md={12}><Form.Item name={['adapters', 'linyu', 'http_host']} label="HTTP 地址"><Input /></Form.Item></Col>
                        <Col xs={24} md={12}><Form.Item name={['adapters', 'linyu', 'http_port']} label="HTTP 端口"><InputNumber min={1} max={65535} style={{ width: '100%' }} /></Form.Item></Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}><Form.Item name={['adapters', 'linyu', 'ws_host']} label="WebSocket 地址"><Input /></Form.Item></Col>
                        <Col xs={24} md={12}><Form.Item name={['adapters', 'linyu', 'ws_port']} label="WebSocket 端口"><InputNumber min={1} max={65535} style={{ width: '100%' }} /></Form.Item></Col>
                      </Row>
                    </GlassCard>
                  </SectionCard>

                  <SectionCard id="settings-message-sending" title="消息策略">
                    <Alert
                      message="这里集中配置消息拆分和连续消息合并，不影响适配器连接参数。"
                      type="info"
                      showIcon
                      style={{ marginBottom: 20 }}
                    />
                    <GlassCard size="small" title="QQ 分段与防抖" style={{ marginBottom: 16 }} hover={false}>
                      {renderSegmentConfig('qq')}
                      {renderDebounceConfig('qq')}
                    </GlassCard>
                    <GlassCard size="small" title="Linyu 分段与防抖" hover={false}>
                      {renderSegmentConfig('linyu')}
                      {renderDebounceConfig('linyu')}
                    </GlassCard>
                  </SectionCard>

                  <SectionCard id="settings-daily-schedule" title="作息生成">
                    <Form.Item name={['daily_schedule_generation', 'enabled']} label="启用自动作息生成" valuePropName="checked">
                      <Switch checkedChildren="启用" unCheckedChildren="关闭" />
                    </Form.Item>
                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item name={['daily_schedule_generation', 'generate_window_start']} label="生成窗口开始">
                          <Input placeholder="00:00" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item name={['daily_schedule_generation', 'generate_window_end']} label="生成窗口结束">
                          <Input placeholder="06:00" />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Form.Item name={['daily_schedule_generation', 'timezone']} label="时区">
                      <Input placeholder="Asia/Shanghai" />
                    </Form.Item>
                    <Form.Item name={['daily_schedule_generation', 'persona_name']} label="角色名称">
                      <Input />
                    </Form.Item>
                    <Form.Item name={['daily_schedule_generation', 'persona_desc']} label="角色描述">
                      <TextArea rows={3} />
                    </Form.Item>
                    <Form.Item name={['daily_schedule_generation', 'prompt_template']} label="生成提示词模板">
                      <TextArea rows={8} />
                    </Form.Item>
                  </SectionCard>
                </Form>
              </Col>
            </Row>
          )}
        </GlassCard>
      </Spin>
    </GlassPage>
  )
}

export default UserSettingsPage
