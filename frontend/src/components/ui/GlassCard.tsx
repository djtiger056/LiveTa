import React from 'react'
import { Card, CardProps } from 'antd'
import { motion } from 'framer-motion'

interface GlassCardProps {
  title?: React.ReactNode
  extra?: React.ReactNode
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
  hover?: boolean
  delay?: number
  size?: 'default' | 'small'
  loading?: boolean
  styles?: CardProps['styles']
}

export const GlassCard: React.FC<GlassCardProps> = ({
  title,
  extra,
  children,
  className = '',
  style,
  hover = true,
  delay = 0,
  size,
  loading,
  styles: cardStyles,
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay, ease: 'easeOut' }}
      whileHover={
        hover
          ? { y: -4, transition: { duration: 0.2 } }
          : undefined
      }
      style={{ marginBottom: 24, ...style }}
    >
      <Card
        title={title}
        extra={extra}
        size={size}
        loading={loading}
        className={`glass-card ${className}`}
        styles={{
          header: { fontWeight: 600 },
          ...cardStyles,
        }}
      >
        {children}
      </Card>
    </motion.div>
  )
}
