import type { ReactNode } from 'react'

interface AdminPageHeaderProps {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  sticky?: boolean
}

export default function AdminPageHeader({ title, description, actions, sticky }: AdminPageHeaderProps) {
  return (
    <header className={sticky ? 'admin-page-header admin-sticky-actions' : 'admin-page-header'}>
      <div className="admin-page-heading">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="admin-page-actions">{actions}</div>}
    </header>
  )
}
