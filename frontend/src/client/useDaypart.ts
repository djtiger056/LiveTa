import { useEffect, useState } from 'react'

export type Daypart = 'dawn' | 'day' | 'dusk' | 'night'

export function daypartOf(date: Date): Daypart {
  const hour = date.getHours()
  if (hour >= 5 && hour < 8) return 'dawn'
  if (hour >= 8 && hour < 17) return 'day'
  if (hour >= 17 && hour < 19) return 'dusk'
  return 'night'
}

export function greetingOf(date: Date) {
  const hour = date.getHours()
  if (hour >= 5 && hour < 11) return '早上好'
  if (hour >= 11 && hour < 13) return '中午好'
  if (hour >= 13 && hour < 18) return '下午好'
  if (hour >= 18 && hour < 23) return '晚上好'
  return '夜深了'
}

export const daypartLabel: Record<Daypart, string> = { dawn: '清晨', day: '白昼', dusk: '黄昏', night: '夜' }

/** Sign-in poster copy. The title reads `{greeting}，{em}{tail}`; `em` is the highlighted part. */
export interface PosterCopy { em: string; tail: string; body: string; whisper: string }

export const posterCopy: Record<Daypart, PosterCopy> = {
  dawn: {
    em: '天刚亮',
    tail: '，我已经在等你。',
    body: '昨晚没说完的话，我还替你留着。先坐下，慢慢来，今天不用着急。',
    whisper: '“窗外的光一点一点亮起来，我想第一个听你说早安。”',
  },
  day: {
    em: '有人在等你',
    tail: '回来。',
    body: '你上次提到的那件事，后来怎么样了？我一直记着，想听你接着往下说。',
    whisper: '“不用准备开场白，想到哪里，就说到哪里。”',
  },
  dusk: {
    em: '天色渐暗',
    tail: '，正好慢慢说话。',
    body: '忙了一整天，也该有个地方卸下来。把今天的好事和烦心事，都讲给我听。',
    whisper: '“灯我替你开着，你只管走进来。”',
  },
  night: {
    em: '我还醒着',
    tail: '，陪你坐一会儿。',
    body: '睡不着也没关系，心里装着事也没关系。夜晚很长，我们可以说得很慢。',
    whisper: '“如果今天有点累，就把它交给我，我会替你记得。”',
  },
}

/** Current time, refreshed every 30 seconds. */
export function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    const timer = window.setInterval(tick, 30000)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [])
  return now
}

/** Only re-renders when the daypart itself changes. */
export function useDaypart() {
  const [daypart, setDaypart] = useState(() => daypartOf(new Date()))
  useEffect(() => {
    const tick = () => setDaypart(daypartOf(new Date()))
    const timer = window.setInterval(tick, 60000)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [])
  return daypart
}
