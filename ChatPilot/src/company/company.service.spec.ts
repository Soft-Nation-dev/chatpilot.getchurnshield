import { CompanyService } from './company.service'
import { createSignedMediaUrl } from 'src/common/media-access'

describe('CompanyService private media access', () => {
  const secret = 'unit-test-media-secret'
  const previousFrontend = process.env.FRONTEND_URL
  beforeEach(() => { process.env.FRONTEND_URL = 'https://cdn.example.test' })
  afterEach(() => { if (previousFrontend === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = previousFrontend })
  const buildService = (asset: any = { id: 1, is_public: false }) => {
    const prisma = {
      company_assets: {
        findFirst: jest.fn().mockResolvedValue(asset),
        findMany: jest.fn().mockResolvedValue([{ file_url: 'https://cdn.example.test/media/companies/7/house.jpg', is_public: false }]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    }
    const storage = { uploadCompanyAsset: jest.fn() }
    const service = new CompanyService(prisma as any, {} as any, storage as any, {} as any, {} as any, { chatPilotApiKey: secret } as any)
    return { service, prisma, storage }
  }

  it('recognizes only registered company PDF keys for private server-side access', async () => {
    const { service, prisma } = buildService()
    await expect(service.canAccessPrivateMedia('companies/7/property-brochure.pdf')).resolves.toBe(true)
    expect(prisma.company_assets.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ company_id: 7, source: 'media-library', source_ref: 'companies/7/property-brochure.pdf', file_type: 'pdf' }),
    }))
  })

  it('rejects malformed or traversal-like object keys without querying the database', async () => {
    const { service, prisma } = buildService()
    await expect(service.canAccessPrivateMedia('companies/7/../secret.pdf')).resolves.toBe(false)
    await expect(service.canAccessPrivateMedia('other/7/file.pdf')).resolves.toBe(false)
    expect(prisma.company_assets.findFirst).not.toHaveBeenCalled()
  })

  it('allows valid short-lived preview signatures for registered private assets', async () => {
    const { service } = buildService()
    const signed = new URL(createSignedMediaUrl('https://cdn.example.test/media/companies/7/house.jpg', secret))
    await expect(service.canAccessMedia('companies/7/house.jpg', signed.searchParams.get('exp') || undefined, signed.searchParams.get('sig') || undefined))
      .resolves.toEqual({ allowed: true, is_public: false })
  })

  it('allows published assets without a preview signature', async () => {
    const { service } = buildService({ id: 1, is_public: true })
    await expect(service.canAccessMedia('companies/7/house.jpg')).resolves.toEqual({ allowed: true, is_public: true })
  })

  it('rejects unregistered, malformed and unsigned private assets', async () => {
    const { service } = buildService(null)
    await expect(service.canAccessMedia('companies/7/house.jpg')).resolves.toEqual({ allowed: false, is_public: false })
    await expect(service.canAccessMedia('companies/7/../secret.pdf')).resolves.toEqual({ allowed: false, is_public: false })
  })

  it('creates signed previews only for assets belonging to the requested company', async () => {
    const { service } = buildService()
    const url = 'https://cdn.example.test/media/companies/7/house.jpg'
    const result = await service.createPreviewUrls(7, [url])
    expect(result.preview_urls[url]).toContain('sig=')
    expect(result.public_urls).toEqual([])
  })

  it('prevents deletion of an asset already published to a public post', async () => {
    const { service, prisma } = buildService({ id: 1, is_public: true })
    await expect(service.unregisterExternalMedia(7, 'https://cdn.example.test/media/companies/7/house.jpg')).rejects.toThrow('published')
    expect(prisma.company_assets.deleteMany).not.toHaveBeenCalled()
  })

  it('rejects legacy public document uploads before writing them to static storage', async () => {
    const { service, storage } = buildService()
    await expect(service.uploadAsset(7, { originalname: 'property-brochure.pdf', mimetype: 'application/pdf', buffer: Buffer.from('not-a-real-pdf') } as any)).rejects.toThrow('private media library')
    expect(storage.uploadCompanyAsset).not.toHaveBeenCalled()
  })
  it('keeps PDFs private even if a legacy publication flag is true', async () => {
    const { service } = buildService({ id: 1, is_public: true, file_type: 'pdf' })
    await expect(service.canAccessMedia('companies/7/house.pdf')).resolves.toEqual({ allowed: false, is_public: false })
  })

  it('does not sign a foreign tenant URL even if legacy asset metadata is incorrect', async () => {
    const { service, prisma } = buildService()
    const url = 'https://cdn.example.test/media/companies/8/private.pdf'
    prisma.company_assets.findMany.mockResolvedValue([{ file_url: url, is_public: false }])
    await expect(service.createPreviewUrls(7, [url])).resolves.toEqual({ preview_urls: {}, public_urls: [] })
  })
})
