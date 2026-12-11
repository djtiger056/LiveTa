import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeftOutlined, ArrowRightOutlined, CheckOutlined } from '@ant-design/icons'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { Brand } from './AuthPage'
import { RoleAvatarPicker } from './RoleAvatarPicker'
import { ApiError, clientApi, errorText, saveRole, type Account, type Role } from './api'
import { useResource } from './useResource'
import { useDaypart } from './useDaypart'
import { useSceneMode } from './scene/sceneStore'

const steps = [
  { title: '基础资料', detail: '为角色取名，再选几个能体现身份和外形的细节。' },
  { title: '角色性格', detail: '最多选择 4 个标签，设定角色在人际互动中的表现。' },
  { title: '说话方式', detail: '设定聊天时的用词、回复长度和表情习惯。' },
  { title: '你们的故事', detail: '补充你们的关系、共同经历和聊天边界。' },
]

const identities = ['邻家女孩', '青梅竹马', '学姐', '傲娇大小姐', '温柔御姐', '同班同学', '网恋对象']
const outfits = ['甜美', '温柔', '学生装', '帅气', '性感', '森系']
const traits = ['温柔', '活泼', '傲娇', '治愈', '冷静', '腹黑', '天然', '毒舌', '爱撒娇', '知性', '文艺', '开朗']
const styles = ['自然口语', '会撒娇', '偶尔吐槽', '喜欢鼓励', '简短直接', '甜一点', '文艺', '活泼']
const lengths = ['简短 1–2 句', '适中 3–4 句', '喜欢长聊']
const dislikes = ['听抱怨', '吃辣', '狗血剧', '网络梗', '夜店', '说教', '爹味', '算计的人']
const topics = ['前任', '分手', '工作压力', '政治']

type RoleDraft = {
  name: string
  age: string
  height: string
  identity: string
  outfit: string
  traits: string[]
  extroversion: number
  styles: string[]
  replyLength: string
  emojiFrequency: number
  kaomoji: boolean
  userNickname: string
  roleNickname: string
  meeting: string
  hobbies: string
  memories: string
  extra: string
  dislikes: string[]
  avoidedTopics: string[]
  description: string
  greeting: string
}

const initialDraft: RoleDraft = {
  name: '', age: '', height: '', identity: '', outfit: '',
  traits: [], extroversion: 5, styles: [], replyLength: lengths[1], emojiFrequency: 5, kaomoji: false,
  userNickname: '', roleNickname: '', meeting: '', hobbies: '', memories: '', extra: '',
  dislikes: [], avoidedTopics: [], description: '', greeting: '',
}

const personaLabels = {
  age: '年龄',
  height: '身高',
  identity: '身份',
  outfit: '穿衣风格',
  traits: '性格',
  extroversion: '外向程度（0 为内向，10 为外向）',
  styles: '说话风格',
  replyLength: '回复长度',
  emojiFrequency: '表情使用频率（0 为不用，10 为频繁）',
  kaomoji: '颜文字',
  userNickname: '对用户的称呼',
  roleNickname: '用户对角色的称呼',
  meeting: '相识经过',
  hobbies: '爱好',
  memories: '共同回忆',
  extra: '额外人设',
  dislikes: '不喜欢的事（可以坦诚表达不喜欢）',
  avoidedTopics: '避免提及的话题（不要主动谈及或延伸）',
}

const personaKeys = Object.keys(personaLabels) as (keyof typeof personaLabels)[]
const personaHeading = (name: string) => '你扮演「' + name.trim() + '」。请根据以下设定与用户聊天。'

function makePersona(draft: RoleDraft) {
  const values = {
    ...draft,
    age: draft.age && Number(draft.age) + ' 岁',
    height: draft.height && Number(draft.height) + ' cm',
    traits: draft.traits.join('、'),
    extroversion: draft.extroversion + '/10',
    styles: draft.styles.join('、'),
    emojiFrequency: draft.emojiFrequency + '/10',
    kaomoji: draft.kaomoji ? '可以使用' : '不使用',
    dislikes: draft.dislikes.join('、'),
    avoidedTopics: draft.avoidedTopics.join('、'),
  }
  const lines = [personaHeading(draft.name)]
  for (const key of personaKeys) {
    const value = values[key].trim()
    if (value) lines.push(personaLabels[key] + '：' + value)
  }
  return lines.join('\n')
}

function draftFromRole(role?: Role): { draft: RoleDraft; plainPersona: boolean } {
  if (!role) return { draft: initialDraft, plainPersona: false }
  const basics = { ...initialDraft, name: role.name, description: role.description, greeting: role.greeting }
  const plain = { draft: { ...basics, extra: role.persona }, plainPersona: true }
  const heading = personaHeading(role.name) + '\n'
  if (!role.persona.startsWith(heading)) return plain

  const values: Partial<Record<keyof typeof personaLabels, string>> = {}
  let currentField = -1
  for (const line of role.persona.slice(heading.length).split('\n')) {
    const index = personaKeys.findIndex(key => line.startsWith(personaLabels[key] + '：'))
    if (index > currentField) {
      currentField = index
      const key = personaKeys[index]
      values[key] = line.slice(personaLabels[key].length + 1)
    } else if (currentField >= 0) {
      const key = personaKeys[currentField]
      values[key] += '\n' + line
    } else {
      return plain
    }
  }

  const split = (value?: string) => value ? value.split('、') : []
  const scale = (value?: string) => Number(value?.match(/^(10|[0-9])\/10$/)?.[1] ?? 5)
  const draft: RoleDraft = {
    ...basics,
    ...values,
    age: values.age?.match(/^(\d+) 岁$/)?.[1] ?? '',
    height: values.height?.match(/^(\d+) cm$/)?.[1] ?? '',
    traits: split(values.traits),
    extroversion: scale(values.extroversion),
    styles: split(values.styles),
    emojiFrequency: scale(values.emojiFrequency),
    kaomoji: values.kaomoji === '可以使用',
    dislikes: split(values.dislikes),
    avoidedTopics: split(values.avoidedTopics),
  }
  return makePersona(draft) === role.persona ? { draft, plainPersona: false } : plain
}

function Choices({ label, hint, options, selected, onChoose, limit, disabled }: {
  label: string
  hint?: string
  options: string[]
  selected: string[]
  onChoose: (option: string) => void
  limit?: number
  disabled: boolean
}) {
  const atLimit = limit !== undefined && selected.length >= limit
  return <fieldset className="lt-setup-group" disabled={disabled}>
    <legend>{label}{hint && <span className="lt-muted">（{hint}）</span>}</legend>
    <div className="lt-setup-choices">
      {options.map(option => {
        const pressed = selected.includes(option)
        return <button key={option} className="lt-setup-chip" type="button" aria-pressed={pressed}
          disabled={atLimit && !pressed} onClick={() => onChoose(option)}>
          {pressed && <CheckOutlined aria-hidden="true" />} {option}
        </button>
      })}
    </div>
  </fieldset>
}

function Scale({ label, value, onChange, hint, disabled }: {
  label: string
  value: number
  onChange: (value: number) => void
  hint?: string
  disabled: boolean
}) {
  return <div className="lt-setup-scale">
    <label>
      <span className="lt-setup-scale-label"><span>{label}</span><span aria-hidden="true">{value} / 10</span></span>
      <input type="range" min={0} max={10} value={value} disabled={disabled}
        onChange={event => onChange(event.target.valueAsNumber)} />
    </label>
    {hint && <p className="lt-muted">{hint}</p>}
  </div>
}

type RoleSetupAccount = { account: Account; onLogout: () => void }

export function RoleSetup(props: RoleSetupAccount) {
  const { roleId } = useParams()
  const { data: characters, error: rolesError, reload: reloadRoles } = useResource<Role[]>('/characters')
  if (!roleId && characters?.length) return <Navigate to="/app/chat" replace />
  const role = characters?.find(item => String(item.id) === roleId)
  const unavailable = Boolean(roleId && characters && !role)
  return <RoleSetupForm key={role ? 'role-' + role.id : 'empty-' + (roleId ?? 'new')} {...props} role={role} editing={Boolean(roleId)}
    ready={Boolean(characters) && !unavailable} rolesError={rolesError} reloadRoles={reloadRoles} unavailable={unavailable} />
}

function RoleSetupForm({ account, onLogout, role, editing, ready, rolesError, reloadRoles, unavailable }: RoleSetupAccount & {
  role?: Role; editing: boolean; ready: boolean; rolesError?: string; reloadRoles: () => void; unavailable: boolean
}) {
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [original] = useState(() => draftFromRole(role))
  const [draft, setDraft] = useState(original.draft)
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [pending, setPending] = useState<'save' | 'logout' | null>(null)
  const [error, setError] = useState('')
  const [logoutError, setLogoutError] = useState('')
  const page = useRef<HTMLDivElement>(null)
  const daypart = useDaypart()
  useSceneMode('calm')
  const heading = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef(step)
  const busy = pending !== null
  const lastStep = step === steps.length - 1
  const currentStep = steps[step]

  useLayoutEffect(() => {
    if (previousStep.current === step) return
    previousStep.current = step
    page.current?.scrollTo({ top: 0 })
    heading.current?.focus({ preventScroll: true })
  }, [step])

  function update<K extends keyof RoleDraft>(field: K, value: RoleDraft[K]) {
    setDraft(current => ({ ...current, [field]: value }))
    if (error) setError('')
  }

  function toggle(field: 'traits' | 'styles' | 'dislikes' | 'avoidedTopics', option: string) {
    setDraft(current => {
      const selected = current[field]
      if (selected.includes(option)) return { ...current, [field]: selected.filter(value => value !== option) }
      if (field === 'traits' && selected.length >= 4) return current
      return { ...current, [field]: [...selected, option] }
    })
    if (error) setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !ready) return
    setError('')
    if (step === 0) {
      if (!draft.name.trim()) {
        setError('请输入角色名字。')
        return
      }
      if ([draft.age, draft.height].some(value => value !== '' && !/^[0-9]+$/.test(value))) {
        setError('年龄和身高请填写正整数。')
        return
      }
    }
    if (!lastStep) {
      setStep(step + 1)
      return
    }

    const keepPlainPersona = original.plainPersona && draft.extra.trim() &&
      makePersona({ ...draft, name: original.draft.name, extra: '' }) === makePersona({ ...original.draft, extra: '' })
    const persona = keepPlainPersona ? draft.extra.trim() : makePersona(draft)
    if (Array.from(persona).length > 4000) {
      setError('角色设定最多 4000 字，请精简共同回忆或额外人设。')
      return
    }
    setPending('save')
    try {
      await saveRole({
        name: draft.name.trim(),
        avatar: role ? undefined : 'initial',
        description: draft.description.trim(),
        persona,
        greeting: draft.greeting.trim(),
      }, avatarFile, role?.id)
      navigate('/app/chat', { replace: true })
    } catch (error) {
      if (!editing && error instanceof ApiError && error.status === 409) {
        navigate('/app/chat', { replace: true })
        return
      }
      setError(errorText(error))
    } finally {
      setPending(null)
    }
  }

  async function logout() {
    if (busy) return
    setPending('logout')
    setLogoutError('')
    try {
      await clientApi('/auth/logout', 'POST')
      onLogout()
      navigate('/app/login', { replace: true })
    } catch (error) {
      setLogoutError(errorText(error))
      page.current?.scrollTo({ top: 0 })
    } finally {
      setPending(null)
    }
  }

  return <div className="lt lt-night lt-client-frame lt-role-setup lt-sage" data-daypart={daypart} ref={page}>
    <header className="lt-setup-bar">
      <div className="lt-setup-bar-inner">
        <Brand />
        <div className="lt-setup-account">
          <span title={account.nickname}>{account.nickname}</span>
          <button type="button" onClick={() => void logout()} disabled={busy}>退出登录</button>
        </div>
      </div>
    </header>
    <main className="lt-setup-main" aria-labelledby={ready ? 'lt-setup-title' : undefined}>
      {logoutError && <p className="lt-error" role="alert">{logoutError}</p>}
      {rolesError && <p className="lt-error" role="alert">{rolesError} <button type="button" onClick={reloadRoles}>重试</button></p>}
      {unavailable && <p role="status">该角色已不存在。 <Link to="/app/chat">返回角色首页</Link></p>}
      {!ready && !unavailable && !rolesError && <p role="status">正在加载角色…</p>}
      {ready && <form className="lt-setup-card" onSubmit={submit}>
        <header className="lt-setup-header">
          <div className="lt-setup-title-row">
            <h1 id="lt-setup-title" ref={heading} tabIndex={-1}>{currentStep.title}</h1>
            <span className="lt-setup-progress">第 {step + 1} 步，共 {steps.length} 步</span>
          </div>
          <p className="lt-muted">{currentStep.detail}</p>
        </header>
        <fieldset className="lt-setup-fields" key={step} disabled={busy} aria-labelledby="lt-setup-title">
          {step === 0 && <>
            <label>名字<input name="name" value={draft.name} maxLength={40} required autoComplete="off"
              placeholder="输入角色名字" onChange={event => update('name', event.target.value)} /></label>
            <div className="lt-setup-pair">
              <label>年龄（选填）<input name="age" type="number" inputMode="numeric" min={1} max={Number.MAX_SAFE_INTEGER} step={1}
                value={draft.age} placeholder="例如 22" onChange={event => update('age', event.target.value)} /></label>
              <label>身高（cm，选填）<input name="height" type="number" inputMode="numeric" min={1} max={Number.MAX_SAFE_INTEGER} step={1}
                value={draft.height} placeholder="例如 165" onChange={event => update('height', event.target.value)} /></label>
            </div>
            <Choices label="身份标签" options={identities} selected={[draft.identity]} disabled={busy}
              onChoose={value => update('identity', draft.identity === value ? '' : value)} />
            <Choices label="穿衣风格" options={outfits} selected={[draft.outfit]} disabled={busy}
              onChoose={value => update('outfit', draft.outfit === value ? '' : value)} />
            <RoleAvatarPicker file={avatarFile} onChange={setAvatarFile} shape={role?.avatar} name={draft.name} disabled={busy} />
          </>}
          {step === 1 && <>
            <Choices label="性格标签" hint={draft.traits.length + '/4'} options={traits} selected={draft.traits}
              limit={4} disabled={busy} onChoose={value => toggle('traits', value)} />
            <Scale label="内向 → 外向" value={draft.extroversion} disabled={busy} onChange={value => update('extroversion', value)} />
          </>}
          {step === 2 && <>
            <Choices label="说话风格" hint="可多选" options={styles} selected={draft.styles} disabled={busy}
              onChoose={value => toggle('styles', value)} />
            <Choices label="回复长度" options={lengths} selected={[draft.replyLength]} disabled={busy}
              onChoose={value => update('replyLength', value)} />
            <Scale label="表情使用频率" value={draft.emojiFrequency} disabled={busy}
              onChange={value => update('emojiFrequency', value)} hint="分值越高，回复中使用表情越频繁。" />
            <label className="lt-setup-toggle">
              <span>使用颜文字 <small className="lt-muted">例如 (≧▽≦)</small></span>
              <input type="checkbox" checked={draft.kaomoji} onChange={event => update('kaomoji', event.target.checked)} />
            </label>
          </>}
          {lastStep && <>
            <div className="lt-setup-pair">
              <label>角色怎么叫你<input value={draft.userNickname} maxLength={40} placeholder="例如 小晴"
                onChange={event => update('userNickname', event.target.value)} /></label>
              <label>你怎么叫角色<input value={draft.roleNickname} maxLength={40} placeholder="例如 小溪"
                onChange={event => update('roleNickname', event.target.value)} /></label>
            </div>
            <label>你们是怎么认识的<input value={draft.meeting} maxLength={400} placeholder="例如 高中时是同桌"
              onChange={event => update('meeting', event.target.value)} /></label>
            <label>角色的爱好<input value={draft.hobbies} maxLength={200} placeholder="例如 看动漫、喝奶茶、拍照"
              onChange={event => update('hobbies', event.target.value)} /></label>
            <label>共同回忆（选填）<textarea value={draft.memories} maxLength={650} rows={2}
              placeholder="写下你们一起经历过的事" onChange={event => update('memories', event.target.value)} /></label>
            <label>额外人设（选填）<textarea value={draft.extra} maxLength={editing ? 4000 : 1200} rows={3}
              placeholder="补充角色的习惯、背景或其他特点" onChange={event => update('extra', event.target.value)} /></label>
            <Choices label="不喜欢的事" hint="可多选" options={dislikes} selected={draft.dislikes} disabled={busy}
              onChoose={value => toggle('dislikes', value)} />
            <Choices label="避免提及的话题" hint="可多选" options={topics} selected={draft.avoidedTopics} disabled={busy}
              onChoose={value => toggle('avoidedTopics', value)} />
            <label>角色简介（选填）<input value={draft.description} maxLength={240} placeholder="显示在角色首页"
              onChange={event => update('description', event.target.value)} /></label>
            <label>开场白（选填）<textarea value={draft.greeting} maxLength={500} rows={2}
              placeholder="角色开启对话时说的第一句话" onChange={event => update('greeting', event.target.value)} /></label>
          </>}
        </fieldset>
        {error && <p className="lt-error lt-setup-error" role="alert">{error}</p>}
        <footer className="lt-setup-actions">
          {editing && <button type="button" disabled={busy} onClick={() => navigate('/app/chat', { replace: true })}>取消</button>}
          {step > 0 ? <button type="button" disabled={busy} onClick={() => { setError(''); setStep(step - 1) }}>
            <ArrowLeftOutlined aria-hidden="true" /> 上一步
          </button> : null}
          <button className="lt-primary" type="submit" disabled={busy}>
            {lastStep ? (pending === 'save' ? '正在保存…' : editing ? '保存修改' : '保存角色') : '下一步'}
            {lastStep ? <CheckOutlined aria-hidden="true" /> : <ArrowRightOutlined aria-hidden="true" />}
          </button>
        </footer>
      </form>}
    </main>
  </div>
}
