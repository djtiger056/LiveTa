import React, { useEffect, useRef, useState } from 'react'
import { Alert, Button, Empty, Form, Input, InputNumber, Popconfirm, Select, Space, Spin, Switch, Table, Tabs, Tag, Typography, message } from 'antd'
import { ReloadOutlined, SaveOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import { accountsApi, CompanionActionCatalogItem, CompanionActionLog, LinyuAIAccount, promptApi } from '@/services/api'
import './personality-page.css'

const { TextArea } = Input
const { Text } = Typography

type PromptFormValues = {
  content: string
  rules: string
  summary?: string
}

type ActionFormValues = {
  enabled: boolean
  allow_actions: string[]
  max_actions_per_plan: number
  max_actions_per_hour: number
  max_actions_per_day: number
  max_proactive_messages_per_friend_per_hour: number
}

type LoadState = { companionId: string; status: 'loading' | 'ready' | 'error' }

const companionIdOf = (account: LinyuAIAccount): string => account.companion_id || `companion:${account.id}`
const getPlatformAccounts = (account?: LinyuAIAccount) => Array.isArray(account?.platform_accounts) ? account.platform_accounts : []
const getBoundAccounts = (account?: LinyuAIAccount) => Array.isArray(account?.bound_accounts) ? account.bound_accounts : []

const companionLabel = (account?: LinyuAIAccount): string => {
  if (!account) return ''
  return account.companion_name || account.account_name || `伴侣 ${account.id}`
}

const platformLabel = (account?: LinyuAIAccount): string => {
  if (!account) return '-'
  const platforms = getPlatformAccounts(account)
  if (!platforms.length) {
    return account.account_name || account.account || '-'
  }
  return platforms
    .map((item) => `${String(item.platform).toUpperCase()}:${item.account_name}`)
    .join(' / ')
}

const PersonalityPage: React.FC = () => {
  const [form] = Form.useForm<PromptFormValues>()
  const [actionsForm] = Form.useForm<ActionFormValues>()
  const [companions, setCompanions] = useState<LinyuAIAccount[]>([])
  const [selectedAIId, setSelectedAIId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [activeTab, setActiveTab] = useState('prompts')
  const [reloadCount, setReloadCount] = useState(0)
  const [saving, setSaving] = useState(false)
  const [actionSaving, setActionSaving] = useState(false)
  const [promptLoad, setPromptLoad] = useState<LoadState>()
  const [actionLoad, setActionLoad] = useState<LoadState>()
  const promptRequest = useRef(0)
  const actionRequest = useRef(0)
  const [promptMeta, setPromptMeta] = useState<{ is_custom: boolean; updated_at?: string } | null>(null)
  const [rulesMeta, setRulesMeta] = useState<{ is_custom: boolean } | null>(null)
  const [actionCatalog, setActionCatalog] = useState<CompanionActionCatalogItem[]>([])
  const [actionLogs, setActionLogs] = useState<CompanionActionLog[]>([])

  const selectedCompanion = companions.find((item) => item.id === selectedAIId)
  const selectedCompanionId = selectedCompanion ? companionIdOf(selectedCompanion) : ''
  const promptStatus = promptLoad?.companionId === selectedCompanionId ? promptLoad.status : 'loading'
  const actionStatus = actionLoad?.companionId === selectedCompanionId ? actionLoad.status : 'loading'
  const savingChanges = saving || actionSaving

  const loadCompanions = async () => {
    setLoading(true)
    setListError('')
    try {
      const data = await accountsApi.listCompanions()
      setCompanions(data)
      setSelectedAIId((prev) => {
        if (data.some((item) => item.id === prev)) return prev
        return data[0]?.id ?? null
      })
      setReloadCount((count) => count + 1)
    } catch (error: any) {
      setListError(error.response?.data?.detail || '加载伴侣账号失败')
    } finally {
      setLoading(false)
    }
  }

  const loadActionCatalog = async () => {
    try {
      const data = await accountsApi.getCompanionActionsCatalog()
      setActionCatalog(data)
    } catch (error: any) {
      message.error(error.response?.data?.detail || '加载动作目录失败')
    }
  }

  const loadPrompt = async (companionId: string) => {
    const request = ++promptRequest.current
    setPromptLoad({ companionId, status: 'loading' })
    try {
      const [data, rules] = await Promise.all([promptApi.getPrompt(companionId), promptApi.getCompanionRules(companionId)])
      if (request !== promptRequest.current) return
      form.setFieldsValue({ content: data.content || '', rules: rules.content || '', summary: '' })
      setPromptMeta({
        is_custom: data.is_custom,
        updated_at: data.updated_at,
      })
      setRulesMeta({ is_custom: rules.is_custom })
      setPromptLoad({ companionId, status: 'ready' })
    } catch {
      if (request === promptRequest.current) setPromptLoad({ companionId, status: 'error' })
    }
  }

  const loadActionConfig = async (companionId: string) => {
    const request = ++actionRequest.current
    setActionLoad({ companionId, status: 'loading' })
    try {
      const [cfg, logs] = await Promise.all([
        accountsApi.getCompanionActionsConfig(companionId),
        accountsApi.listCompanionActionLogs(companionId, 50),
      ])
      if (request !== actionRequest.current) return
      actionsForm.setFieldsValue({
        enabled: cfg.enabled,
        allow_actions: cfg.allow_actions || [],
        max_actions_per_plan: cfg.rate_limits?.max_actions_per_plan ?? 3,
        max_actions_per_hour: cfg.rate_limits?.max_actions_per_hour ?? 10,
        max_actions_per_day: cfg.rate_limits?.max_actions_per_day ?? 50,
        max_proactive_messages_per_friend_per_hour: cfg.rate_limits?.max_proactive_messages_per_friend_per_hour ?? 10,
      })
      setActionLogs(logs)
      setActionLoad({ companionId, status: 'ready' })
    } catch {
      if (request === actionRequest.current) setActionLoad({ companionId, status: 'error' })
    }
  }

  useEffect(() => {
    loadCompanions()
    loadActionCatalog()
  }, [])

  useEffect(() => {
    if (!selectedCompanionId) return
    loadPrompt(selectedCompanionId)
    loadActionConfig(selectedCompanionId)
    return () => {
      promptRequest.current += 1
      actionRequest.current += 1
    }
  }, [selectedCompanionId, reloadCount])

  const savePrompt = async (values: PromptFormValues) => {
    if (!selectedCompanionId || promptStatus !== 'ready' || loading || savingChanges) return
    setSaving(true)
    try {
      await promptApi.updatePrompt(values.content, values.summary || '', selectedCompanionId)
      await promptApi.updateRules(values.rules || '', selectedCompanionId)
      message.success('人设提示词已保存')
      await loadPrompt(selectedCompanionId)
    } catch (error: any) {
      message.error(error.response?.data?.detail || '保存人设提示词失败')
    } finally {
      setSaving(false)
    }
  }

  const resetPrompt = async () => {
    if (!selectedCompanionId || promptStatus !== 'ready' || loading || savingChanges) return
    setSaving(true)
    try {
      await promptApi.resetPrompt(selectedCompanionId)
      await promptApi.resetRules(selectedCompanionId)
      message.success('已恢复默认人设')
      await loadPrompt(selectedCompanionId)
    } catch (error: any) {
      message.error(error.response?.data?.detail || '重置人设提示词失败')
    } finally {
      setSaving(false)
    }
  }

  const saveActionsConfig = async (values: ActionFormValues) => {
    if (!selectedCompanionId || actionStatus !== 'ready' || loading || savingChanges) return
    setActionSaving(true)
    try {
      await accountsApi.updateCompanionActionsConfig(selectedCompanionId, {
        enabled: values.enabled,
        autonomy_mode: 'auto',
        target_scope: 'bound_and_friends',
        allow_actions: values.allow_actions || [],
        rate_limits: {
          max_actions_per_plan: values.max_actions_per_plan,
          max_actions_per_hour: values.max_actions_per_hour,
          max_actions_per_day: values.max_actions_per_day,
          max_proactive_messages_per_friend_per_hour: values.max_proactive_messages_per_friend_per_hour,
        },
      })
      message.success('自主 IM 动作配置已保存')
      await loadActionConfig(selectedCompanionId)
    } catch (error: any) {
      message.error(error.response?.data?.detail || '保存自主动作配置失败')
    } finally {
      setActionSaving(false)
    }
  }

  const promptDisabled = savingChanges || loading || promptStatus !== 'ready'
  const actionsDisabled = savingChanges || loading || actionStatus !== 'ready'

  return (
    <section className="personality-workspace" aria-labelledby="personality-heading">
      <header className="personality-toolbar">
        <h1 id="personality-heading">伴侣人设</h1>
        <div className="personality-toolbar-controls">
          {selectedCompanion && (
            <Select
              className="personality-companion-select"
              aria-label="选择伴侣"
              value={selectedAIId}
              onChange={setSelectedAIId}
              disabled={savingChanges || loading}
              options={companions.map((item) => ({
                value: item.id,
                label: `${companionLabel(item)} / ${platformLabel(item)}`,
              }))}
              optionFilterProp="label"
              showSearch
            />
          )}
          <Space wrap>
            <Button icon={<ReloadOutlined />} aria-label="刷新" loading={loading} disabled={savingChanges} onClick={loadCompanions}>
              刷新
            </Button>
            {selectedCompanion && activeTab === 'prompts' && (
              <>
                <Popconfirm
                  title="恢复默认人设？"
                  okText="恢复"
                  cancelText="取消"
                  onConfirm={resetPrompt}
                  disabled={promptDisabled}
                >
                  <Button disabled={promptDisabled}>恢复默认</Button>
                </Popconfirm>
                <Button
                  type="primary"
                  icon={<SaveOutlined />}
                  aria-label="保存人设"
                  loading={saving}
                  disabled={promptDisabled}
                  onClick={() => form.submit()}
                >
                  保存人设
                </Button>
              </>
            )}
            {selectedCompanion && activeTab === 'actions' && (
              <Button
                type="primary"
                icon={<SaveOutlined />}
                aria-label="保存动作配置"
                loading={actionSaving}
                disabled={actionsDisabled}
                onClick={() => actionsForm.submit()}
              >
                保存动作配置
              </Button>
            )}
          </Space>
        </div>
      </header>

      {listError && <Alert className="personality-load-error" type="error" showIcon title={listError} />}
      {selectedCompanion ? (
        <Tabs
          className="personality-tabs"
          activeKey={activeTab}
          onChange={setActiveTab}
          animated={false}
          items={[
            {
              key: 'prompts',
              label: '人设提示词',
              forceRender: true,
              children: (
                <Spin spinning={promptStatus === 'loading'}>
                  {promptStatus === 'error' && <Alert type="error" showIcon title="加载人设提示词失败，请刷新重试" />}
                  <Form form={form} layout="vertical" disabled={promptDisabled} onFinish={savePrompt} hidden={promptStatus !== 'ready'}>
                    <div className="personality-editors">
                      <Form.Item
                        label="系统提示词"
                        name="content"
                        rules={[{ required: true, message: '请输入系统提示词' }]}
                        extra={promptMeta && (
                          <Space wrap>
                            <Tag color={promptMeta.is_custom ? 'green' : undefined}>{promptMeta.is_custom ? '自定义' : '默认'}</Tag>
                            {promptMeta.updated_at && <Text type="secondary">更新于 {new Date(promptMeta.updated_at).toLocaleString('zh-CN')}</Text>}
                          </Space>
                        )}
                      >
                        <TextArea autoSize={{ minRows: 7, maxRows: 13 }} />
                      </Form.Item>
                      <Form.Item
                        label="功能协议提示词"
                        name="rules"
                        extra={rulesMeta && (
                          <Tag color={rulesMeta.is_custom ? 'gold' : undefined}>
                            {rulesMeta.is_custom ? '伴侣已自定义' : '使用全局默认'}
                          </Tag>
                        )}
                      >
                        <TextArea autoSize={{ minRows: 7, maxRows: 13 }} />
                      </Form.Item>
                    </div>
                    <Form.Item label="变更备注" name="summary" className="personality-summary">
                      <Input allowClear />
                    </Form.Item>
                  </Form>
                  {promptStatus === 'loading' && <p className="personality-loading" role="status">正在加载人设提示词…</p>}
                </Spin>
              ),
            },
            {
              key: 'actions',
              label: '自主 IM 动作',
              forceRender: true,
              children: (
                <Spin spinning={actionStatus === 'loading'}>
                  {actionStatus === 'error' && <Alert type="error" showIcon title="加载自主动作配置失败，请刷新重试" />}
                  <Form form={actionsForm} layout="vertical" disabled={actionsDisabled} onFinish={saveActionsConfig} hidden={actionStatus !== 'ready'}>
                    <Form.Item
                      name="enabled"
                      label="启用自主 IM 动作"
                      valuePropName="checked"
                      extra="自主执行并保留审计日志，目标为绑定对象和现有好友。"
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item name="allow_actions" label="允许动作">
                      <Select
                        mode="multiple"
                        options={actionCatalog.map((item) => ({
                          value: item.name,
                          label: `${item.name} · ${item.description}`,
                        }))}
                      />
                    </Form.Item>
                    <div className="personality-limits">
                      <Form.Item name="max_actions_per_plan" label="单次规划动作上限">
                        <InputNumber min={1} max={20} />
                      </Form.Item>
                      <Form.Item name="max_actions_per_hour" label="每小时动作上限">
                        <InputNumber min={1} max={200} />
                      </Form.Item>
                      <Form.Item name="max_actions_per_day" label="每天动作上限">
                        <InputNumber min={1} max={1000} />
                      </Form.Item>
                      <Form.Item name="max_proactive_messages_per_friend_per_hour" label="单好友每小时主动私聊上限">
                        <InputNumber min={1} max={200} />
                      </Form.Item>
                    </div>
                    <Alert type="warning" showIcon title="红包功能仅记录 red_packet.prepare 意图和状态，不涉及实际转账或伪造红包消息。" />
                  </Form>
                  {actionStatus === 'loading' && <p className="personality-loading" role="status">正在加载自主动作配置…</p>}
                </Spin>
              ),
            },
            {
              key: 'logs',
              label: '动作日志',
              children: actionStatus === 'error' ? (
                <Alert type="error" showIcon title="加载动作日志失败，请刷新重试" />
              ) : (
                <Table
                  rowKey="id"
                  size="small"
                  loading={actionStatus === 'loading'}
                  dataSource={actionStatus === 'ready' ? actionLogs : []}
                  showHeader={actionStatus === 'ready' && actionLogs.length > 0}
                  scroll={actionStatus === 'ready' && actionLogs.length ? { x: 780 } : undefined}
                  locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无动作日志" /> }}
                  pagination={{ pageSize: 8, hideOnSinglePage: true }}
                  columns={[
                    { title: '时间', dataIndex: 'created_at', render: (value) => value ? new Date(value).toLocaleString('zh-CN') : '-' },
                    { title: '来源', dataIndex: 'source', width: 90 },
                    { title: '动作', dataIndex: 'action_name', width: 180 },
                    { title: '目标', dataIndex: 'target_key', width: 160, render: (value) => value || '-' },
                    {
                      title: '状态',
                      dataIndex: 'status',
                      width: 90,
                      render: (value) => {
                        if (value === 'success') return <Tag color="green">成功</Tag>
                        if (value === 'blocked') return <Tag color="orange">拦截</Tag>
                        return <Tag color="red">失败</Tag>
                      },
                    },
                    {
                      title: '结果',
                      render: (_, record) => (
                        <Text type={record.error_message ? 'danger' : 'secondary'}>
                          {record.error_message || JSON.stringify(record.result || {})}
                        </Text>
                      ),
                    },
                  ]}
                />
              ),
            },
            {
              key: 'companions',
              label: '伴侣列表',
              children: (
                <Table
                  rowKey="id"
                  size="small"
                  loading={loading}
                  scroll={{ x: 580 }}
                  dataSource={companions}
                  columns={[
                    {
                      title: '伴侣名称',
                      render: (_, record) => (
                        <Button
                          type="link"
                          disabled={savingChanges || loading}
                          onClick={() => {
                            setSelectedAIId(record.id)
                            setActiveTab('prompts')
                          }}
                        >
                          {companionLabel(record)}
                        </Button>
                      ),
                    },
                    { title: '平台账号', render: (_, record) => platformLabel(record) },
                    {
                      title: '绑定用户账号',
                      render: (_, record) => {
                        const bound = getBoundAccounts(record)
                        if (!bound.length) return <Text type="secondary">未绑定</Text>
                        return (
                          <Space wrap>
                            {bound.map((item) => (
                              <Tag key={item.id}>{item.display_name || item.account_name || item.remote_user_id}</Tag>
                            ))}
                          </Space>
                        )
                      },
                    },
                    {
                      title: '状态',
                      dataIndex: 'enabled',
                      width: 90,
                      render: (enabled) => enabled ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
                    },
                  ]}
                  pagination={{ pageSize: 6, hideOnSinglePage: true }}
                />
              ),
            },
          ]}
        />
      ) : (
        <div className="personality-empty">
          {loading && <Spin />}
          {!loading && !listError && (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无伴侣账号">
              <Link to="/accounts">前往账号管理</Link>
            </Empty>
          )}
        </div>
      )}
    </section>
  )
}

export default PersonalityPage
