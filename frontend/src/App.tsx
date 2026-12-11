import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import ClientApp from './client/ClientApp'

const AdminApp = lazy(() => import('./AdminApp'))

export default function App() {
  return <BrowserRouter>
    <Routes>
      <Route path="/app/*" element={<ClientApp />} />
      <Route path="/*" element={<Suspense fallback={<p role="status">正在加载管理界面…</p>}><AdminApp /></Suspense>} />
    </Routes>
  </BrowserRouter>
}
