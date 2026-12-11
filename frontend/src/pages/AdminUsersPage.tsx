import AdminPageHeader from '../components/ui/AdminPageHeader'
import React, { useEffect, useMemo, useState } from "react";
import {
  Card,
  Input,
  Button,
  Table,
  Space,
  message,
  Typography,
  Modal,
  Form,
  Tabs,
  Row,
  Col,
  Select,
  Switch,
  Divider,
  Alert,
  Tag,
  Tooltip,
  Popconfirm,
  Descriptions,
  Badge,
  Transfer,
  Empty,
} from "antd";
import {
  SaveOutlined,
  ReloadOutlined,
  EyeOutlined,
  PlusOutlined,
  DeleteOutlined,
  CopyOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  SafetyOutlined,
  UserDeleteOutlined,
} from "@ant-design/icons";
import api from "@/services/api";
import { GlassPage, GlassCard } from "@/components/ui";
import { motion } from "framer-motion";

const { Text } = Typography;
const { TextArea } = Input;
const { Option } = Select;

type AdminUserSummary = {
  id: number;
  username: string;
  nickname?: string;
  qq_user_id?: string;
  linyu_user_id?: string;
  is_active: number;
  is_admin: number;
  created_at: string;
};

type AccessControlConfig = {
  enabled: boolean;
  mode: string;
  whitelist: string[];
  blacklist: string[];
  deny_message: string;
};

const AdminUsersPage: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [selectedUser, setSelectedUser] = useState<AdminUserSummary | null>(
    null,
  );
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [configLoading, setConfigLoading] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewData, setPreviewData] = useState<any>(null);
  const [activeTab, setActiveTab] = useState("users");
  const [configTab, setConfigTab] = useState("llm");
  const [addUserModalOpen, setAddUserModalOpen] = useState(false);
  const [addUserForm] = Form.useForm();
  const [configForm] = Form.useForm();

  // 白黑名单相关状态
  const [accessControl, setAccessControl] = useState<AccessControlConfig>({
    enabled: false,
    mode: "disabled",
    whitelist: [],
    blacklist: [],
    deny_message: "抱歉，你没有权限使用此机器人。",
  });
  const [accessControlLoading, setAccessControlLoading] = useState(false);
  const [linyuSessions, setLinyuSessions] = useState<Record<string, any>>({});

  const loadUsers = async () => {
    setLoading(true);
    try {
      const resp = await api.get("/admin/users", {
        params: { limit: 200, skip: 0 },
      });
      setUsers(resp.data.users || []);
    } catch (e: any) {
      message.error(e.response?.data?.detail || "加载用户列表失败");
    } finally {
      setLoading(false);
    }
  };

  const loadAccessControl = async () => {
    setAccessControlLoading(true);
    try {
      const resp = await api.get("/access-control");
      setAccessControl(resp.data);
    } catch (e: any) {
      message.error(e.response?.data?.detail || "加载访问控制配置失败");
    } finally {
      setAccessControlLoading(false);
    }
  };

  const loadLinyuSessions = async () => {
    try {
      const resp = await api.get("/admin/linyu-sessions");
      setLinyuSessions(resp.data.sessions || {});
    } catch (e: any) {
      message.error(e.response?.data?.detail || "加载 Linyu 会话状态失败");
    }
  };

  const getLinyuSessionEntry = (
    user: AdminUserSummary,
  ): [string, any] | null => {
    const legacyKey = String(user.id);
    if (linyuSessions[legacyKey]) {
      return [legacyKey, linyuSessions[legacyKey]];
    }

    const linyuUserId = String(user.linyu_user_id || "").trim();
    if (!linyuUserId) {
      return null;
    }

    const matched = Object.entries(linyuSessions).find(([, session]) => {
      const allowedUserIds = Array.isArray(session?.allowed_user_ids)
        ? session.allowed_user_ids
        : [];
      if (
        allowedUserIds
          .map((item: any) => String(item).trim())
          .includes(linyuUserId)
      ) {
        return true;
      }
      const boundAccounts = Array.isArray(session?.bound_accounts)
        ? session.bound_accounts
        : [];
      return boundAccounts.some(
        (account: any) =>
          String(account?.remote_user_id || "").trim() === linyuUserId,
      );
    });
    return matched || null;
  };

  const refreshLinyuSession = async (ownerId?: string) => {
    try {
      if (ownerId) {
        await api.post(
          `/admin/linyu-sessions/${encodeURIComponent(ownerId)}/refresh`,
        );
      } else {
        await api.post("/admin/linyu-sessions/refresh");
      }
      message.success(
        ownerId
          ? `已提交 ${ownerId} 的 Linyu 会话热重载`
          : "已提交全部 Linyu 会话热重载",
      );
      window.setTimeout(() => {
        loadLinyuSessions();
      }, 1200);
    } catch (e: any) {
      message.error(e.response?.data?.detail || "提交 Linyu 热重载失败");
    }
  };

  const updateAccessControl = async (values: Partial<AccessControlConfig>) => {
    setAccessControlLoading(true);
    try {
      await api.put("/access-control", { ...accessControl, ...values });
      message.success("访问控制配置已更新");
      loadAccessControl();
    } catch (e: any) {
      message.error(e.response?.data?.detail || "更新失败");
    } finally {
      setAccessControlLoading(false);
    }
  };

  const openConfigEditor = async (user: AdminUserSummary) => {
    setSelectedUser(user);
    setConfigModalOpen(true);
    setConfigLoading(true);
    setConfigTab("llm");
    try {
      const key = user.qq_user_id || String(user.id);
      const resp = await api.get(
        `/admin/users/${encodeURIComponent(key)}/config`,
        {
          params: { merged: false },
        },
      );
      const overrides = resp.data.overrides || {};
      configForm.setFieldsValue(overrides);
    } catch (e: any) {
      message.error(e.response?.data?.detail || "加载用户配置失败");
      configForm.setFieldsValue({});
    } finally {
      setConfigLoading(false);
    }
  };

  const previewMergedConfig = async (user: AdminUserSummary) => {
    setSelectedUser(user);
    setPreviewModalOpen(true);
    setConfigLoading(true);
    try {
      const key = user.qq_user_id || String(user.id);
      const resp = await api.get(
        `/admin/users/${encodeURIComponent(key)}/config`,
        {
          params: { merged: true },
        },
      );
      setPreviewData(resp.data.merged || {});
    } catch (e: any) {
      message.error(e.response?.data?.detail || "加载配置失败");
      setPreviewData({});
    } finally {
      setConfigLoading(false);
    }
  };

  const saveUserConfig = async () => {
    if (!selectedUser) return;

    try {
      const values = await configForm.validateFields();
      setConfigLoading(true);
      const key = selectedUser.qq_user_id || String(selectedUser.id);
      await api.put(`/admin/users/${encodeURIComponent(key)}/config`, values);
      message.success("配置已保存");
      setConfigModalOpen(false);
    } catch (e: any) {
      if (e.errorFields) {
        message.error("表单验证失败，请检查输入");
      } else {
        message.error(e.response?.data?.detail || "保存失败");
      }
    } finally {
      setConfigLoading(false);
    }
  };

  const handleAddUser = async () => {
    try {
      const values = await addUserForm.validateFields();
      setConfigLoading(true);
      await api.post("/admin/users/qq/upsert", values);
      message.success("用户添加成功");
      setAddUserModalOpen(false);
      addUserForm.resetFields();
      loadUsers();
    } catch (e: any) {
      if (e.errorFields) {
        message.error("表单验证失败");
      } else {
        message.error(e.response?.data?.detail || "添加失败");
      }
    } finally {
      setConfigLoading(false);
    }
  };

  const handleDeleteUser = async (user: AdminUserSummary) => {
    try {
      const key = user.qq_user_id || String(user.id);
      await api.delete(`/admin/users/${encodeURIComponent(key)}`);
      setDetailId((currentId) => (currentId === user.id ? null : currentId));
      message.success(`用户 ${user.nickname || user.username} 已删除`);
      loadUsers();
    } catch (e: any) {
      message.error(e.response?.data?.detail || "删除失败");
    }
  };

  const resetConfigSection = (section: string) => {
    Modal.confirm({
      title: "确认重置",
      content: `确定要重置该用户的【${section}】配置吗？重置后将使用全局默认配置。`,
      okText: "确认",
      cancelText: "取消",
      onOk: () => {
        const currentValue = configForm.getFieldsValue();
        const newValue = { ...currentValue };
        newValue[section] = undefined;
        configForm.setFieldsValue(newValue);
        message.success(`${section} 配置已重置`);
      },
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    message.success("已复制到剪贴板");
  };

  // 获取所有用户的QQ号列表用于Transfer组件
  const allUserQQIds = useMemo(() => {
    return users
      .filter((u) => u.qq_user_id)
      .map((u) => ({
        key: u.qq_user_id!,
        title: `${u.qq_user_id} (${u.nickname || u.username})`,
      }));
  }, [users]);

  useEffect(() => {
    loadUsers();
    loadLinyuSessions();
  }, []);

  const handleTabChange = (key: string) => {
    setActiveTab(key);
    if (key === "access_control" && !accessControlLoading) {
      loadAccessControl();
    }
  };

  const detailUser = users.find((user) => user.id === detailId);
  const detailSessionEntry = detailUser ? getLinyuSessionEntry(detailUser) : null;
  const detailSession = detailSessionEntry?.[1];
  const detailBoundAccounts = Array.isArray(detailSession?.bound_accounts)
    ? detailSession.bound_accounts
        .map((item: any) => item.display_name || item.account_name || item.remote_user_id)
        .join("、")
    : "";

  return (
    <GlassPage className="admin-page">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <AdminPageHeader title="多用户配置管理" actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAddUserModalOpen(true)}>
            添加QQ用户
          </Button>
        } />

        <Tabs
          className="admin-workspace"
          activeKey={activeTab}
          onChange={handleTabChange}
          items={[
            {
              key: "users",
              label: "用户列表",
              children: (
                <Card className="admin-list-card" title={
                  <div className="admin-page-actions">
                    <Button loading={loading} onClick={loadUsers}>刷新用户列表</Button>
                    <Button onClick={loadLinyuSessions}>刷新 Linyu 状态</Button>
                    <Button onClick={() => refreshLinyuSession()}>热重载全部 Linyu 会话</Button>
                  </div>
                }>
                  <Table
                    className="admin-compact-table"
                    size="small"
                    tableLayout="fixed"
                    rowKey="id"
                    loading={loading}
                    dataSource={users}
                    columns={[
                      {
                        title: "用户",
                        key: "user",
                        render: (_: unknown, record: AdminUserSummary) => (
                          <div className="admin-table-stack">
                            <Button
                              type="link"
                              className="admin-table-detail-trigger"
                              aria-haspopup="dialog"
                              onClick={() => setDetailId(record.id)}
                            >
                              {record.nickname || record.username}
                            </Button>
                            <Text type="secondary" className="admin-table-secondary">
                              {record.qq_user_id ? `QQ ${record.qq_user_id}` : "未绑定 QQ"}
                            </Text>
                          </div>
                        ),
                      },
                      {
                        title: "状态",
                        key: "status",
                        className: "admin-table-status",
                        render: (_: unknown, record: AdminUserSummary) => {
                          const session = getLinyuSessionEntry(record)?.[1];
                          const sessionStatus = session?.connected
                            ? { status: "success", text: "已连接" } as const
                            : session?.running
                              ? { status: "processing", text: "启动中" } as const
                              : { status: "default", text: session ? "未连接" : "未启用" } as const;
                          return (
                            <div className="admin-table-stack">
                              <Badge
                                status={record.is_active ? "success" : "error"}
                                text={record.is_active ? "启用" : "禁用"}
                              />
                              {record.is_admin ? <Tag color="red">管理员</Tag> : null}
                              <Badge
                                className="admin-table-session-badge"
                                status={sessionStatus.status}
                                text={<>Linyu <span>{sessionStatus.text}</span></>}
                              />
                            </div>
                          );
                        },
                      },
                      {
                        title: "操作",
                        key: "action",
                        className: "admin-table-actions",
                        render: (_: unknown, record: AdminUserSummary) => (
                          <Button
                            type="primary"
                            size="small"
                            onClick={() => openConfigEditor(record)}
                          >
                            编辑配置
                          </Button>
                        ),
                      },
                    ]}
                    pagination={{ pageSize: 20 }}
                  />
                </Card>
                ),
              },
              {
                key: "access_control",
                label: "白黑名单",
                icon: <SafetyOutlined />,
                children: (
                  <Card className="admin-form-panel">
                    <Alert
                      message="访问控制说明"
                      description={
                        <div>
                          <p>
                            • <strong>白名单模式</strong>
                            ：只有白名单中的用户可以使用机器人
                          </p>
                          <p>
                            • <strong>黑名单模式</strong>
                            ：黑名单中的用户将被拒绝访问
                          </p>
                          <p>
                            • <strong>关闭模式</strong>
                            ：所有用户都可以使用机器人
                          </p>
                        </div>
                      }
                      type="info"
                      showIcon
                      style={{ marginBottom: 16 }}
                    />

                    <Form layout="vertical" initialValues={accessControl}>
                      <Row gutter={16}>
                        <Col xs={24} md={8}>
                          <Form.Item label="启用访问控制">
                            <Switch
                              checked={accessControl.enabled}
                              onChange={(checked) =>
                                updateAccessControl({ enabled: checked })
                              }
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={8}>
                          <Form.Item label="控制模式">
                            <Select
                              value={accessControl.mode}
                              onChange={(value) =>
                                updateAccessControl({ mode: value })
                              }
                              disabled={!accessControl.enabled}
                              style={{ width: "100%" }}
                            >
                              <Option value="disabled">
                                关闭（所有人可用）
                              </Option>
                              <Option value="whitelist">
                                白名单（仅白名单用户可用）
                              </Option>
                              <Option value="blacklist">
                                黑名单（黑名单用户不可用）
                              </Option>
                            </Select>
                          </Form.Item>
                        </Col>
                      </Row>

                      <Divider titlePlacement="left">白名单管理</Divider>
                      <Form.Item label="白名单用户">
                        <Transfer
                          dataSource={allUserQQIds}
                          titles={["所有用户", "白名单"]}
                          targetKeys={accessControl.whitelist}
                          onChange={(targetKeys) =>
                            updateAccessControl({
                              whitelist: targetKeys as string[],
                            })
                          }
                          render={(item) => item.title}
                          oneWay={false}
                          style={{ marginBottom: 16 }}
                          disabled={
                            !accessControl.enabled ||
                            accessControl.mode !== "whitelist"
                          }
                        />
                        <div style={{ marginTop: 8 }}>
                          <Input.Search
                            placeholder="直接输入QQ号添加到白名单"
                            enterButton="添加"
                            size="small"
                            style={{ width: 280 }}
                            onSearch={(qq) => {
                              if (qq && !accessControl.whitelist.includes(qq)) {
                                updateAccessControl({
                                  whitelist: [...accessControl.whitelist, qq],
                                });
                              }
                            }}
                            disabled={
                              !accessControl.enabled ||
                              accessControl.mode !== "whitelist"
                            }
                          />
                        </div>
                      </Form.Item>

                      <Divider titlePlacement="left">黑名单管理</Divider>
                      <Form.Item label="黑名单用户">
                        <Transfer
                          dataSource={allUserQQIds}
                          titles={["所有用户", "黑名单"]}
                          targetKeys={accessControl.blacklist}
                          onChange={(targetKeys) =>
                            updateAccessControl({
                              blacklist: targetKeys as string[],
                            })
                          }
                          render={(item) => item.title}
                          oneWay={false}
                          disabled={
                            !accessControl.enabled ||
                            accessControl.mode !== "blacklist"
                          }
                        />
                        <div style={{ marginTop: 8 }}>
                          <Input.Search
                            placeholder="直接输入QQ号添加到黑名单"
                            enterButton="添加"
                            size="small"
                            style={{ width: 280 }}
                            onSearch={(qq) => {
                              if (qq && !accessControl.blacklist.includes(qq)) {
                                updateAccessControl({
                                  blacklist: [...accessControl.blacklist, qq],
                                });
                              }
                            }}
                            disabled={
                              !accessControl.enabled ||
                              accessControl.mode !== "blacklist"
                            }
                          />
                        </div>
                      </Form.Item>

                      <Form.Item label="拒绝消息">
                        <TextArea
                          rows={2}
                          value={accessControl.deny_message}
                          onChange={(e) =>
                            updateAccessControl({
                              deny_message: e.target.value,
                            })
                          }
                          disabled={!accessControl.enabled}
                        />
                      </Form.Item>
                    </Form>
                  </Card>
                ),
              },
              {
                key: "help",
                label: "配置说明",
                children: (
                  <Card className="admin-form-panel">
                    <ul className="admin-help-list">
                      <li>每个 QQ 用户可单独覆盖配置。留空的配置项继承全局默认值。</li>
                      <li>点击“编辑配置”修改个人配置。点击用户名称打开详情，再点击“预览配置”查看合并后的结果。</li>
                      <li>在白黑名单页管理可访问机器人的 QQ 用户。</li>
                    </ul>
                  </Card>
                ),
              },
            ]}
          />

        <Modal
          title="用户详情"
          open={Boolean(detailUser)}
          onCancel={() => setDetailId(null)}
          footer={null}
        >
          {detailUser && (
            <>
              <Descriptions
                className="admin-record-details"
                column={1}
                size="small"
                items={[
                  { key: "username", label: "用户名", children: detailUser.username },
                  ...(detailUser.nickname
                    ? [{ key: "nickname", label: "昵称", children: detailUser.nickname }]
                    : []),
                  { key: "qq", label: "QQ号", children: detailUser.qq_user_id || "未绑定" },
                  { key: "id", label: "ID", children: detailUser.id },
                  {
                    key: "created",
                    label: "创建时间",
                    children: new Date(detailUser.created_at).toLocaleString("zh-CN"),
                  },
                  ...(detailSession ? [
                    {
                      key: "companion",
                      label: "绑定伴侣",
                      children: detailSession.companion_name || detailSession.companion_id || "未配置",
                    },
                    {
                      key: "linyu",
                      label: "Linyu 账号",
                      children: detailSession.ai_account_name || detailSession.login_account || "未配置",
                    },
                    {
                      key: "boundAccounts",
                      label: "绑定用户",
                      children: detailBoundAccounts || "未绑定",
                    },
                    ...(detailSession.last_error ? [{
                      key: "lastError",
                      label: "最近错误",
                      children: <Text type="danger">{detailSession.last_error}</Text>,
                    }] : []),
                  ] : []),
                ]}
              />
              <Space wrap>
                <Button
                  icon={<EyeOutlined />}
                  onClick={() => {
                    setDetailId(null);
                    previewMergedConfig(detailUser);
                  }}
                >
                  预览配置
                </Button>
                <Button
                  disabled={!detailSessionEntry}
                  onClick={() => {
                    if (detailSessionEntry) refreshLinyuSession(detailSessionEntry[0]);
                  }}
                >
                  重载 Linyu
                </Button>
                <Popconfirm
                  title="确认删除"
                  description={`确定要删除用户 ${detailUser.nickname || detailUser.username} 吗？此操作不可恢复！`}
                  onConfirm={() => handleDeleteUser(detailUser)}
                  okText="确认"
                  cancelText="取消"
                  classNames={{ container: "admin-record-confirm" }}
                >
                  <Button danger icon={<UserDeleteOutlined />}>删除</Button>
                </Popconfirm>
              </Space>
            </>
          )}
        </Modal>

        {/* 添加用户弹窗 */}
        <Modal
          title="添加QQ用户"
          open={addUserModalOpen}
          onOk={handleAddUser}
          onCancel={() => {
            setAddUserModalOpen(false);
            addUserForm.resetFields();
          }}
          confirmLoading={configLoading}
          okText="添加"
          cancelText="取消"
        >
          <Form form={addUserForm} layout="vertical">
            <Form.Item
              name="qq_user_id"
              label="QQ号"
              rules={[{ required: true, message: "请输入QQ号" }]}
            >
              <Input placeholder="请输入QQ号" />
            </Form.Item>
            <Form.Item name="nickname" label="昵称（可选）">
              <Input placeholder="请输入昵称" />
            </Form.Item>
          </Form>
        </Modal>

        {/* 配置编辑弹窗 */}
        <Modal
          title={
            <Space>
              <span>
                编辑配置：{selectedUser?.qq_user_id || selectedUser?.username}
              </span>
              <Tooltip title="预览合并后的完整配置">
                <Button
                  size="small"
                  icon={<EyeOutlined />}
                  onClick={() => previewMergedConfig(selectedUser!)}
                >
                  预览
                </Button>
              </Tooltip>
            </Space>
          }
          open={configModalOpen}
          onCancel={() => setConfigModalOpen(false)}
          onOk={saveUserConfig}
          confirmLoading={configLoading}
          width={900}
          okText="保存配置"
          cancelText="取消"
          destroyOnClose
        >
          <Alert
            message="配置说明"
            description="留空的字段将使用全局默认配置。点击右侧重置按钮可重置该模块配置。"
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
          />

          <Form form={configForm} layout="vertical" clearOnDestroy>
            <Tabs
              activeKey={configTab}
              onChange={setConfigTab}
              items={[
                {
                  key: "llm",
                  label: "LLM配置",
                  children: (
                    <div>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item name={["llm", "provider"]} label="提供商">
                            <Select placeholder="选择提供商" allowClear>
                              <Option value="openai">OpenAI</Option>
                              <Option value="siliconflow">硅基流动</Option>
                              <Option value="deepseek">DeepSeek</Option>
                              <Option value="yunwu">云舞</Option>
                              <Option value="qwen">千问（DashScope）</Option>
                            </Select>
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item name={["llm", "model"]} label="模型">
                            <Input placeholder="例如: gpt-4" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["llm", "temperature"]}
                            label="Temperature"
                          >
                            <Input
                              type="number"
                              step="0.1"
                              min={0}
                              max={2}
                              placeholder="0.7"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["llm", "max_tokens"]}
                            label="Max Tokens"
                          >
                            <Input
                              type="number"
                              min={1}
                              placeholder="2000"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item name={["llm", "api_key"]} label="API Key">
                        <Input.Password
                          placeholder="留空使用全局API Key"
                          allowClear
                        />
                      </Form.Item>
                      <Form.Item name={["llm", "base_url"]} label="Base URL">
                        <Input placeholder="留空使用全局Base URL" allowClear />
                      </Form.Item>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("llm")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
                {
                  key: "tts",
                  label: "TTS配置",
                  children: (
                    <div>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["tts", "enabled"]}
                            label="启用TTS"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item name={["tts", "voice"]} label="语音">
                            <Input placeholder="语音名称" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item name={["tts", "speed"]} label="语速">
                            <Input
                              type="number"
                              step="0.1"
                              min={0.5}
                              max={2}
                              placeholder="1.0"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item name={["tts", "pitch"]} label="音调">
                            <Input
                              type="number"
                              step={1}
                              min={-10}
                              max={10}
                              placeholder="0"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item name={["tts", "api_key"]} label="API Key">
                        <Input.Password
                          placeholder="留空使用全局API Key"
                          allowClear
                        />
                      </Form.Item>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("tts")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
                {
                  key: "image_generation",
                  label: "图像生成",
                  children: (
                    <div>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "enabled"]}
                            label="启用图像生成"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "provider"]}
                            label="主提供商"
                          >
                            <Select placeholder="选择提供商" allowClear>
                              <Option value="yunwu">云舞</Option>
                              <Option value="modelscope">魔搭社区</Option>
                              <Option value="kling_api">本地 kling-api</Option>
                              <Option value="image_api">Image API</Option>
                              <Option value="gpt_image">
                                GPT-Image 中转站
                              </Option>
                              <Option value="gpt_image_edits">
                                GPT-Image Edits
                              </Option>
                            </Select>
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "enable_fallback"]}
                            label="启用自动降级"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item noStyle shouldUpdate>
                            {({ getFieldValue }) => (
                              <Form.Item
                                name={["image_generation", "fallback_provider"]}
                                label="备用提供商"
                              >
                                <Select
                                  placeholder="主提供商失败时使用"
                                  allowClear
                                  options={[
                                    { value: "yunwu", label: "云舞" },
                                    { value: "modelscope", label: "魔搭社区" },
                                    {
                                      value: "kling_api",
                                      label: "本地 kling-api",
                                    },
                                    { value: "image_api", label: "Image API" },
                                    {
                                      value: "gpt_image",
                                      label: "GPT-Image 中转站",
                                    },
                                    {
                                      value: "gpt_image_edits",
                                      label: "GPT-Image Edits",
                                    },
                                  ].filter(
                                    (item) =>
                                      item.value !==
                                      getFieldValue([
                                        "image_generation",
                                        "provider",
                                      ]),
                                  )}
                                />
                              </Form.Item>
                            )}
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "modelscope", "api_key"]}
                            label="魔搭 API Key"
                          >
                            <Input.Password
                              placeholder="留空使用全局 API Key"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "modelscope", "model"]}
                            label="魔搭模型"
                          >
                            <Input
                              placeholder="Tongyi-MAI/Z-Image-Turbo"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "yunwu", "api_key"]}
                            label="云舞 API Key"
                          >
                            <Input.Password
                              placeholder="留空使用全局 API Key"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "yunwu", "model"]}
                            label="云舞模型"
                          >
                            <Input placeholder="jimeng-4.5" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "yunwu", "api_base"]}
                            label="云舞 API 地址"
                          >
                            <Input
                              placeholder="https://yunwu.ai/v1"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "yunwu", "timeout"]}
                            label="云舞超时（秒）"
                          >
                            <Input type="number" placeholder="120" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Divider titlePlacement="left">kling-api 配置</Divider>
                      <Alert
                        message="kling-api 说明"
                        description="这里填写 /myproject/kling-api 暴露的接口地址。若该服务开启了 SERVER_API_KEYS，这里也要填对应 x-api-key。"
                        type="info"
                        showIcon
                        style={{ marginBottom: 16 }}
                      />
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "kling_api", "api_base"]}
                            label="kling-api 地址"
                          >
                            <Input
                              placeholder="http://127.0.0.1:18080"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "kling_api", "api_key"]}
                            label="kling-api API Key"
                          >
                            <Input.Password
                              placeholder="未开启鉴权可留空"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "kling_api", "model"]}
                            label="kling-api 模型"
                          >
                            <Input placeholder="kling-v2-1" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "kling_api", "size"]}
                            label="图片尺寸"
                          >
                            <Input placeholder="1024x1024" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "kling_api", "timeout"]}
                            label="kling-api 超时（秒）"
                          >
                            <Input type="number" placeholder="180" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "kling_api",
                              "poll_interval",
                            ]}
                            label="轮询间隔（秒）"
                          >
                            <Input
                              type="number"
                              step="0.5"
                              placeholder="3"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "kling_api",
                              "transport",
                            ]}
                            label="传输模式"
                          >
                            <Input placeholder="web" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "kling_api",
                              "response_format",
                            ]}
                            label="响应格式"
                          >
                            <Input placeholder="url / b64_json" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item
                        name={["image_generation", "kling_api", "target_url"]}
                        label="目标页面地址"
                      >
                        <Input
                          placeholder="https://klingai.com/app/image/new"
                          allowClear
                        />
                      </Form.Item>
                      <Divider titlePlacement="left">Image API 配置</Divider>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "image_api", "api_base"]}
                            label="Image API 地址"
                          >
                            <Input
                              placeholder="http://127.0.0.1:18081"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "image_api", "api_key"]}
                            label="Image API Key"
                          >
                            <Input.Password
                              placeholder="未开启鉴权可留空"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "image_api", "model"]}
                            label="Image API 模型"
                          >
                            <Input
                              placeholder="doubao-seedream-4.5"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "image_api", "timeout"]}
                            label="Image API 超时（秒）"
                          >
                            <Input type="number" placeholder="120" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "image_api", "ratio"]}
                            label="Image API 比例"
                          >
                            <Input placeholder="1:1 / 9:16 / 16:9" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "image_api",
                              "resolution",
                            ]}
                            label="Image API 分辨率"
                          >
                            <Select
                              allowClear
                              options={[
                                { value: "1k", label: "1K" },
                                { value: "2k", label: "2K" },
                                { value: "4k", label: "4K" },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item
                        name={[
                          "image_generation",
                          "image_api",
                          "sample_strength",
                        ]}
                        label="Image API 图生图参考强度"
                      >
                        <Input
                          type="number"
                          step="0.1"
                          placeholder="0.5"
                          allowClear
                        />
                      </Form.Item>
                      <Divider titlePlacement="left">
                        GPT-Image 中转站配置
                      </Divider>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "gpt_image", "api_base"]}
                            label="GPT-Image 地址"
                          >
                            <Input
                              placeholder="https://your-proxy.com"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "gpt_image", "api_key"]}
                            label="GPT-Image API Key"
                          >
                            <Input.Password
                              placeholder="留空使用全局 API Key"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "gpt_image", "model"]}
                            label="GPT-Image 模型"
                          >
                            <Input placeholder="gpt-image-2" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["image_generation", "gpt_image", "timeout"]}
                            label="GPT-Image 超时（秒）"
                          >
                            <Input type="number" placeholder="180" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Divider titlePlacement="left">
                        GPT-Image Edits 配置
                      </Divider>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "gpt_image_edits",
                              "api_base",
                            ]}
                            label="Edits API 地址"
                          >
                            <Input
                              placeholder="https://jeniya.top"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "gpt_image_edits",
                              "api_key",
                            ]}
                            label="Edits API Key"
                          >
                            <Input.Password
                              placeholder="留空使用全局 API Key"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "gpt_image_edits",
                              "model",
                            ]}
                            label="Edits 模型"
                          >
                            <Input placeholder="gpt-image-2-all" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "gpt_image_edits",
                              "timeout",
                            ]}
                            label="Edits 超时（秒）"
                          >
                            <Input type="number" placeholder="180" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "gpt_image_edits",
                              "ratio",
                            ]}
                            label="Edits 图片比例"
                          >
                            <Input placeholder="1:1 / 9:16 / 16:9" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={[
                              "image_generation",
                              "gpt_image_edits",
                              "resolution",
                            ]}
                            label="Edits 分辨率"
                          >
                            <Select
                              allowClear
                              options={[
                                { value: "1k", label: "1K" },
                                { value: "2k", label: "2K" },
                                { value: "4k", label: "4K" },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Divider titlePlacement="left">触发与提示文案</Divider>
                      <Form.Item
                        name={["image_generation", "trigger_keywords"]}
                        label="触发关键词"
                      >
                        <Select
                          mode="tags"
                          placeholder="输入关键词后回车"
                          allowClear
                        />
                      </Form.Item>
                      <Form.Item
                        name={["image_generation", "generating_message"]}
                        label="生成中提示"
                      >
                        <Input
                          placeholder="🎨 正在为你生成图片，请稍候..."
                          allowClear
                        />
                      </Form.Item>
                      <Form.Item
                        name={["image_generation", "error_message"]}
                        label="失败提示"
                      >
                        <Input
                          placeholder="😢 图片生成失败：{error}"
                          allowClear
                        />
                      </Form.Item>
                      <Form.Item
                        name={["image_generation", "success_message"]}
                        label="成功提示"
                      >
                        <Input placeholder="✨ 图片已生成完成！" allowClear />
                      </Form.Item>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("image_generation")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
                {
                  key: "video_generation",
                  label: "视频生成",
                  children: (
                    <div>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["video_generation", "enabled"]}
                            label="启用视频生成"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["video_generation", "video_api", "model"]}
                            label="视频模型"
                          >
                            <Input placeholder="wan2.7-t2v" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["video_generation", "video_api", "api_base"]}
                            label="视频 API 地址"
                          >
                            <Input
                              placeholder="http://127.0.0.1:18080"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["video_generation", "video_api", "api_key"]}
                            label="视频 API Key"
                          >
                            <Input.Password
                              placeholder="未开启鉴权可留空"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Row gutter={16}>
                        <Col xs={24} md={8}>
                          <Form.Item
                            name={["video_generation", "video_api", "provider"]}
                            label="上游类型"
                          >
                            <Input
                              placeholder="qwen / doubao / jimeng"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={8}>
                          <Form.Item
                            name={["video_generation", "video_api", "ratio"]}
                            label="比例"
                          >
                            <Input placeholder="16:9" allowClear />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={8}>
                          <Form.Item
                            name={["video_generation", "video_api", "duration"]}
                            label="时长（秒）"
                          >
                            <Input type="number" placeholder="5" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item
                        name={["video_generation", "trigger_keywords"]}
                        label="触发关键词"
                      >
                        <Select
                          mode="tags"
                          placeholder="输入关键词后回车"
                          allowClear
                        />
                      </Form.Item>
                      <Form.Item
                        name={["video_generation", "prompt_instruction"]}
                        label="发给 AI 伴侣的提示词"
                      >
                        <Input.TextArea rows={4} allowClear />
                      </Form.Item>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("video_generation")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
                {
                  key: "vision",
                  label: "视觉识别",
                  children: (
                    <div>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["vision", "enabled"]}
                            label="启用视觉识别"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item name={["vision", "model"]} label="模型">
                            <Input placeholder="模型名称" allowClear />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Form.Item name={["vision", "api_key"]} label="API Key">
                        <Input.Password
                          placeholder="留空使用全局API Key"
                          allowClear
                        />
                      </Form.Item>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("vision")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
                {
                  key: "prompt_enhancer",
                  label: "提示词增强",
                  children: (
                    <div>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["prompt_enhancer", "enabled"]}
                            label="启用增强"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["prompt_enhancer", "style"]}
                            label="风格"
                          >
                            <Select placeholder="选择风格" allowClear>
                              <Option value="detailed">详细</Option>
                              <Option value="concise">简洁</Option>
                              <Option value="creative">创意</Option>
                            </Select>
                          </Form.Item>
                        </Col>
                      </Row>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("prompt_enhancer")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
                {
                  key: "emotes",
                  label: "表情包",
                  children: (
                    <div>
                      <Row gutter={16}>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["emotes", "enabled"]}
                            label="启用表情包"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item
                            name={["emotes", "probability"]}
                            label="发送概率"
                          >
                            <Input
                              type="number"
                              step={0.1}
                              min={0}
                              max={1}
                              placeholder="0.3"
                              allowClear
                            />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("emotes")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
                {
                  key: "preferences",
                  label: "其他偏好",
                  children: (
                    <div>
                      <Form.Item name={["preferences", "theme"]} label="主题">
                        <Input placeholder="主题设置" allowClear />
                      </Form.Item>
                      <Form.Item
                        name={["preferences", "language"]}
                        label="语言"
                      >
                        <Select placeholder="选择语言" allowClear>
                          <Option value="zh-CN">简体中文</Option>
                          <Option value="en-US">English</Option>
                        </Select>
                      </Form.Item>
                      <Button
                        size="small"
                        icon={<ReloadOutlined />}
                        onClick={() => resetConfigSection("preferences")}
                      >
                        重置为默认
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </Form>
        </Modal>

        {/* 预览配置弹窗 */}
        <Modal
          title={`预览配置：${selectedUser?.qq_user_id || selectedUser?.username}`}
          open={previewModalOpen}
          onCancel={() => setPreviewModalOpen(false)}
          footer={[
            <Button key="close" onClick={() => setPreviewModalOpen(false)}>
              关闭
            </Button>,
            <Button
              key="copy"
              icon={<CopyOutlined />}
              onClick={() =>
                copyToClipboard(JSON.stringify(previewData, null, 2))
              }
            >
              复制JSON
            </Button>,
          ]}
          width={900}
        >
          {configLoading ? (
            <div style={{ textAlign: "center", padding: 40 }}>加载中...</div>
          ) : (
            <pre
              style={{
                background: "var(--bg-primary)",
                padding: 16,
                borderRadius: 4,
                overflow: "auto",
                maxHeight: 500,
                fontSize: 12,
              }}
            >
              {JSON.stringify(previewData, null, 2)}
            </pre>
          )}
        </Modal>
      </motion.div>
    </GlassPage>
  );
};

export default AdminUsersPage;
