import React from 'react'
import ReactDOM from 'react-dom/client'
import { ConfigProvider, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import App from './App'
import RuntimeGuard from './components/RuntimeGuard'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#22d3ee',
          colorInfo: '#22d3ee',
          borderRadius: 10,
          colorBgBase: '#0b0f1a',
          colorTextBase: '#f1f5f9',
        },
      }}
    >
      <RuntimeGuard>
        <App />
      </RuntimeGuard>
    </ConfigProvider>
  </React.StrictMode>,
)
