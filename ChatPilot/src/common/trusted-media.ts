import { UnprocessableEntityException } from '@nestjs/common'
import { createSignedMediaUrl } from './media-access'

// Only operator-configured origins may receive internal media credentials.
// A tenant-supplied URL is never used as an origin or a redirect target.
function configuredOrigins(value: string): Set<string> {
  const origins = new Set<string>()
  for (const item of value.split(',')) {
    try {
      const url = new URL(item.trim())
      if (url.protocol === 'https:' && !url.username && !url.password) origins.add(url.origin)
      else if (process.env.NODE_ENV !== 'production' && url.protocol === 'http:' &&
          ['localhost', '127.0.0.1'].includes(url.hostname)) origins.add(url.origin)
    } catch {}
  }
  return origins
}

export function trustedMediaUrl(raw: string, companyId?: number, r2Only = false): URL {
  let url: URL
  try { url = new URL(raw) } catch { throw new UnprocessableEntityException('Invalid media URL') }
  const frontend = configuredOrigins(process.env.FRONTEND_URL || 'https://chatpilot.trygetchurnshield.com')
  const api = configuredOrigins(process.env.PUBLIC_BASE_URL || 'https://api.trygetchurnshield.com')
  let pathname: string
  try { pathname = decodeURIComponent(url.pathname) } catch { throw new UnprocessableEntityException('Invalid media path') }
  if (url.username || url.password || url.hash || pathname.includes('\\') ||
      pathname.includes('%') || pathname.split('/').some(part => part === '..' || part === '.') ||
      pathname.includes('//')) throw new UnprocessableEntityException('Invalid media path')
  const r2 = /^\/media\/companies\/(\d+)\/[^/]+$/.exec(pathname)
  const local = /^\/uploads\/company-assets\/(\d+)\/[^/]+$/.exec(pathname)
  const match = frontend.has(url.origin) && r2 ? r2 : !r2Only && api.has(url.origin) && local ? local : null
  if (!match || (companyId !== undefined && match[1] !== String(companyId))) {
    throw new UnprocessableEntityException('Media URL must belong to the company media library')
  }
  return url
}

export async function readTrustedMedia(raw: string, secret: string | undefined,
  maxBytes: number, timeoutMs: number, companyId?: number): Promise<Buffer> {
  const url = trustedMediaUrl(raw, companyId)
  const response = await fetch(url.toString(), {
    headers: secret ? { 'chatPilot-api-key': secret } : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const length = Number(response.headers.get('content-length') || 0)
  if (!response.ok || length > maxBytes || !response.body) {
    await response.body?.cancel()
    throw new UnprocessableEntityException('Media is unavailable or exceeds the size limit')
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) throw new UnprocessableEntityException('Media exceeds the size limit')
      chunks.push(Buffer.from(value))
    }
    if (!total) throw new UnprocessableEntityException('Media is empty')
    return Buffer.concat(chunks, total)
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

/** Only sign company-owned keys on operator-configured origins. */
export function signCompanyMedia(raw: string, companyId: number, secret: string | undefined): string {
  const url = trustedMediaUrl(raw, companyId)
  if (!secret) throw new UnprocessableEntityException('Media signing is unavailable')
  return createSignedMediaUrl(url.toString(), secret)
}

export function trySignCompanyMedia(raw: string, companyId: number, secret: string | undefined): string | null {
  try { return signCompanyMedia(raw, companyId, secret) } catch { return null }
}
