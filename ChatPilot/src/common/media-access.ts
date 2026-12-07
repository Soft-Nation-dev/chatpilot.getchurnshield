import { createHmac, timingSafeEqual } from 'node:crypto'

const DEFAULT_PREVIEW_TTL_SECONDS = 30 * 60

export function mediaKeyFromUrl(fileUrl: string): string | null {
  try {
    const parsed = new URL(fileUrl, 'https://media.invalid')
    const marker = '/media/'
    const index = parsed.pathname.indexOf(marker)
    if (index >= 0) return decodeURIComponent(parsed.pathname.slice(index + marker.length))
    if (parsed.pathname.startsWith('/uploads/company-assets/')) return decodeURIComponent(parsed.pathname.slice(1))
    return null
  } catch { return null }
}

export function createSignedMediaUrl(fileUrl: string, secret: string | undefined, ttlSeconds = DEFAULT_PREVIEW_TTL_SECONDS): string {
  const key = mediaKeyFromUrl(fileUrl)
  if (!key || !secret) return fileUrl
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds
  const signature = createHmac('sha256', secret).update(`${key}:${expiresAt}`).digest('hex')
  const parsed = new URL(fileUrl)
  parsed.searchParams.set('exp', String(expiresAt))
  parsed.searchParams.set('sig', signature)
  return parsed.toString()
}

export function verifySignedMediaKey(key: string, expiresAt: string | number | undefined, signature: string | undefined, secret: string | undefined, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || !signature || !key || key.length > 512 || key.startsWith('/') || key.includes('\\\\') || key.includes('..') || key.split('/').some(part => !part || part === '.')) return false
  const expiry = Number(expiresAt)
  if (!Number.isSafeInteger(expiry) || expiry <= nowSeconds || expiry > nowSeconds + 60 * 60) return false
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false
  const expected = createHmac('sha256', secret).update(`${key}:${expiry}`).digest()
  const supplied = Buffer.from(signature, 'hex')
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

export function verifyInternalServiceKey(supplied: string | undefined, configured: string | undefined): boolean {
  if (!supplied || !configured) return false
  const a = Buffer.from(supplied), b = Buffer.from(configured)
  return a.length === b.length && timingSafeEqual(a, b)
}
