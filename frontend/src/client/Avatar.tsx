import { useState } from 'react'
import { assetUrl } from './api'

const avatarIcons: Record<string, string> = { moon: '☾', mountain: '⛰', flower: '✿', star: '✦', leaf: '❧', cup: '♨' }

export function Avatar({ shape, name, preview }: { shape: string; name?: string; preview?: string }) {
  const asset = /^upload:([a-f0-9]{32})$/.exec(shape)?.[1]
  const source = preview ?? (asset ? assetUrl(asset) : undefined)
  const [failedSource, setFailedSource] = useState<string>()
  const showImage = source && source !== failedSource
  const icon = Object.prototype.hasOwnProperty.call(avatarIcons, shape) ? avatarIcons[shape] : undefined

  return <span className={'lt-avatar lt-avatar-' + (icon ? shape : 'initial') + (showImage ? ' lt-avatar-photo' : '')} aria-hidden="true">
    {showImage ? <img src={source} alt="" onError={() => setFailedSource(source)} /> : icon || Array.from(name?.trim() ?? '')[0] || '✦'}
  </span>
}
