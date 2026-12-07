import { createHmac } from 'node:crypto'
import { verifySignedMediaKey } from './media-access'

const baseUrl = () => process.env.PUBLIC_BASE_URL || 'http://localhost:3000'
const mediaSecret = () => process.env.chatPilot_API_KEY

/** A trusted, stored chat attachment location. Never resolve arbitrary client URLs. */
export function legacyChatMediaPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const base = new URL(baseUrl())
    const url = new URL(raw)
    if (url.origin !== base.origin || url.username || url.password || url.search || url.hash) return null
    const path = decodeURIComponent(url.pathname)
    if (path.length > 512 || path.includes('..') ||
        !/^\/uploads\/chat-media\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+\.(?:jpe?g|png|webp|gif|heic)$/i.test(path)) return null
    return path.slice('/uploads/'.length)
  } catch { return null }
}

export function stripLegacyChatMediaUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s\])"'<>]*\/uploads\/chat-media\/[^\s\])"'<>]*/gi, '[private attachment]')
}

/** Only call after a tenant-scoped message read (or an internal message read). */
export function createChatMediaUrl(messageId: number, raw: unknown, now = Math.floor(Date.now() / 1000)): string | null {
  const secret = mediaSecret()
  if (!secret || !Number.isSafeInteger(messageId) || messageId <= 0 || !legacyChatMediaPath(raw)) return null
  const expires = Math.floor(now / 300) * 300 + 1800
  const key = 'chat-media-message/' + messageId
  const sig = createHmac('sha256', secret).update(key + ':' + expires).digest('hex')
  const url = new URL('/api/v1/chat-attachments/' + messageId, baseUrl())
  url.searchParams.set('exp', String(expires))
  url.searchParams.set('sig', sig)
  return url.toString()
}

export function verifyChatMediaUrl(messageId: number, exp: string, sig: string, now = Math.floor(Date.now() / 1000)): boolean {
  return Number.isSafeInteger(messageId) && messageId > 0 &&
    verifySignedMediaKey('chat-media-message/' + messageId, exp, sig, mediaSecret(), now)
}
