import { useEffect, useState } from 'react'
import { UploadOutlined } from '@ant-design/icons'
import { Avatar } from './Avatar'

const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
const maxImageBytes = 5 * 1024 * 1024

export function RoleAvatarPicker({
  file, onChange, shape = 'initial', name, disabled, label = '角色头像', onRemove, onRestore,
}: {
  file: File | null
  onChange: (file: File | null) => void
  shape?: string
  name?: string
  disabled: boolean
  label?: string
  onRemove?: () => void
  onRestore?: () => void
}) {
  const [preview, setPreview] = useState<string>()
  const [error, setError] = useState('')

  useEffect(() => {
    if (!file) {
      setPreview(undefined)
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  function choose(next: File) {
    setError('')
    if ((next.type && !imageTypes.includes(next.type)) || next.size === 0) {
      setError('请选择有效的 JPG、PNG 或 WebP 图片。')
    } else if (next.size > maxImageBytes) {
      setError('头像图片最大为 5 MB。')
    } else {
      onChange(next)
    }
  }

  return <fieldset className="lt-avatar-picker" disabled={disabled}>
    <legend>{label}<span className="lt-muted">（选填）</span></legend>
    <div className="lt-avatar-picker-row">
      <Avatar shape={shape} name={name} preview={file ? preview : undefined} />
      <div className="lt-avatar-picker-info">
        <div className="lt-avatar-picker-actions">
          <label className="lt-avatar-picker-file">
            <input type="file" aria-label="选择头像图片" accept={imageTypes.join(',')} onChange={event => {
              const next = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (next) choose(next)
            }} />
            <span><UploadOutlined aria-hidden="true" /> {file || shape.startsWith('upload:') ? '更换图片' : '选择图片'}</span>
          </label>
          {file && <button type="button" onClick={() => { setError(''); onChange(null) }}>撤销选择</button>}
          {!file && onRemove && <button type="button" onClick={() => { setError(''); onRemove() }}>移除头像</button>}
          {!file && onRestore && <button type="button" onClick={() => { setError(''); onRestore() }}>撤销移除</button>}
        </div>
        <p className="lt-muted" title={file?.name}>{file?.name ?? 'JPG、PNG 或 WebP，最大 5 MB'}</p>
      </div>
    </div>
    {error && <p className="lt-error" role="alert">{error}</p>}
  </fieldset>
}
