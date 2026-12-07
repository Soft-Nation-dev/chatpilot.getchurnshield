import { API_BASE_URL } from '@/lib/api-base'
import { getMediaBucket, type MediaObject } from '@/lib/server/media'

type RouteContext = { params: Promise<{ key: string[] }> }

function objectHeaders(object: MediaObject, isPrivate = false) {
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)
  headers.set(
    'cache-control',
    isPrivate ? 'private, no-store' : 'public, max-age=31536000, immutable',
  )
  headers.set('access-control-allow-origin', '*')
  headers.set('x-content-type-options', 'nosniff')
  return headers
}

function validKey(parts: string[]) {
  const key = parts.join('/')
  return key.startsWith('companies/') && !key.includes('..') ? key : null
}

async function isPrivatePdfAllowed(
  request: Request,
  key: string,
  contentType?: string,
): Promise<boolean> {
  const isPdf =
    key.toLowerCase().endsWith('.pdf') ||
    (contentType || '').toLowerCase().includes('application/pdf')
  if (!isPdf) return false

  const serviceKey = request.headers.get('chatPilot-api-key')
  if (!serviceKey) return false

  try {
    const response = await fetch(
      `${API_BASE_URL}/companies/internal-media-access?key=${encodeURIComponent(key)}`,
      {
        headers: { 'chatPilot-api-key': serviceKey },
        cache: 'no-store',
      },
    )
    if (!response.ok) return false
    const result = await response.json()
    return result?.allowed === true
  } catch {
    return false
  }
}

export async function GET(request: Request, context: RouteContext) {
  const key = validKey((await context.params).key)
  if (!key) return new Response('Not found', { status: 404 })

  const bucket = await getMediaBucket()
  const object = await bucket.get(key)
  if (!object) return new Response('Not found', { status: 404 })

  const isPrivatePdf =
    key.toLowerCase().endsWith('.pdf') ||
    (object.httpMetadata?.contentType || '').toLowerCase().includes('application/pdf')
  if (
    isPrivatePdf &&
    !(await isPrivatePdfAllowed(request, key, object.httpMetadata?.contentType))
  ) {
    return new Response('Not found', { status: 404 })
  }

  return new Response(object.body, {
    headers: objectHeaders(object, isPrivatePdf),
  })
}

export async function HEAD(request: Request, context: RouteContext) {
  const key = validKey((await context.params).key)
  if (!key) return new Response(null, { status: 404 })

  const bucket = await getMediaBucket()
  const object = await bucket.head(key)
  if (!object) return new Response(null, { status: 404 })

  const isPrivatePdf =
    key.toLowerCase().endsWith('.pdf') ||
    (object.httpMetadata?.contentType || '').toLowerCase().includes('application/pdf')
  if (
    isPrivatePdf &&
    !(await isPrivatePdfAllowed(request, key, object.httpMetadata?.contentType))
  ) {
    return new Response(null, { status: 404 })
  }

  return new Response(null, { headers: objectHeaders(object, isPrivatePdf) })
}
