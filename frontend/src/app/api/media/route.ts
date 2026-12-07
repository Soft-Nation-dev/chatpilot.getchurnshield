import { NextRequest } from 'next/server'
import {
  companyMediaPrefix,
  getMediaBucket,
  mediaErrorResponse,
  publicMediaUrl,
  requireMediaUser,
  MediaAuthError,
} from '@/lib/server/media'
import { API_BASE_URL } from '@/lib/api-base'
import {
  SUPPORTED_MEDIA_TYPES,
  validateMediaFile,
} from '@/lib/media-policy'

function safeName(name: string) {
  const base = name.replace(/\.[^.]+$/, '')
  return base
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'image'
}

async function previewUrls(
  companyId: number,
  authorization: string,
  urls: string[],
): Promise<{ preview_urls: Record<string, string>; public_urls: string[] }> {
  const response = await fetch(`${API_BASE_URL}/companies/${companyId}/assets/preview-urls`, {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ urls }),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Could not authorize private media previews.')
  const result = await response.json()
  return { preview_urls: result.preview_urls || {}, public_urls: result.public_urls || [] }
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireMediaUser(request)
    const bucket = await getMediaBucket()
    const result = await bucket.list({
      prefix: companyMediaPrefix(user.company_id),
      limit: 100,
      include: ['customMetadata', 'httpMetadata'],
    })

    let items = result.objects
      .sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime())
      .map(object => ({
        key: object.key,
        name: object.customMetadata?.originalName || object.key.split('/').at(-1) || 'image',
        size: object.size,
        uploadedAt: object.uploaded.toISOString(),
        contentType: object.httpMetadata?.contentType || 'image/jpeg',
        url: publicMediaUrl(request, object.key),
      }))

    const authorization = request.headers.get('authorization')
    if (!authorization) throw new Error('Authentication is required to preview private media.')
    if (items.length) {
      const registration = await fetch(`${API_BASE_URL}/companies/${user.company_id}/assets/register`, {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      if (!registration.ok) throw new Error('Could not register media in the Property Vault.')
      const previews = await previewUrls(user.company_id, authorization, items.map(item => item.url))
      const publicUrls = new Set(previews.public_urls)
      items = items.map(item => ({
        ...item,
        preview_url: previews.preview_urls[item.url] || item.url,
        is_public: publicUrls.has(item.url),
      }))
    }

    return Response.json({ items })
  } catch (error) {
    return mediaErrorResponse(error)
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireMediaUser(request)
    const form = await request.formData()
    const file = form.get('file')

    if (!(file instanceof File)) {
      return Response.json({ message: 'Choose an image, video, or PDF to upload.' }, { status: 400 })
    }
    try {
      validateMediaFile(file)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The selected media file is not supported.'
      const status = SUPPORTED_MEDIA_TYPES.has(file.type) ? 413 : 415
      return Response.json({ message }, { status })
    }

    const extension = SUPPORTED_MEDIA_TYPES.get(file.type)!
    const key = `${companyMediaPrefix(user.company_id)}${crypto.randomUUID()}-${safeName(file.name)}.${extension}`
    const bucket = await getMediaBucket()

    await bucket.put(key, file.stream(), {
      httpMetadata: {
        contentType: file.type,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: {
        originalName: file.name.slice(0, 200),
        companyId: String(user.company_id),
      },
    })

    const item = {
      key,
      name: file.name,
      size: file.size,
      uploadedAt: new Date().toISOString(),
      contentType: file.type,
      url: publicMediaUrl(request, key),
    }
    const authorization = request.headers.get('authorization')
    if (!authorization) throw new Error('Authentication is required to preview private media.')
    const registration = await fetch(`${API_BASE_URL}/companies/${user.company_id}/assets/register`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(item),
    })
    if (!registration.ok) throw new Error('Could not register media in the Property Vault.')
    const previews = await previewUrls(user.company_id, authorization, [item.url])
    const itemWithPreview = {
      ...item,
      preview_url: previews.preview_urls[item.url] || item.url,
      is_public: previews.public_urls.includes(item.url),
    }
    return Response.json({ item: itemWithPreview }, { status: 201 })
  } catch (error) {
    return mediaErrorResponse(error)
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const user = await requireMediaUser(request)
    const key = request.nextUrl.searchParams.get('key') || ''
    const prefix = companyMediaPrefix(user.company_id)

    if (!key.startsWith(prefix) || key.length <= prefix.length || key.includes('..')) {
      return Response.json({ message: 'That image does not belong to your media library.' }, { status: 403 })
    }

    const bucket = await getMediaBucket()
    const url = publicMediaUrl(request, key)
    const authorization = request.headers.get('authorization')
    if (!authorization) throw new Error('Authentication is required to delete media.')
    const unregister = await fetch(`${API_BASE_URL}/companies/${user.company_id}/assets/unregister`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    })
    if (!unregister.ok) {
      const body = await unregister.json().catch(() => ({}))
      throw new MediaAuthError(body.message || 'Published assets cannot be deleted.', unregister.status)
    }
    await bucket.delete(key)
    return Response.json({ deleted: true })
  } catch (error) {
    return mediaErrorResponse(error)
  }
}
