import React from 'react'
import { motion } from 'framer-motion'

interface GlassPageProps {
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
}

export const GlassPage: React.FC<GlassPageProps> = ({ children, className = '', style }) => {
  return (
    <motion.div
      className={`glass-page ${className}`}
      style={style}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      {children}
    </motion.div>
  )
}
