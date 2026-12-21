'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import api from '@/lib/api'
import { getErrorMessage } from '@/lib/error'

/** Refresh details without blanking content or overlapping requests. */
export function useLiveDetail<T>(url: string | null) {
  const [result, setResult] = useState<{ url: string | null; data: T | null; error: string }>({ url: null, data: null, error: '' })
  const [refreshing, setRefreshing] = useState(false)
  const request = useRef<AbortController | null>(null)
  const refresh = useCallback(async () => {
    if (!url) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setRefreshing(true)
    try {
      const response = await api.get<T>(url, { signal: controller.signal })
      if (!controller.signal.aborted) setResult({ url, data: response.data, error: '' })
    } catch (cause) {
      if (!controller.signal.aborted) setResult(previous => ({
        url, data: previous.url === url ? previous.data : null,
        error: getErrorMessage(cause, 'Could not refresh this conversation. Your draft has been kept.'),
      }))
    } finally {
      if (request.current === controller) { request.current = null; setRefreshing(false) }
    }
  }, [url])
  useEffect(() => {
    void refresh()
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && !request.current) void refresh()
    }, 15000)
    return () => { clearInterval(interval); request.current?.abort() }
  }, [refresh])
  const current = result.url === url
  return { data: current ? result.data : null, error: current ? result.error : '', loading: !current || (!result.data && !result.error), refreshing, refresh }
}
