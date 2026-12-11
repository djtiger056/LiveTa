import AdminPageHeader from '../components/ui/AdminPageHeader'
import React, { useEffect, useState } from 'react'
import {
  Tabs, Alert,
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
  Tag,
  message,
  Result,
} from 'antd'
import {
  ApiOutlined,
  AudioOutlined,
  CustomerServiceOutlined,
  EyeOutlined,
  GlobalOutlined,
  PictureOutlined,
  ReloadOutlined,
  RobotOutlined,
  SaveOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons'
import { systemConfigProxy } from '@/services/configProxy'
import { deepMerge } from '@/utils/config'
import { GlassCard, GlassPage } from '@/components/ui'
import { motion } from 'framer-motion'

const { Option } = Select

const sectionItems = {
  llm: <><RobotOutlined /> LLM</>,
  adapters: <><ApiOutlined /> 适配器</>,
  tts: <><AudioOutlined /> TTS</>,
  asr: <><CustomerServiceOutlined /> ASR</>,
  image: <><PictureOutlined /> 图像生成</>,
  video: <><VideoCameraOutlined /> 视频生成</>,
  vision: <><EyeOutlined /> 视觉识别</>,
}

/**
 * 管理员全局配置页面
 * 配置系统默认值，用户未自定义时作为兜底。
 */
const AdminGlobalConfigPage: React.FC = () => {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [form] = Form.useForm()
  const [rawConfig, setRawConfig] = useState<any>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState('llm')
  Form.useWatch([], form)
  const isDirty = form.isFieldsTouched()

  const loadConfig = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const cfg = await systemConfigProxy.getConfig()
      setRawConfig(cfg)
      form.setFieldsValue(cfg)
    } catch (error: any) {
      const detail = error.response?.data?.detail || error.message || '加载配置失败'
      setLoadError(detail)
      message.error('加载配置失败: ' + detail)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadConfig()
  }, [])

  const handleSave = async () => {
    setSaving(true)
    try {
      const formValues = await form.validateFields()
      const payload = deepMerge(rawConfig ?? {}, formValues)
      await systemConfigProxy.updateConfig(payload)
      message.success('全局配置保存成功')
      form.resetFields()
      loadConfig()
    } catch (error: any) {
      if (error?.errorFields) {
        message.error('请检查表单填写是否正确')
      } else {
        message.error('保存失败: ' + (error.response?.data?.detail || error.message))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <GlassPage className="admin-page">
      <Spin spinning={loading}>
        <AdminPageHeader sticky title={<><GlobalOutlined /> 全局默认配置</>}
          description="没有单独配置的用户会继承这里的默认值。"
          actions={
            <>
              <Button icon={<ReloadOutlined />} onClick={loadConfig}>刷新</Button>
              <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSave}>
                保存全局配置
              </Button>
            </>
          }
        />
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
                style={{ marginBottom: 24 }}
              />
            </motion.div>
          )}

          {loadError ? (
            <Result
              status="error"
              title="配置加载失败"
              subTitle={loadError}
              extra={
                <Button type="primary" icon={<ReloadOutlined />} onClick={loadConfig}>
                  重试
                </Button>
              }
            />
          ) : (
            <Form form={form} layout="vertical">
              <Tabs className="admin-workspace" activeKey={activeSection} onChange={setActiveSection}>
                  <Tabs.TabPane key="llm" tab={sectionItems.llm} forceRender>
                    <GlassCard title="LLM 配置" className="admin-form-panel admin-field-panel">
                    <Form.Item name={['llm', 'provider']} label="LLM 提供商">
                      <Select placeholder="选择 LLM 提供商">
                        <Option value="openai">OpenAI</Option>
                        <Option value="deepseek">DeepSeek</Option>
                        <Option value="qwen">通义千问</Option>
                        <Option value="siliconflow">SiliconFlow</Option>
                        <Option value="yunwu">Yunwu</Option>
                        <Option value="ollama">Ollama (本地)</Option>
                      </Select>
                    </Form.Item>
                    <Form.Item name={['llm', 'api_base']} label="API 地址">
                      <Input placeholder="https://api.openai.com/v1" />
                    </Form.Item>
                    <Form.Item name={['llm', 'api_key']} label="API Key">
                      <Input.Password placeholder="sk-..." />
                    </Form.Item>
                    <Form.Item name={['llm', 'model']} label="模型名称">
                      <Input placeholder="gpt-4o-mini" />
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
                    </GlassCard>
                  </Tabs.TabPane>

                  <Tabs.TabPane key="adapters" tab={sectionItems.adapters} forceRender>
                    <GlassCard title="适配器" className="admin-form-panel">
                    <Alert
                      message="适配器决定机器人通过哪些渠道收发消息，修改后需重启后端服务才能生效。"
                      type="info"
                      showIcon
                      style={{ marginBottom: 20 }}
                    />

                    <GlassCard
                      size="small"
                      style={{ marginBottom: 16 }}
                      title={<Space>🖥️ 控制台适配器 <Tag color="default">调试用</Tag></Space>}
                      extra={
                        <Form.Item name={['adapters', 'console', 'enabled']} valuePropName="checked" noStyle>
                          <Switch checkedChildren="已启用" unCheckedChildren="已禁用" />
                        </Form.Item>
                      }
                      hover={false}
                    >
                      <span style={{ color: '#888', fontSize: 13 }}>
                        在后端终端中直接输入消息与机器人对话，适合本地调试，无需额外配置。
                      </span>
                    </GlassCard>

                    <GlassCard
                      size="small"
                      style={{ marginBottom: 16 }}
                      title={<Space>🐧 QQ 适配器 <Tag color="blue">NapCat / OneBot</Tag></Space>}
                      extra={
                        <Form.Item name={['adapters', 'qq', 'enabled']} valuePropName="checked" noStyle>
                          <Switch checkedChildren="已启用" unCheckedChildren="已禁用" />
                        </Form.Item>
                      }
                      hover={false}
                    >
                      <Form.Item noStyle shouldUpdate={(p, c) =>
                        p?.adapters?.qq?.enabled !== c?.adapters?.qq?.enabled
                      }>
                        {({ getFieldValue }) => getFieldValue(['adapters', 'qq', 'enabled']) ? (
                          <>
                            <Divider plain style={{ marginTop: 8 }}>连接配置</Divider>
                            <Row gutter={16}>
                              <Col xs={24} md={16}>
                                <Form.Item name={['adapters', 'qq', 'ws_host']} label="WebSocket 地址">
                                  <Input placeholder="127.0.0.1" />
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={8}>
                                <Form.Item name={['adapters', 'qq', 'ws_port']} label="端口">
                                  <InputNumber min={1} max={65535} style={{ width: '100%' }} placeholder="3001" />
                                </Form.Item>
                              </Col>
                            </Row>
                            <Form.Item name={['adapters', 'qq', 'access_token']} label="访问令牌（可选）">
                              <Input.Password placeholder="留空表示不使用认证" />
                            </Form.Item>
                            <Form.Item
                              name={['adapters', 'qq', 'need_at']}
                              label="群聊需要 @ 机器人"
                              valuePropName="checked"
                              help="开启后群聊中必须 @ 机器人才会回复"
                            >
                              <Switch checkedChildren="需要" unCheckedChildren="不需要" />
                            </Form.Item>

                            <Divider plain>分段发送</Divider>
                            <Form.Item
                              name={['adapters', 'qq', 'segment_config', 'enabled']}
                              label="启用分段发送"
                              valuePropName="checked"
                              help="将长消息拆分多段发送，模拟真人打字节奏"
                            >
                              <Switch checkedChildren="启用" unCheckedChildren="禁用" />
                            </Form.Item>
                            <Row gutter={16}>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'qq', 'segment_config', 'max_segment_length']} label="每段最大长度">
                                  <InputNumber min={10} max={500} step={10} style={{ width: '100%' }} placeholder="100" />
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'qq', 'segment_config', 'min_segment_length']} label="每段最小长度">
                                  <InputNumber min={1} max={100} style={{ width: '100%' }} placeholder="5" />
                                </Form.Item>
                              </Col>
                            </Row>
                            <Form.Item label="段间延迟范围（秒）" help="每段之间的随机等待时间">
                              <Row gutter={16}>
                                <Col xs={24} md={12}>
                                  <Form.Item name={['adapters', 'qq', 'segment_config', 'delay_range', 0]} noStyle>
                                    <InputNumber min={0.1} max={30} step={0.5} style={{ width: '100%' }} placeholder="最小 0.5" />
                                  </Form.Item>
                                </Col>
                                <Col xs={24} md={12}>
                                  <Form.Item name={['adapters', 'qq', 'segment_config', 'delay_range', 1]} noStyle>
                                    <InputNumber min={0.1} max={30} step={0.5} style={{ width: '100%' }} placeholder="最大 2.0" />
                                  </Form.Item>
                                </Col>
                              </Row>
                            </Form.Item>
                            <Row gutter={16}>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'qq', 'segment_config', 'strategy']} label="分割策略">
                                  <Select>
                                    <Option value="sentence">按句子分段（更自然）</Option>
                                    <Option value="length">按长度分段（更均匀）</Option>
                                  </Select>
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'qq', 'segment_config', 'min_sentences_to_split']} label="最小句子数阈值">
                                  <InputNumber min={1} max={10} style={{ width: '100%' }} placeholder="2" />
                                </Form.Item>
                              </Col>
                            </Row>

                            <Divider plain>消息防抖（合并）</Divider>
                            <Form.Item
                              name={['adapters', 'qq', 'debounce', 'enabled']}
                              label="启用消息防抖"
                              valuePropName="checked"
                              help="用户短时间内连续发送多条消息时，合并为一条后再回复，避免AI多次打断"
                            >
                              <Switch checkedChildren="启用" unCheckedChildren="禁用" />
                            </Form.Item>
                            <Row gutter={16}>
                              <Col xs={24} md={12}>
                                <Form.Item
                                  name={['adapters', 'qq', 'debounce', 'delay']}
                                  label="等待时间（秒）"
                                  help="最后一条消息后等待多久再回复"
                                >
                                  <InputNumber min={1} max={30} step={0.5} style={{ width: '100%' }} placeholder="3.0" />
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={12}>
                                <Form.Item
                                  name={['adapters', 'qq', 'debounce', 'max_wait']}
                                  label="最大等待时间（秒）"
                                  help="防止用户一直打字导致永远不回复"
                                >
                                  <InputNumber min={5} max={60} step={1} style={{ width: '100%' }} placeholder="15.0" />
                                </Form.Item>
                              </Col>
                            </Row>
                          </>
                        ) : (
                          <span style={{ color: '#aaa', fontSize: 13 }}>启用后展开详细配置</span>
                        )}
                      </Form.Item>
                    </GlassCard>

                    <GlassCard
                      size="small"
                      style={{ marginBottom: 16 }}
                      title={<Space>💬 Linyu 适配器 <Tag color="purple">Linyu IM</Tag></Space>}
                      extra={
                        <Form.Item name={['adapters', 'linyu', 'enabled']} valuePropName="checked" noStyle>
                          <Switch checkedChildren="已启用" unCheckedChildren="已禁用" />
                        </Form.Item>
                      }
                      hover={false}
                    >
                      <Form.Item noStyle shouldUpdate={(p, c) =>
                        p?.adapters?.linyu?.enabled !== c?.adapters?.linyu?.enabled
                      }>
                        {({ getFieldValue }) => getFieldValue(['adapters', 'linyu', 'enabled']) ? (
                          <>
                            <Alert
                              message="Linyu 伴侣账号已迁移到“账号管理”页面"
                              description="管理员全局配置页只保留适配器连接与发送策略。伴侣账号、绑定关系以及人格提示词统一在“账号管理 / 人格设定”页面维护。"
                              type="info"
                              showIcon
                              style={{ marginBottom: 16 }}
                            />

                            <Divider plain>服务器地址</Divider>
                            <Row gutter={16}>
                              <Col xs={24} md={14}>
                                <Form.Item name={['adapters', 'linyu', 'http_host']} label="HTTP 地址">
                                  <Input placeholder="127.0.0.1" />
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={10}>
                                <Form.Item name={['adapters', 'linyu', 'http_port']} label="HTTP 端口">
                                  <InputNumber min={1} max={65535} style={{ width: '100%' }} placeholder="9200" />
                                </Form.Item>
                              </Col>
                            </Row>
                            <Row gutter={16}>
                              <Col xs={24} md={14}>
                                <Form.Item name={['adapters', 'linyu', 'ws_host']} label="WebSocket 地址">
                                  <Input placeholder="127.0.0.1" />
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={10}>
                                <Form.Item name={['adapters', 'linyu', 'ws_port']} label="WebSocket 端口">
                                  <InputNumber min={1} max={65535} style={{ width: '100%' }} placeholder="9100" />
                                </Form.Item>
                              </Col>
                            </Row>

                            <Divider plain>分段发送</Divider>
                            <Form.Item
                              name={['adapters', 'linyu', 'segment_config', 'enabled']}
                              label="启用分段发送"
                              valuePropName="checked"
                            >
                              <Switch checkedChildren="启用" unCheckedChildren="禁用" />
                            </Form.Item>
                            <Row gutter={16}>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'linyu', 'segment_config', 'max_segment_length']} label="每段最大长度">
                                  <InputNumber min={10} max={500} step={10} style={{ width: '100%' }} placeholder="100" />
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'linyu', 'segment_config', 'min_segment_length']} label="每段最小长度">
                                  <InputNumber min={1} max={100} style={{ width: '100%' }} placeholder="5" />
                                </Form.Item>
                              </Col>
                            </Row>
                            <Form.Item label="段间延迟范围（秒）">
                              <Row gutter={16}>
                                <Col xs={24} md={12}>
                                  <Form.Item name={['adapters', 'linyu', 'segment_config', 'delay_range', 0]} noStyle>
                                    <InputNumber min={0.1} max={30} step={0.5} style={{ width: '100%' }} placeholder="最小 0.5" />
                                  </Form.Item>
                                </Col>
                                <Col xs={24} md={12}>
                                  <Form.Item name={['adapters', 'linyu', 'segment_config', 'delay_range', 1]} noStyle>
                                    <InputNumber min={0.1} max={30} step={0.5} style={{ width: '100%' }} placeholder="最大 2.0" />
                                  </Form.Item>
                                </Col>
                              </Row>
                            </Form.Item>
                            <Row gutter={16}>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'linyu', 'segment_config', 'strategy']} label="分割策略">
                                  <Select>
                                    <Option value="sentence">按句子分段（更自然）</Option>
                                    <Option value="length">按长度分段（更均匀）</Option>
                                  </Select>
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={12}>
                                <Form.Item name={['adapters', 'linyu', 'segment_config', 'min_sentences_to_split']} label="最小句子数阈值">
                                  <InputNumber min={1} max={10} style={{ width: '100%' }} placeholder="2" />
                                </Form.Item>
                              </Col>
                            </Row>

                            <Divider plain>消息防抖（合并）</Divider>
                            <Form.Item
                              name={['adapters', 'linyu', 'debounce', 'enabled']}
                              label="启用消息防抖"
                              valuePropName="checked"
                              help="用户短时间内连续发送多条消息时，合并为一条后再回复，避免AI多次打断"
                            >
                              <Switch checkedChildren="启用" unCheckedChildren="禁用" />
                            </Form.Item>
                            <Row gutter={16}>
                              <Col xs={24} md={12}>
                                <Form.Item
                                  name={['adapters', 'linyu', 'debounce', 'delay']}
                                  label="等待时间（秒）"
                                  help="最后一条消息后等待多久再回复"
                                >
                                  <InputNumber min={1} max={30} step={0.5} style={{ width: '100%' }} placeholder="3.0" />
                                </Form.Item>
                              </Col>
                              <Col xs={24} md={12}>
                                <Form.Item
                                  name={['adapters', 'linyu', 'debounce', 'max_wait']}
                                  label="最大等待时间（秒）"
                                  help="防止用户一直打字导致永远不回复"
                                >
                                  <InputNumber min={5} max={60} step={1} style={{ width: '100%' }} placeholder="15.0" />
                                </Form.Item>
                              </Col>
                            </Row>
                          </>
                        ) : (
                          <span style={{ color: '#aaa', fontSize: 13 }}>启用后展开详细配置</span>
                        )}
                      </Form.Item>
                    </GlassCard>
                    </GlassCard>
                  </Tabs.TabPane>

                  <Tabs.TabPane key="tts" tab={sectionItems.tts} forceRender>
                    <GlassCard title="TTS" className="admin-form-panel admin-field-panel">
                    <Form.Item name={['tts', 'enabled']} label="启用 TTS" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item name={['tts', 'provider']} label="TTS 提供商">
                      <Select placeholder="选择 TTS 提供商">
                        <Option value="edge">Edge TTS (免费)</Option>
                        <Option value="azure">Azure TTS</Option>
                        <Option value="openai">OpenAI TTS</Option>
                        <Option value="fish">Fish Audio</Option>
                        <Option value="qwen">通义千问 TTS</Option>
                      </Select>
                    </Form.Item>
                    <Alert
                      message="TTS 的详细配置（音色、语速等）请在左侧「TTS配置」页面设置"
                      type="info"
                      showIcon
                      style={{ marginTop: 16 }}
                    />
                    </GlassCard>
                  </Tabs.TabPane>

                  <Tabs.TabPane key="asr" tab={sectionItems.asr} forceRender>
                    <GlassCard title="ASR" className="admin-form-panel admin-field-panel">
                    <Form.Item name={['asr', 'enabled']} label="启用语音识别" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item name={['asr', 'provider']} label="ASR 提供商">
                      <Select placeholder="选择 ASR 提供商">
                        <Option value="siliconflow">SiliconFlow</Option>
                        <Option value="qwen">通义千问 ASR</Option>
                        <Option value="assemblyai">AssemblyAI</Option>
                      </Select>
                    </Form.Item>
                    </GlassCard>
                  </Tabs.TabPane>

                  <Tabs.TabPane key="image" tab={sectionItems.image} forceRender>
                    <GlassCard title="图像生成" className="admin-form-panel admin-field-panel">
                    <Form.Item name={['image_generation', 'enabled']} label="启用图像生成" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item name={['image_generation', 'provider']} label="图像生成提供商">
                      <Select placeholder="选择图像生成提供商">
                        <Option value="modelscope">ModelScope</Option>
                        <Option value="yunwu">Yunwu</Option>
                        <Option value="kling">Kling</Option>
                        <Option value="openai">OpenAI DALL-E</Option>
                      </Select>
                    </Form.Item>
                    </GlassCard>
                  </Tabs.TabPane>

                  <Tabs.TabPane key="video" tab={sectionItems.video} forceRender>
                    <GlassCard title="视频生成" className="admin-form-panel admin-field-panel">
                    <Form.Item name={['video_generation', 'enabled']} label="启用视频生成" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item name={['video_generation', 'video_api', 'api_base']} label="视频 API 地址">
                      <Input placeholder="http://127.0.0.1:18080" />
                    </Form.Item>
                    <Form.Item name={['video_generation', 'video_api', 'api_key']} label="视频 API Key">
                      <Input.Password placeholder="未开启鉴权可留空" />
                    </Form.Item>
                    <Form.Item name={['video_generation', 'video_api', 'model']} label="视频模型">
                      <Input placeholder="wan2.7-t2v" />
                    </Form.Item>
                    <Form.Item name={['video_generation', 'trigger_keywords']} label="触发关键词">
                      <Select mode="tags" placeholder="输入关键词后回车" />
                    </Form.Item>
                    </GlassCard>
                  </Tabs.TabPane>

                  <Tabs.TabPane key="vision" tab={sectionItems.vision} forceRender>
                    <GlassCard title="视觉识别" className="admin-form-panel admin-field-panel">
                    <Form.Item name={['vision', 'enabled']} label="启用视觉识别" valuePropName="checked">
                      <Switch />
                    </Form.Item>
                    <Form.Item name={['vision', 'provider']} label="视觉识别提供商">
                      <Select placeholder="选择视觉识别提供商">
                        <Option value="openai">OpenAI Vision</Option>
                        <Option value="qwen">通义千问 VL</Option>
                        <Option value="modelscope">ModelScope</Option>
                      </Select>
                    </Form.Item>
                    </GlassCard>
                  </Tabs.TabPane>
              </Tabs>
            </Form>
          )}
      </Spin>
    </GlassPage>
  )
}

export default AdminGlobalConfigPage
