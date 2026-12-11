import AdminPageHeader from '../components/ui/AdminPageHeader'
import React, { useEffect, useState } from "react";
import {
  Tabs, Card,
  Form,
  Switch,
  Button,
  Space,
  Row,
  Col,
  message,
  Divider,
  Table,
  Modal,
  Descriptions,
  Tag,
  Typography,
  Alert,
  Select,
  InputNumber,
} from "antd";
import {
  SaveOutlined,
  ReloadOutlined,
  ClockCircleOutlined,
} from "@ant-design/icons";
import { GlassPage, GlassCard } from "@/components/ui";
import { motion } from "framer-motion";
import api from "../services/api";

const { Text } = Typography;

type ReminderConfig = {
  enabled?: boolean;
  timezone?: string;
  auto_detect?: boolean;
  default_delay_minutes?: number;
  time_patterns?: {
    tonight?: string;
    tomorrow_morning?: string;
    tomorrow_noon?: string;
    tomorrow_evening?: string;
  };
};

type ReminderItem = {
  id: number;
  user_id: string;
  session_id: string;
  content: string;
  trigger_time: string;
  status: string;
  original_message?: string;
  time_expression?: string;
  reminder_message?: string;
  created_at: string;
  completed_at?: string;
};

const formatReminderTime = (value?: string) =>
  value ? new Date(value).toLocaleString("zh-CN") : "-";

const ReminderPage: React.FC = () => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [remindersLoading, setRemindersLoading] = useState(false);
  const [config, setConfig] = useState<ReminderConfig>({});
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [detailId, setDetailId] = useState<number | null>(null);
  const detailReminder = reminders.find((reminder) => reminder.id === detailId);

  useEffect(() => {
    loadConfig();
    loadReminders();
  }, []);

  const loadConfig = async () => {
    try {
      setLoading(true);
      const { data } = await api.get("/reminder/config");
      if (data.success) {
        setConfig(data.config || {});
        form.setFieldsValue(data.config || {});
      }
    } catch (error) {
      message.error("加载配置失败");
    } finally {
      setLoading(false);
    }
  };

  const loadReminders = async () => {
    try {
      setRemindersLoading(true);
      const { data } = await api.get("/reminder/list?limit=100");
      if (data.success) {
        setReminders(data.data || []);
      }
    } catch (error) {
      message.error("加载待办事项失败");
    } finally {
      setRemindersLoading(false);
    }
  };

  const saveConfig = async (values: any) => {
    try {
      setLoading(true);
      const { data } = await api.post("/reminder/config", values);
      if (data.success) {
        message.success("配置已保存");
        setConfig(data.config || {});
      } else {
        message.error("保存配置失败");
      }
    } catch (error) {
      message.error("保存配置失败");
    } finally {
      setLoading(false);
    }
  };

  const handleReminderAction = async (reminderId: number, action: string) => {
    try {
      const { data } = await api.post(`/reminder/${reminderId}/action`, { action });
      if (data.success) {
        message.success(data.message);
        loadReminders();
      } else {
        message.error("操作失败");
      }
    } catch (error) {
      message.error("操作失败");
    }
  };

  const columns = [
    {
      title: "内容",
      dataIndex: "content",
      key: "content",
      render: (content: string, record: ReminderItem) => (
        <div className="admin-table-stack">
          <Button
            type="link"
            className="admin-table-detail-trigger"
            aria-haspopup="dialog"
            onClick={() => setDetailId(record.id)}
          >
            {content || "查看详情"}
          </Button>
          <Text type="secondary" className="admin-table-secondary">
            触发于 {formatReminderTime(record.trigger_time)}
          </Text>
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      className: "admin-table-status",
      render: (status: string) => {
        const statusMap: Record<string, { color: string; text: string }> = {
          pending: { color: "orange", text: "待处理" },
          completed: { color: "green", text: "已完成" },
          cancelled: { color: "red", text: "已取消" },
        };
        const config = statusMap[status] || { color: "default", text: status };
        return <Tag color={config.color}>{config.text}</Tag>;
      },
    },
    {
      title: "操作",
      key: "action",
      className: "admin-table-actions",
      render: (_: unknown, record: ReminderItem) =>
        record.status === "pending" ? (
          <div className="admin-table-action-group">
            <Button size="small" onClick={() => handleReminderAction(record.id, "complete")}>
              完成
            </Button>
            <Button size="small" danger onClick={() => handleReminderAction(record.id, "cancel")}>
              取消
            </Button>
          </div>
        ) : (
          <Text type="secondary">无操作</Text>
        ),
    },
  ];

  const filteredReminders = reminders.filter((item) => {
    if (statusFilter === "all") return true;
    return item.status === statusFilter;
  });

  return (
    <GlassPage className="admin-page">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <AdminPageHeader title={<><ClockCircleOutlined /> 待办事项</>} />
        <Tabs className="admin-workspace" defaultActiveKey="list">
          <Tabs.TabPane tab="待办列表" key="list">
        <Card className="admin-list-card" title={
          <div className="admin-page-actions">
              <Select
                value={statusFilter}
                onChange={setStatusFilter}
                style={{ width: 120 }}
              >
                <Select.Option value="all">全部</Select.Option>
                <Select.Option value="pending">待处理</Select.Option>
                <Select.Option value="completed">已完成</Select.Option>
                <Select.Option value="cancelled">已取消</Select.Option>
              </Select>
              <Button
                icon={<ReloadOutlined />}
                onClick={loadReminders}
                loading={remindersLoading}
              >
                刷新
              </Button>
          </div>
        }>
          <Table
            className="admin-compact-table"
            size="small"
            tableLayout="fixed"
            columns={columns}
            dataSource={filteredReminders}
            rowKey="id"
            loading={remindersLoading}
            pagination={{
              pageSize: 10,
              showSizeChanger: true,
              showTotal: (total) => `共 ${total} 条`,
            }}
          />
        </Card>
        <Modal
          title="待办详情"
          open={Boolean(detailReminder)}
          onCancel={() => setDetailId(null)}
          footer={null}
        >
          {detailReminder && (
            <Descriptions
              className="admin-record-details"
              column={1}
              size="small"
              items={[
                { key: "content", label: "内容", children: detailReminder.content || "-" },
                { key: "id", label: "ID", children: detailReminder.id },
                { key: "user", label: "用户ID", children: detailReminder.user_id || "-" },
                {
                  key: "expression",
                  label: "时间表达式",
                  children: detailReminder.time_expression || "-",
                },
                {
                  key: "created",
                  label: "创建时间",
                  children: formatReminderTime(detailReminder.created_at),
                },
              ]}
            />
          )}
        </Modal>
          </Tabs.TabPane>
          <Tabs.TabPane tab="提醒设置" key="settings" forceRender>
            <div className="admin-form-panel">
        <Alert
          message="待办事项功能说明"
          description="AI会自动检测用户的提醒指令（如'晚点叫我起床'），创建待办事项，并在指定时间主动发送提醒消息。用户回复后，待办事项会自动标记为已完成。"
          type="info"
          showIcon
          style={{ marginBottom: "24px" }}
        />

        <Card>
          <Form
            form={form}
            layout="vertical"
            onFinish={saveConfig}
            initialValues={config}
          >
            <Row gutter={16}>
              <Col xs={24} md={8}>
                <Form.Item
                  label="启用待办事项功能"
                  name="enabled"
                  valuePropName="checked"
                >
                  <Switch />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item label="时区" name="timezone">
                  <Select>
                    <Select.Option value="Asia/Shanghai">
                      Asia/Shanghai (中国标准时间)
                    </Select.Option>
                    <Select.Option value="Asia/Tokyo">
                      Asia/Tokyo (日本标准时间)
                    </Select.Option>
                    <Select.Option value="America/New_York">
                      America/New_York (美国东部时间)
                    </Select.Option>
                    <Select.Option value="Europe/London">
                      Europe/London (格林威治标准时间)
                    </Select.Option>
                    <Select.Option value="UTC">UTC (协调世界时)</Select.Option>
                  </Select>
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item
                  label="自动检测意图"
                  name="auto_detect"
                  valuePropName="checked"
                  tooltip="启用后，AI会自动检测用户消息中的待办事项意图"
                >
                  <Switch />
                </Form.Item>
              </Col>
            </Row>

            <Row gutter={16}>
              <Col xs={24} md={12}>
                <Form.Item
                  label="默认延迟时间（分钟）"
                  name="default_delay_minutes"
                  tooltip="当无法识别明确时间时，默认延迟的分钟数"
                >
                  <InputNumber min={1} max={1440} style={{ width: "100%" }} />
                </Form.Item>
              </Col>
            </Row>

            <Form.Item>
              <Space>
                <Button
                  type="primary"
                  htmlType="submit"
                  icon={<SaveOutlined />}
                  loading={loading}
                >
                  保存配置
                </Button>
                <Button icon={<ReloadOutlined />} onClick={loadConfig}>
                  重新加载
                </Button>
              </Space>
            </Form.Item>
          </Form>
        </Card>
            </div>
          </Tabs.TabPane>
        </Tabs>
      </motion.div>
    </GlassPage>
  );
};

export default ReminderPage;
