import { CompanyService } from './company.service'

describe('CompanyService private property documents', () => {
  const buildService = (asset: any = { id: 1 }) => {
    const prisma = {
      company_assets: { findFirst: jest.fn().mockResolvedValue(asset) },
    }
    const storage = { uploadCompanyAsset: jest.fn() }
    const service = new CompanyService(
      prisma as any,
      {} as any,
      storage as any,
      {} as any,
      {} as any,
    )
    return { service, prisma, storage }
  }

  it('recognizes only registered company PDF keys for private server-side access', async () => {
    const { service, prisma } = buildService()

    await expect(
      service.canAccessPrivateMedia('companies/7/property-brochure.pdf'),
    ).resolves.toBe(true)
    expect(prisma.company_assets.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          company_id: 7,
          source: 'media-library',
          source_ref: 'companies/7/property-brochure.pdf',
          file_type: 'pdf',
        }),
      }),
    )
  })

  it('rejects malformed or traversal-like object keys without querying the database', async () => {
    const { service, prisma } = buildService()

    await expect(service.canAccessPrivateMedia('companies/7/../secret.pdf')).resolves.toBe(false)
    await expect(service.canAccessPrivateMedia('other/7/file.pdf')).resolves.toBe(false)
    expect(prisma.company_assets.findFirst).not.toHaveBeenCalled()
  })

  it('rejects legacy public document uploads before writing them to static storage', async () => {
    const { service, storage } = buildService()

    await expect(
      service.uploadAsset(7, {
        originalname: 'property-brochure.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('not-a-real-pdf'),
      }),
    ).rejects.toThrow('private media library')
    expect(storage.uploadCompanyAsset).not.toHaveBeenCalled()
  })
})
