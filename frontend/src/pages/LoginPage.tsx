import React, { useState } from 'react'
import { Button, Form, Input, Typography, message, Modal } from 'antd'
import { LockOutlined, UserOutlined, QuestionCircleOutlined } from '@ant-design/icons'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useAuth } from '../contexts/AuthContext'

const { Title, Text } = Typography

const LoginPage: React.FC = () => {
  const [loading, setLoading] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const { verify } = useAuth()
  const from = (location.state as any)?.from?.pathname || '/settings'

  const handleVerify = async (values: { username: string; password: string }) => {
    setLoading(true)
    try {
      await verify(values.username, values.password)
      message.success('身份验证通过')
      navigate(from, { replace: true })
    } catch (error: any) {
      message.error(error.response?.data?.detail || '身份验证失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-root">
      {/* 背景层 */}
      <div className="login-bg-image" aria-hidden="true" />
      <div className="login-bg-overlay" aria-hidden="true" />
      <div className="login-particles" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, i) => (
          <span key={i} className={`particle particle-${i}`} />
        ))}
      </div>

      {/* 内容层 */}
      <div className="login-content">
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: 'easeOut' }}
        >
          <div className="login-card">
            {/* Logo 与标题 */}
            <div className="login-header">
              <motion.div
                className="login-logo-ring"
                animate={{ scale: [1, 1.05, 1] }}
                transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
              >
                <img src="/liveta-logo.png" alt="LiveTa" className="login-logo" />
              </motion.div>
              <Title level={2} className="login-title">
                LiveTa 管理控制台
              </Title>
              <Text className="login-subtitle">欢迎回来，请验证您的管理凭据</Text>
            </div>

            <Form layout="vertical" size="large" onFinish={handleVerify} autoComplete="off">
              <Form.Item
                name="username"
                label="账号"
                rules={[{ required: true, message: '请输入账号' }]}
                className="login-form-item"
              >
                <Input
                  prefix={<UserOutlined />}
                  placeholder="请输入账号"
                  autoComplete="username"
                  className="login-input"
                />
              </Form.Item>
              <Form.Item
                name="password"
                label="密码"
                rules={[{ required: true, message: '请输入密码' }]}
                className="login-form-item"
              >
                <Input.Password
                  prefix={<LockOutlined />}
                  placeholder="请输入密码"
                  autoComplete="current-password"
                  className="login-input"
                />
              </Form.Item>
              <Button
                type="primary"
                htmlType="submit"
                loading={loading}
                block
                className="login-button"
              >
                验证身份
              </Button>
            </Form>

            <div className="login-help">
              <button type="button" className="login-help-link" onClick={() => setHelpOpen(true)}>
                <QuestionCircleOutlined />
                首次登录？查看默认密码与修改方法
              </button>
            </div>
          </div>
        </motion.div>
      </div>

      {/* 帮助弹窗 */}
      <Modal
        title="首次登录帮助"
        open={helpOpen}
        onCancel={() => setHelpOpen(false)}
        footer={null}
        className="login-help-modal"
      >
        <div className="login-help-body">
          <h4>默认账号密码</h4>
          <p>
            首次部署或重置后，请使用以下默认凭据登录：
          </p>
          <div className="login-help-code">
            账号：admin
            <br />
            密码：admin
          </div>

          <h4>如何修改默认密码</h4>
          <p>
            密码信息保存在项目根目录的 <code>config.yaml</code> 文件中，按以下步骤修改：
          </p>
          <ol>
            <li>
              打开项目根目录下的 <code>config.yaml</code>。
            </li>
            <li>
              找到 <code>auth.ui_auth</code> 节点：
              <div className="login-help-code">
                auth:
                <br />
                &nbsp;&nbsp;ui_auth:
                <br />
                &nbsp;&nbsp;&nbsp;&nbsp;enabled: true
                <br />
                &nbsp;&nbsp;&nbsp;&nbsp;username: admin
                <br />
                &nbsp;&nbsp;&nbsp;&nbsp;password: admin
              </div>
            </li>
            <li>
              将 <code>username</code> 和 <code>password</code> 修改为你想要的新值。
            </li>
            <li>保存文件并重启后端服务，新密码即生效。</li>
          </ol>

          <h4>安全提示</h4>
          <p>
            如果该界面部署在公网，请务必在首次登录后立即修改默认密码，避免使用 admin/admin
            等弱口令。
          </p>
        </div>
      </Modal>
    </div>
  )
}

export default LoginPage
