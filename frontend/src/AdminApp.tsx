import React from 'react'
import { Routes, Route, Navigate, matchPath, useNavigate, useLocation } from 'react-router-dom'
import { Layout, Menu, Dropdown, Button, Grid } from 'antd'
import {
  MessageOutlined,
  SettingOutlined,
  UserOutlined,
  SoundOutlined,
  PictureOutlined,
  VideoCameraOutlined,
  DatabaseOutlined,
  EyeOutlined,
  SmileOutlined,
  ClockCircleOutlined,
  ScheduleOutlined,
  ToolOutlined,
  LogoutOutlined,
  DashboardOutlined,
  RocketOutlined,
  BookOutlined,
  HighlightOutlined,
} from '@ant-design/icons'
import UserSettingsPage from './pages/UserSettingsPage'
import PersonalityPage from './pages/PersonalityPage'
import TTSConfigPage from './pages/TTSConfigPage.tsx'
import ImageGenPage from './pages/ImageGenPage'
import VideoGenPage from './pages/VideoGenPage'
import MemoryPage from './pages/MemoryPage'
import VisionPage from './pages/VisionPage'
import PromptEnhancerPage from './pages/PromptEnhancerPage'
import DailySchedulePage from './pages/DailySchedulePage'
import EmotePage from './pages/EmotePage'
import ReminderPage from './pages/ReminderPage'
import CerebellumPage from './pages/CerebellumPage'
import AgentDelegatePage from './pages/AgentDelegatePage'
import AdminUsersPage from './pages/AdminUsersPage'
import LoginPage from './pages/LoginPage'
import AdminGlobalConfigPage from './pages/AdminGlobalConfigPage'
import RoleplayModePage from './pages/RoleplayModePage'
import AccountsPage from './pages/AccountsPage'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import './pages/admin-page.css'

const { Sider, Content } = Layout

// 主应用布局组件
const MainLayout: React.FC = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout, isAdmin } = useAuth()
  const isSettings = Boolean(matchPath('/settings', location.pathname))
  const isAccounts = Boolean(matchPath('/accounts', location.pathname))
  const isPersonality = Boolean(matchPath('/personality', location.pathname))
  const layoutClass = isSettings ? 'settings-layout' : isAccounts ? 'accounts-layout' : isPersonality ? 'personality-layout' : 'admin-feature-layout'
  const screens = Grid.useBreakpoint()
  const accountName = user?.nickname || user?.username || '当前账号'

  const userMenuItems = [
    {
      key: '/settings',
      icon: <SettingOutlined />,
      label: '系统配置',
    },
    {
      key: '/accounts',
      icon: <ToolOutlined />,
      label: '账号管理',
    },
    {
      key: '/personality',
      icon: <UserOutlined />,
      label: '人格设定',
    },
    {
      key: '/roleplay-mode',
      icon: <BookOutlined />,
      label: '情景模式',
    },
    {
      key: '/tts',
      icon: <SoundOutlined />,
      label: 'TTS配置',
    },
    {
      key: '/image-gen',
      icon: <PictureOutlined />,
      label: '图像生成',
    },
    {
      key: '/video-gen',
      icon: <VideoCameraOutlined />,
      label: '视频生成',
    },
    {
      key: '/prompt-enhancer',
      icon: <HighlightOutlined />,
      label: '提示词增强',
    },
    {
      key: '/emotes',
      icon: <SmileOutlined />,
      label: '表情包管理',
    },
    {
      key: '/daily-schedule',
      icon: <ScheduleOutlined />,
      label: '作息生成',
    },
    {
      key: '/memory',
      icon: <DatabaseOutlined />,
      label: '记忆管理',
    },
    {
      key: '/vision',
      icon: <EyeOutlined />,
      label: '视觉识别',
    },
    {
      key: '/reminder',
      icon: <ClockCircleOutlined />,
      label: '待办事项',
    },
    {
      key: '/cerebellum',
      icon: <DashboardOutlined />,
      label: '情绪系统',
    },
    {
      key: '/agent-delegate',
      icon: <RocketOutlined />,
      label: 'Agent委派',
    },
  ]

  const menuItems = [
    ...userMenuItems,
    ...(isAdmin ? [
      { key: '/admin/global-config', icon: <SettingOutlined />, label: '全局默认配置' },
      { key: '/admin/users', icon: <UserOutlined />, label: '多用户管理' },
    ] : []),
    { key: '/app/chat', icon: <MessageOutlined />, label: '打开 Web 客户端' },
  ]

  const handleMenuClick = ({ key }: { key: string }) => {
    if (key !== 'admin-divider' && key !== 'admin-group') {
      navigate(key)
    }
  }

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  // 用户下拉菜单
  const userDropdownItems = [
    {
      key: 'profile',
      icon: <UserOutlined />,
      label: accountName,
      disabled: true,
    },
    {
      type: 'divider' as const,
    },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: '退出登录',
      onClick: handleLogout,
    },
  ]

  return (
    <Layout className={layoutClass}>
      <Sider
        theme="dark"
        width={200}
        collapsed={screens.md === false}
        collapsedWidth={56}
        className="glass-sider"
      >
        <div className="logo">
          <img src="/liveta-logo.png" alt="LiveTa" className="logo-img" />
          <span>LiveTa</span>
        </div>
        <nav className="admin-navigation" aria-label="管理导航">
          <Menu
            theme="dark"
            mode="inline"
            selectedKeys={[location.pathname]}
            items={menuItems}
            onClick={handleMenuClick}
          />
        </nav>
        <div className="admin-account">
          <Dropdown menu={{ items: userDropdownItems }} placement="topLeft" trigger={['click']}>
            <Button
              type="text"
              icon={<UserOutlined />}
              className="admin-account-trigger"
              aria-label={`账号菜单 · ${accountName}`}
            >
              <span className="admin-account-name">{accountName}</span>
            </Button>
          </Dropdown>
        </div>
      </Sider>
      <Layout className="site-layout">
        <Content>
          <Routes>
            <Route path="/" element={<Navigate to="/settings" replace />} />
            <Route path="/chat" element={<Navigate to="/settings" replace />} />
            <Route path="/settings" element={<UserSettingsPage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/personality" element={<PersonalityPage />} />
            <Route path="/roleplay-mode" element={<RoleplayModePage />} />
            <Route path="/tts" element={<TTSConfigPage />} />
            <Route path="/image-gen" element={<ImageGenPage />} />
            <Route path="/video-gen" element={<VideoGenPage />} />
            <Route path="/prompt-enhancer" element={<PromptEnhancerPage />} />
            <Route path="/emotes" element={<EmotePage />} />
            <Route path="/daily-schedule" element={<DailySchedulePage />} />
            <Route path="/memory" element={<MemoryPage />} />
            <Route path="/vision" element={<VisionPage />} />
            <Route path="/reminder" element={<ReminderPage />} />
            <Route path="/cerebellum" element={<CerebellumPage />} />
            <Route path="/agent-delegate" element={<AgentDelegatePage />} />
            <Route path="/admin/web-client" element={<Navigate to="/settings" replace />} />
            <Route path="/admin/global-config" element={
              <ProtectedRoute requireAdmin>
                <AdminGlobalConfigPage />
              </ProtectedRoute>
            } />
            <Route path="/admin/users" element={
              <ProtectedRoute requireAdmin>
                <AdminUsersPage />
              </ProtectedRoute>
            } />
          </Routes>
        </Content>
      </Layout>
    </Layout>
  )
}

// 应用根组件
const AdminApp: React.FC = () => {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/*" element={
        <ProtectedRoute>
          <MainLayout />
        </ProtectedRoute>
      } />
    </Routes>
  )
}

export default function AdminRoot() {
  return <AuthProvider><AdminApp /></AuthProvider>
}
