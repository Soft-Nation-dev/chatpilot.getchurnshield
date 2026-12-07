import { createSignedMediaUrl, mediaKeyFromUrl, verifySignedMediaKey } from './media-access'

describe('signed media access', () => {
  const secret = 'test-media-signing-key'

  it('creates and verifies a short-lived R2 media preview URL', () => {
    const preview = new URL(createSignedMediaUrl('https://cdn.example.test/media/companies/7/property.jpg', secret))
    const key = mediaKeyFromUrl(preview.toString())!
    expect(key).toBe('companies/7/property.jpg')
    expect(verifySignedMediaKey(key, preview.searchParams.get('exp') || undefined, preview.searchParams.get('sig') || undefined, secret)).toBe(true)
  })

  it('supports local private company asset URLs', () => {
    const preview = new URL(createSignedMediaUrl('https://api.example.test/uploads/company-assets/7/property.jpg', secret))
    const key = mediaKeyFromUrl(preview.toString())!
    expect(key).toBe('uploads/company-assets/7/property.jpg')
    expect(verifySignedMediaKey(key, preview.searchParams.get('exp') || undefined, preview.searchParams.get('sig') || undefined, secret)).toBe(true)
  })

  it('rejects altered, expired and malformed signatures', () => {
    const expiry = String(Math.floor(Date.now() / 1000) + 300)
    expect(verifySignedMediaKey('companies/7/a.jpg', expiry, '0'.repeat(64), secret)).toBe(false)
    expect(verifySignedMediaKey('companies/7/a.jpg', '1', '0'.repeat(64), secret)).toBe(false)
    expect(verifySignedMediaKey('../private.pdf', expiry, '0'.repeat(64), secret)).toBe(false)
  })
})
