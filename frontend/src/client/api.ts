export type Account = {
  id: string; email: string; nickname: string; avatar: string
  gender: '' | 'male' | 'female' | 'other' | 'private'; birthday: string | null; signature: string
}
type ProfileInput = Pick<Account, 'nickname' | 'gender' | 'birthday' | 'signature'> & { remove_avatar?: boolean }
export type Quota = { limit: number; remaining: number; resets_at: string }
export type RoleInput = { name: string; avatar?: string; description: string; persona: string; greeting: string }
export type Role = RoleInput & { id: number; avatar: string; template_id: number | null }
export type Conversation = {
  id: number
  character_id: number
  character_name: string
  avatar: string
  title: string
  greeting: string
  archived: 0 | 1
  updated_at: string
}
export type Turn = {
  id: number; message: string; reply: string; status: 'running' | 'complete' | 'failed'; created_at: string
  attachment_id: string | null; source: 'text' | 'call' | 'proactive'
}
export type History = { turns: Turn[]; before: number | null }
export type Memory = { id: number; content: string }
export type ProactiveSettings = { conversation_id: number; enabled: boolean | 0 | 1; local_time: string; tz: string }
export type Schedule = { date: string; job: Job | null; slots: { start: string; end: string; activity: string; desc: string }[] }
export type Todo = {
  id: number; title: string; due_at: string | null; completed: 0 | 1; due: 0 | 1 | null
  reminder_at: string | null; reminder_sent_at: string | null
}
export type Feature = 'vision' | 'asr' | 'tts' | 'image' | 'video' | 'call' | 'emote' | 'schedule'
export type Capabilities = {
  enabled: Record<Feature, boolean>
  quotas: Record<Exclude<Feature, 'emote' | 'schedule'>, Pick<Quota, 'limit' | 'remaining'>>
  resets_at: string
}
export type Job = {
  id: string; kind: Exclude<Feature, 'call'>; status: 'running' | 'complete' | 'failed'
  prompt: string; asset_id: string | null; result_text: string; created_at: string
}
export type InboxItem = {
  id: number; conversation_id: number | null; kind: 'greeting' | 'reminder'; text: string
  created_at: string; read_at: string | null
}
export type InboxData = { items: InboxItem[]; unread: number }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function clientApi<T>(
  path: string, method = 'GET', body?: unknown, signal?: AbortSignal, token?: string,
): Promise<T> {
  const upload = body instanceof FormData
  const response = await fetch('/api/client' + path, {
    method, signal, credentials: 'same-origin', cache: 'no-store',
    headers: {
      'X-LiveTa-Client': '1',
      ...(body === undefined || upload ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined || upload ? body as FormData | undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const protectedRequest = path === '/auth/password' || path === '/auth/me/with-avatar' ||
      (path === '/auth/me' && method === 'PATCH') ||
      (!path.startsWith('/auth/') && !path.startsWith('/admin/'))
    if (response.status === 401 && protectedRequest) window.dispatchEvent(new Event('liveta:session-expired'))
    const data = await response.json().catch(() => null)
    const detail = typeof data?.detail === 'string' && data.detail !== 'Not Found' ? data.detail : null
    throw new ApiError(response.status, detail ?? '服务暂时无法处理请求，请重试。')
  }
  return response.status === 204 ? undefined as T : response.json()
}

export function startConversation(roleId: number) {
  return clientApi<Conversation>('/conversations', 'POST', { character_id: roleId })
}

export function saveProfile(profile: ProfileInput, file: File | null) {
  if (!file) return clientApi<Account>('/auth/me', 'PATCH', profile)

  const form = new FormData()
  form.set('profile', JSON.stringify(profile))
  form.set('file', file)
  return clientApi<Account>('/auth/me/with-avatar', 'PATCH', form)
}

export function saveRole(role: RoleInput, file: File | null, id?: number) {
  const path = id === undefined ? '/characters' : '/characters/' + id
  const method = id === undefined ? 'POST' : 'PUT'
  if (!file) return clientApi<Role>(path, method, role)

  const form = new FormData()
  form.set('role', JSON.stringify(role))
  form.set('file', file)
  return clientApi<Role>(path + '/with-avatar', method, form)
}

export async function confirmDeleteRole(role: Role) {
  if (!window.confirm(`删除「${role.name}」？该角色的聊天记录、记忆和头像也会被永久删除。`)) return false
  try {
    await clientApi<void>('/characters/' + role.id, 'DELETE')
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error
  }
  return true
}

export function resumeConversation(roleId: number) {
  async function open() {
    const active = await clientApi<Conversation[]>('/conversations')
    return active.find(item => item.character_id === roleId) ?? startConversation(roleId)
  }

  return navigator.locks ? navigator.locks.request('liveta:conversation:' + roleId, open) : open()
}

export function errorText(error: unknown): string {
  return error instanceof ApiError ? error.message : '网络连接异常，请重试。'
}

export function assetUrl(id: string) { return '/api/client/media/' + encodeURIComponent(id) }

export const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'

export const featureLabels: Record<Feature, string> = {
  vision: '发图识别', asr: '语音输入', tts: '回复朗读', image: '生成图片',
  video: '生成视频', call: '实时通话', emote: '表情包', schedule: '角色作息',
}

export async function waitForJob(job: Job, signal: AbortSignal) {
  while (job.status === 'running') {
    await new Promise<void>((resolve, reject) => {
      function abort() { window.clearTimeout(timer); reject(signal.reason) }
      const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, 1200)
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    })
    job = await clientApi<Job>('/jobs/' + job.id, 'GET', undefined, signal)
  }
  if (job.status === 'failed') throw new ApiError(502, featureLabels[job.kind] + '失败，额度已退回。')
  return job
}

export function requestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const digits = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return [digits.slice(0, 8), digits.slice(8, 12), digits.slice(12, 16), digits.slice(16, 20), digits.slice(20)].join('-')
}
