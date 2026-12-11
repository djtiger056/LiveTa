import AdminPageHeader from '../components/ui/AdminPageHeader'
import React, { useEffect, useMemo, useState } from "react";
import {
  Tabs, Alert,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import {
  CalendarOutlined,
  CheckCircleOutlined,
  CloudSyncOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { accountsApi, dailyScheduleApi, LinyuAIAccount } from "@/services/api";
import {
  DailyScheduleGenConfig,
  GeneratedScheduleData,
  GeneratedScheduleSlot,
  GeneratedScheduleStatus,
} from "@/types";
import { GlassPage, GlassCard } from "@/components/ui";
import { motion } from "framer-motion";

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

type FormValues = DailyScheduleGenConfig & { use_custom_llm?: boolean };

const DEFAULT_CONFIG: DailyScheduleGenConfig = {
  enabled: true,
  generate_window_start: "00:00",
  generate_window_end: "06:00",
  persona_name: "小馨",
  persona_desc:
    "温柔黏人的大三外语系女生，异地恋，校园生活，爱撒娇，偶尔小脾气",
  prompt_template: "",
  timezone: "",
  llm: null,
};

const companionIdOf = (account: LinyuAIAccount): string =>
  account.companion_id || `companion:${account.id}`;
const getPlatformAccounts = (account?: LinyuAIAccount) =>
  Array.isArray(account?.platform_accounts) ? account.platform_accounts : [];

const companionLabel = (account?: LinyuAIAccount): string => {
  if (!account) return "";
  return account.companion_name || account.account_name || `伴侣 ${account.id}`;
};

const platformLabel = (account?: LinyuAIAccount): string => {
  if (!account) return "-";
  const platforms = getPlatformAccounts(account);
  if (!platforms.length) {
    return account.account_name || account.account || "-";
  }
  return platforms
    .map(
      (item) => `${String(item.platform).toUpperCase()}:${item.account_name}`,
    )
    .join(" / ");
};

function isCurrentSlot(start: string, end: string): boolean {
  const now = dayjs();
  const nowMin = now.hour() * 60 + now.minute();
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (endMin > startMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

function fmtDatetime(iso: string | null | undefined): string {
  if (!iso) return "暂无";
  const d = dayjs(iso);
  return d.isValid() ? d.format("YYYY-MM-DD HH:mm:ss") : iso;
}

const DailySchedulePage: React.FC = () => {
  const [form] = Form.useForm<FormValues>();
  const [activeTab, setActiveTab] = useState("today");
  const [configTab, setConfigTab] = useState("rules");
  const [companions, setCompanions] = useState<LinyuAIAccount[]>([]);
  const [selectedAIId, setSelectedAIId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState<GeneratedScheduleStatus | null>(null);
  const [today, setToday] = useState<GeneratedScheduleData | null>(null);
  const useCustomLlm = Form.useWatch("use_custom_llm", form);

  const selectedCompanion = useMemo(
    () => companions.find((item) => item.id === selectedAIId),
    [companions, selectedAIId],
  );
  const selectedCompanionId = selectedCompanion
    ? companionIdOf(selectedCompanion)
    : "";

  const applyFormConfig = (cfg: DailyScheduleGenConfig) => {
    form.setFieldsValue({
      ...DEFAULT_CONFIG,
      ...cfg,
      use_custom_llm: !!cfg.llm,
      llm: cfg.llm ?? {
        provider: "openai",
        api_base: "",
        api_key: "",
        model: "",
        temperature: 0.9,
        max_tokens: 2000,
      },
    });
  };

  const loadCompanions = async () => {
    const data = await accountsApi.listCompanions();
    setCompanions(data);
    setSelectedAIId((prev) => {
      if (prev && data.some((item) => item.id === prev)) return prev;
      return data[0]?.id ?? null;
    });
  };

  const loadScheduleState = async (companionId?: string) => {
    const [cfg, stat] = await Promise.all([
      dailyScheduleApi.getConfig(companionId),
      dailyScheduleApi.getStatus(companionId),
    ]);
    applyFormConfig(cfg);
    setStatus(stat);
    try {
      const data = await dailyScheduleApi.getToday(companionId);
      setToday(data);
    } catch {
      setToday(null);
    }
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      await loadCompanions();
    } catch (error: any) {
      message.error(error.response?.data?.detail || "加载伴侣列表失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    const run = async () => {
      setLoading(true);
      try {
        await loadScheduleState(selectedCompanionId || undefined);
      } catch (error: any) {
        message.error(
          error.response?.data?.detail || "加载每日作息生成配置失败",
        );
        setStatus(null);
        setToday(null);
        applyFormConfig(DEFAULT_CONFIG);
      } finally {
        setLoading(false);
      }
    };

    run();
  }, [selectedCompanionId]);

  const refreshStatus = async () => {
    try {
      const stat = await dailyScheduleApi.getStatus(
        selectedCompanionId || undefined,
      );
      setStatus(stat);
    } catch {
      setStatus(null);
    }
  };

  const refreshToday = async () => {
    try {
      const data = await dailyScheduleApi.getToday(
        selectedCompanionId || undefined,
      );
      setToday(data);
    } catch {
      setToday(null);
    }
  };

  const saveConfig = async () => {
    if (!selectedCompanionId) {
      message.warning("请先选择一个 AI 伴侣");
      return;
    }
    try {
      const values = await form.validateFields();
      setSaving(true);
      const payload: DailyScheduleGenConfig = {
        enabled: values.enabled ?? true,
        generate_window_start: values.generate_window_start || "00:00",
        generate_window_end: values.generate_window_end || "06:00",
        persona_name: values.persona_name || DEFAULT_CONFIG.persona_name,
        persona_desc: values.persona_desc || DEFAULT_CONFIG.persona_desc,
        prompt_template: values.prompt_template || "",
        timezone: values.timezone || "",
        llm: values.use_custom_llm ? (values.llm ?? {}) : null,
      };
      await dailyScheduleApi.saveConfig(payload, selectedCompanionId);
      message.success(`已保存 ${companionLabel(selectedCompanion)} 的作息配置`);
      await refreshStatus();
    } catch (err: any) {
      if (err?.errorFields) {
        setActiveTab("settings");
        setConfigTab("rules");
        return;
      }
      message.error(err?.response?.data?.detail || "保存失败，请检查表单内容");
    } finally {
      setSaving(false);
    }
  };

  const triggerGenerate = async (force = false) => {
    if (!selectedCompanionId) {
      message.warning("请先选择一个 AI 伴侣");
      return;
    }
    setGenerating(true);
    try {
      const result = await dailyScheduleApi.generate(
        force,
        selectedCompanionId,
      );
      if (result.success) {
        message.success(result.message);
      } else {
        message.info(result.message);
      }
      await Promise.all([refreshStatus(), refreshToday()]);
    } catch (err: any) {
      message.error(err?.response?.data?.detail || "生成失败，请检查 LLM 配置");
    } finally {
      setGenerating(false);
    }
  };

  const statusBadge = () => {
    if (!status) return <Badge status="default" text="未知" />;
    if (!status.config_enabled) return <Badge status="default" text="已禁用" />;
    if (status.generated) return <Badge status="success" text="今日已生成" />;
    return <Badge status="warning" text="今日未生成" />;
  };

  const columns = [
    {
      title: "时间段",
      key: "time",
      width: 150,
      render: (_: unknown, record: GeneratedScheduleSlot) => {
        const active = isCurrentSlot(record.start, record.end);
        return (
          <Space size={4}>
            {active && (
              <Tooltip title="当前时间段">
                <CheckCircleOutlined style={{ color: "#52c41a" }} />
              </Tooltip>
            )}
            <Text
              strong={active}
              style={active ? { color: "#52c41a" } : undefined}
            >
              {record.start} – {record.end}
            </Text>
          </Space>
        );
      },
    },
    {
      title: "活动",
      dataIndex: "activity",
      width: 160,
      render: (value: string, record: GeneratedScheduleSlot) => {
        const active = isCurrentSlot(record.start, record.end);
        return (
          <Tag color={active ? "green" : "blue"}>
            {active ? "▶ " : ""}
            {value}
          </Tag>
        );
      },
    },
    {
      title: "状态描述",
      dataIndex: "desc",
      render: (value: string) =>
        value ? <Text>{value}</Text> : <Text type="secondary">暂无描述</Text>,
    },
  ];

  return (
    <GlassPage className="admin-page">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <AdminPageHeader title="每日作息生成" />

        <Card size="small" className="admin-context-card admin-sticky-actions">
          <div className="admin-context-bar">
            <div className="admin-context-picker">
              <span>选择 AI 伴侣</span>
              <Select
                className="admin-scoped-select"
                aria-label="选择 AI 伴侣"
                placeholder="选择一个 AI 伴侣"
                value={selectedAIId ?? undefined}
                onChange={setSelectedAIId}
                loading={loading}
                options={companions.map((item) => ({
                  value: item.id,
                  label: `${companionLabel(item)} / ${platformLabel(item)}`,
                }))}
                optionFilterProp="label"
                showSearch
              />
            </div>
            <div className="admin-page-actions">
              <Button
                icon={<ReloadOutlined />}
                onClick={loadAll}
                loading={loading}
              >
                刷新伴侣列表
              </Button>
              <Button
                type="primary"
                icon={<SaveOutlined />}
                onClick={saveConfig}
                loading={saving}
                disabled={!selectedCompanionId}
              >
                保存当前伴侣配置
              </Button>
            </div>
          </div>
          {!loading && !selectedCompanion && (
            <Alert
              className="admin-context-notice"
              type="info"
              showIcon
              message="暂无可用伴侣"
              description="请先到账号管理中创建至少一个 AI 伴侣，再回来配置独立作息。"
            />
          )}
        </Card>

        <Tabs className="admin-workspace" activeKey={activeTab} onChange={setActiveTab}>
          <Tabs.TabPane tab="今日作息" key="today">
            <div className="admin-stacked-panels">
          <Card
            title={
              <Space>
                <CalendarOutlined />
                <span>今日状态</span>
                {statusBadge()}
              </Space>
            }
            loading={loading}
            extra={
              <Space>
                <Button
                  icon={<ThunderboltOutlined />}
                  onClick={() => triggerGenerate(false)}
                  loading={generating}
                  disabled={!selectedCompanionId || status?.generated}
                >
                  手动生成
                </Button>
                <Popconfirm
                  title="确认强制重新生成？"
                  description="这会覆盖当前伴侣今天已生成的作息表。"
                  okText="重新生成"
                  cancelText="取消"
                  onConfirm={() => triggerGenerate(true)}
                  disabled={!selectedCompanionId}
                >
                  <Button
                    danger
                    icon={<CloudSyncOutlined />}
                    loading={generating}
                    disabled={!selectedCompanionId}
                  >
                    强制重生成
                  </Button>
                </Popconfirm>
              </Space>
            }
          >
            <Row gutter={24}>
              <Col xs={24} md={6}>
                <Text type="secondary">当前伴侣</Text>
                <Paragraph style={{ marginBottom: 0, fontWeight: 500 }}>
                  {selectedCompanion
                    ? companionLabel(selectedCompanion)
                    : "未选择"}
                </Paragraph>
              </Col>
              <Col xs={24} md={6}>
                <Text type="secondary">生成日期</Text>
                <Paragraph style={{ marginBottom: 0, fontWeight: 500 }}>
                  {status?.date || "暂无"}
                </Paragraph>
              </Col>
              <Col xs={24} md={6}>
                <Text type="secondary">生成时间</Text>
                <Paragraph style={{ marginBottom: 0, fontWeight: 500 }}>
                  {fmtDatetime(status?.generated_at)}
                </Paragraph>
              </Col>
              <Col xs={24} md={6}>
                <Text type="secondary">时间段数量</Text>
                <Paragraph style={{ marginBottom: 0, fontWeight: 500 }}>
                  {status?.slot_count ?? 0} 段
                </Paragraph>
              </Col>
            </Row>

            {!today && selectedCompanionId && !loading && (
              <Alert
                type="info"
                showIcon
                message="这个伴侣今天还没有可预览的生成作息"
                description="可以等待自动窗口触发，也可以手动点击“手动生成”立即测试。"
                style={{ marginTop: 16 }}
              />
            )}
          </Card>

          {today && (
            <Card
              title={
                <Space>
                  <span>今日生成作息</span>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    生成于 {fmtDatetime(today.generated_at)}
                  </Text>
                </Space>
              }
              extra={
                <Tooltip title="绿色高亮为当前时间段">
                  <InfoCircleOutlined style={{ color: "#8c8c8c" }} />
                </Tooltip>
              }
            >
              <Table
                rowKey={(record: GeneratedScheduleSlot) =>
                  `${record.start}-${record.end}-${record.activity}`
                }
                columns={columns}
                dataSource={today.slots ?? []}
                pagination={false}
                size="middle"
                rowClassName={(record: GeneratedScheduleSlot) =>
                  isCurrentSlot(record.start, record.end)
                    ? "ant-table-row-selected"
                    : ""
                }
              />
            </Card>
          )}

            </div>
          </Tabs.TabPane>
          <Tabs.TabPane tab="生成配置" key="settings" forceRender>
          <Form form={form} layout="vertical" initialValues={DEFAULT_CONFIG} className="admin-form-panel">
            <Tabs activeKey={configTab} onChange={setConfigTab}>
              <Tabs.TabPane tab="生成规则" key="rules" forceRender>
            <Card
              title="生成规则"
              loading={loading}
              style={{ marginBottom: 16 }}
            >
              <Row gutter={16}>
                <Col xs={24} md={4}>
                  <Form.Item
                    name="enabled"
                    label="启用自动生成"
                    valuePropName="checked"
                  >
                    <Switch
                      checkedChildren="启用"
                      unCheckedChildren="禁用"
                      disabled={!selectedCompanionId}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={6}>
                  <Form.Item
                    name="timezone"
                    label="时区"
                    tooltip="留空则使用主动聊天配置或 Asia/Shanghai"
                  >
                    <Input
                      placeholder="Asia/Shanghai"
                      disabled={!selectedCompanionId}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={7}>
                  <Form.Item
                    name="generate_window_start"
                    label="生成窗口开始"
                    rules={[
                      { required: true, message: "请输入开始时间" },
                      { pattern: /^\d{2}:\d{2}$/, message: "格式 HH:MM" },
                    ]}
                  >
                    <Input
                      placeholder="00:00"
                      maxLength={5}
                      disabled={!selectedCompanionId}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={7}>
                  <Form.Item
                    name="generate_window_end"
                    label="生成窗口结束"
                    rules={[
                      { required: true, message: "请输入结束时间" },
                      { pattern: /^\d{2}:\d{2}$/, message: "格式 HH:MM" },
                    ]}
                  >
                    <Input
                      placeholder="06:00"
                      maxLength={5}
                      disabled={!selectedCompanionId}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Alert
                type="info"
                showIcon
                message="自动生成由后端 scheduler 每 60 秒检查一次"
                description="系统会按伴侣分别检查：只要该伴侣今天尚未生成且配置启用，就会生成自己独立的一份作息。"
              />
            </Card>

              </Tabs.TabPane>
              <Tabs.TabPane tab="人设注入" key="persona" forceRender>
            <Card
              title="人设注入"
              loading={loading}
              style={{ marginBottom: 16 }}
            >
              <Form.Item name="persona_name" label="人设名称">
                <Input placeholder="小馨" disabled={!selectedCompanionId} />
              </Form.Item>
              <Form.Item name="persona_desc" label="人设描述">
                <Input
                  placeholder="温柔黏人的大三外语系女生，异地恋，校园生活..."
                  disabled={!selectedCompanionId}
                />
              </Form.Item>
              <Form.Item
                name="prompt_template"
                label={
                  <Space size={4}>
                    <span>自定义提示词模板</span>
                    <Tooltip title="可用变量：{weekday_cn} {date_str} {weekday_hint} {persona_name} {persona_desc}">
                      <InfoCircleOutlined style={{ color: "#8c8c8c" }} />
                    </Tooltip>
                  </Space>
                }
              >
                <TextArea
                  rows={8}
                  disabled={!selectedCompanionId}
                  placeholder="留空则使用内置提示词模板。可用变量：{weekday_cn}、{date_str}、{weekday_hint}、{persona_name}、{persona_desc}"
                />
              </Form.Item>
            </Card>

              </Tabs.TabPane>
              <Tabs.TabPane tab="LLM 覆盖" key="llm" forceRender>
            <Card title="LLM 覆盖配置" loading={loading}>
              <Form.Item
                name="use_custom_llm"
                label="使用独立 LLM"
                valuePropName="checked"
                tooltip="关闭时复用全局 LLM 配置；开启时仅当前伴侣的作息生成使用这里的模型。"
              >
                <Switch
                  checkedChildren="独立配置"
                  unCheckedChildren="复用全局"
                  disabled={!selectedCompanionId}
                />
              </Form.Item>

              {useCustomLlm && (
                <>
                  <Divider dashed />
                  <Row gutter={16}>
                    <Col xs={24} md={8}>
                      <Form.Item name={["llm", "provider"]} label="提供商">
                        <Input
                          placeholder="openai / qwen / deepseek / siliconflow"
                          disabled={!selectedCompanionId}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={8}>
                      <Form.Item name={["llm", "model"]} label="模型">
                        <Input
                          placeholder="gpt-4o-mini"
                          disabled={!selectedCompanionId}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={8}>
                      <Form.Item name={["llm", "api_base"]} label="API 地址">
                        <Input
                          placeholder="https://api.openai.com/v1"
                          disabled={!selectedCompanionId}
                        />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Row gutter={16}>
                    <Col xs={24} md={8}>
                      <Form.Item name={["llm", "api_key"]} label="API Key">
                        <Input.Password
                          placeholder="sk-..."
                          disabled={!selectedCompanionId}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={8}>
                      <Form.Item
                        name={["llm", "temperature"]}
                        label="Temperature"
                      >
                        <InputNumber
                          min={0}
                          max={2}
                          step={0.1}
                          style={{ width: "100%" }}
                          placeholder="0.9"
                          disabled={!selectedCompanionId}
                        />
                      </Form.Item>
                    </Col>
                    <Col xs={24} md={8}>
                      <Form.Item
                        name={["llm", "max_tokens"]}
                        label="Max Tokens"
                      >
                        <InputNumber
                          min={500}
                          max={16000}
                          step={100}
                          style={{ width: "100%" }}
                          placeholder="2000"
                          disabled={!selectedCompanionId}
                        />
                      </Form.Item>
                    </Col>
                  </Row>
                </>
              )}

              {!useCustomLlm && (
                <Alert
                  type="success"
                  showIcon
                  message="当前使用全局 LLM 配置"
                  description="如果需要给某个伴侣单独使用更便宜或不同风格的模型，可以打开独立配置。"
                />
              )}
            </Card>
              </Tabs.TabPane>
            </Tabs>
          </Form>
          </Tabs.TabPane>
        </Tabs>
      </motion.div>
    </GlassPage>
  );
};

export default DailySchedulePage;
