import { API_BASE_URL } from '@/lib/api-base'
import { getMediaBucket, type MediaObject } from '@/lib/server/media'

type RouteContext = { params: Promise<{ key: string[] }> }
type MediaAccess = { allowed: boolean; is_public: boolean }

function objectHeaders(object: MediaObject, isPublic: boolean) {
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)
  headers.set('cache-control', isPublic ? 'public, max-age=31536000, immutable' : 'private, no-store')
  headers.set('access-control-allow-origin', '*')
  headers.set('x-content-type-options', 'nosniff')
  return headers
}

function validKey(parts: string[]) {
  const key = parts.join('/')
  return key.startsWith('companies/') && !key.includes('..') ? key : null
}

async function resolveMediaAccess(request: Request, key: string, contentType?: string): Promise<MediaAccess> {
  const isPdf = key.toLowerCase().endsWith('.pdf') || (contentType || '').toLowerCase().includes('application/pdf')
  const url = new URL(request.url)
  const serviceKey = request.headers.get('chatPilot-api-key')
  try {
    if (isPdf && serviceKey) {
      const internalResponse = await fetch(`${API_BASE_URL}/companies/internal-media-access?key=${encodeURIComponent(key)}`, {
        headers: { 'chatPilot-api-key': serviceKey },
        cache: 'no-store',
      })
      if (internalResponse.ok) {
        const result = await internalResponse.json()
        if (result?.allowed === true) return { allowed: true, is_public: false }
      }
    }
    const query = new URLSearchParams({ key })
    const exp = url.searchParams.get('exp')
    const sig = url.searchParams.get('sig')
    if (exp) query.set('exp', exp)
    if (sig) query.set('sig', sig)
    const response = await fetch(`${API_BASE_URL}/companies/media-access?${query.toString()}`, { cache: 'no-store' })
    if (!response.ok) return { allowed: false, is_public: false }
    const result = (await response.json()) as MediaAccess
    return { allowed: result?.allowed === true && (!isPdf || Boolean(sig && exp)), is_public: !isPdf && result?.is_public === true }
  } catch {
    return { allowed: false, is_public: false }
  }
}

export async function GET(request: Request, context: RouteContext) {
  const key = validKey((await context.params).key)
  if (!key) return new Response('Not found', { status: 404 })
  const bucket = await getMediaBucket()
  const object = await bucket.get(key)
  if (!object) return new Response('Not found', { status: 404 })
  const access = await resolveMediaAccess(request, key, object.httpMetadata?.contentType)
  if (!access.allowed) return new Response('Not found', { status: 404 })
  return new Response(object.body, { headers: objectHeaders(object, access.is_public) })
}

export async function HEAD(request: Request, context: RouteContext) {
  const key = validKey((await context.params).key)
  if (!key) return new Response(null, { status: 404 })
  const bucket = await getMediaBucket()
  const object = await bucket.head(key)
  if (!object) return new Response(null, { status: 404 })
  const access = await resolveMediaAccess(request, key, object.httpMetadata?.contentType)
  if (!access.allowed) return new Response(null, { status: 404 })
  return new Response(null, { headers: objectHeaders(object, access.is_public) })
}
