import { useCallback, useEffect, useState } from 'react'
import { clientApi, errorText } from './api'

export function useResource<T>(path: string | null) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>({ path: '' })
  const reload = useCallback(() => setRevision(value => value + 1), [])
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    clientApi<T>(path, 'GET', undefined, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setResult({ path, data })
      })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ path, error: errorText(error) })
      })
    return () => controller.abort()
  }, [path, revision])
  return { data: result.path === path ? result.data : undefined, error: result.path === path ? result.error : undefined, reload }
}
