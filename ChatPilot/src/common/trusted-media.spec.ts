import { trustedMediaUrl, readTrustedMedia, signCompanyMedia, trySignCompanyMedia } from './trusted-media'

describe('trusted company media', () => {
  const saved = { ...process.env }
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://media.example.test'
    process.env.PUBLIC_BASE_URL = 'https://api.example.test'
  })
  afterEach(() => { process.env = { ...saved }; jest.restoreAllMocks() })

  it('accepts only the configured media origin and requested tenant path', () => {
    expect(trustedMediaUrl('https://media.example.test/media/companies/7/house.pdf', 7, true).hostname).toBe('media.example.test')
    expect(() => trustedMediaUrl('https://media.example.test/media/companies/8/house.pdf', 7, true)).toThrow()
    expect(() => trustedMediaUrl('https://untrusted.example.test/media/companies/7/house.pdf', 7, true)).toThrow()
    expect(() => trustedMediaUrl('https://media.example.test/media/companies/7/a%2Fb.pdf', 7, true)).toThrow()
  })

  it('never sends internal credentials to an untrusted origin', async () => {
    const fetchMock = jest.spyOn(global, 'fetch')
    await expect(readTrustedMedia('https://untrusted.example.test/media/companies/7/house.pdf', 'test-only', 100, 1000, 7)).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects oversized streams without trusting content-length and disables redirects', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(new Uint8Array(10)))
    await expect(readTrustedMedia('https://media.example.test/media/companies/7/house.pdf', 'test-only', 5, 1000, 7)).rejects.toThrow('size limit')
    expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'error' }))
  })
  it('cannot sign another tenant’s media key', () => {
    expect(trySignCompanyMedia('https://media.example.test/media/companies/8/private.pdf', 7, 'test-only')).toBeNull()
    expect(trySignCompanyMedia('https://untrusted.example.test/media/companies/7/private.pdf', 7, 'test-only')).toBeNull()
    expect(new URL(signCompanyMedia('https://media.example.test/media/companies/7/private.pdf', 7, 'test-only')).searchParams.get('sig')).toBeTruthy()
  })
})
