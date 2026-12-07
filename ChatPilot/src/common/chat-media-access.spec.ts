import { createChatMediaUrl, legacyChatMediaPath, stripLegacyChatMediaUrls, verifyChatMediaUrl } from './chat-media-access'

describe('private chat attachments', () => {
  const raw = 'https://api.example.test/uploads/chat-media/2348000000000/2348012345678/123-media.jpg'
  const oldBase = process.env.PUBLIC_BASE_URL
  const oldSecret = process.env.chatPilot_API_KEY
  beforeEach(() => {
    process.env.PUBLIC_BASE_URL = 'https://api.example.test'
    process.env.chatPilot_API_KEY = 'unit-test-key'
  })
  afterAll(() => {
    if (oldBase === undefined) delete process.env.PUBLIC_BASE_URL
    else process.env.PUBLIC_BASE_URL = oldBase
    if (oldSecret === undefined) delete process.env.chatPilot_API_KEY
    else process.env.chatPilot_API_KEY = oldSecret
  })
  it('issues opaque, time-limited links for stored chat images', () => {
    const url = new URL(createChatMediaUrl(12, raw, 10000)!)
    expect(url.toString()).not.toContain('2348012345678')
    const exp = url.searchParams.get('exp')!
    const sig = url.searchParams.get('sig')!
    expect(verifyChatMediaUrl(12, exp, sig, 10000)).toBe(true)
    expect(verifyChatMediaUrl(13, exp, sig, 10000)).toBe(false)
    expect(verifyChatMediaUrl(12, exp, sig, Number(exp))).toBe(false)
    expect(verifyChatMediaUrl(12, exp, '0'.repeat(64), 10000)).toBe(false)
  })
  it('rejects foreign origins, traversal, and non-image paths', () => {
    expect(legacyChatMediaPath(raw.replace('api.example.test', 'untrusted.test'))).toBeNull()
    expect(legacyChatMediaPath(raw.replace('123-media.jpg', '%2e%2e%2fsecret.jpg'))).toBeNull()
    expect(legacyChatMediaPath(raw.replace('.jpg', '.html'))).toBeNull()
    expect(createChatMediaUrl(12, null)).toBeNull()
    delete process.env.chatPilot_API_KEY
    expect(createChatMediaUrl(12, raw)).toBeNull()
  })
  it('removes obsolete raw attachment links from text', () => {
    expect(stripLegacyChatMediaUrls('hello [Media: ' + raw + ']')).toBe('hello [Media: [private attachment]]')
  })
})
