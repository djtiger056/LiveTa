import React from 'react'
import { Menu } from 'antd'
import { motion } from 'framer-motion'

interface SectionMenuItem {
  key: string
  label: string
  icon?: React.ReactNode
}

interface SectionMenuProps {
  items: SectionMenuItem[]
  activeKey: string
  onSelect: (key: string) => void
}

export const SectionMenu: React.FC<SectionMenuProps> = ({ items, activeKey, onSelect }) => {
  return (
    <motion.div
      className="glass-section-menu-wrapper"
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.4, delay: 0.1 }}
      style={{ position: 'sticky', top: 24 }}
    >
      <Menu
        mode="vertical"
        selectedKeys={[activeKey]}
        items={items.map((item) => ({ key: item.key, icon: item.icon, label: item.label }))}
        onClick={({ key }) => onSelect(key)}
        className="glass-section-menu"
      />
    </motion.div>
  )
}
