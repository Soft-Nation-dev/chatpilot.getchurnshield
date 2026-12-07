import { PropertyService } from './property.service'

describe('PropertyService tenant media isolation', () => {
  const original = process.env.FRONTEND_URL
  beforeEach(() => { process.env.FRONTEND_URL = 'https://cdn.example.test' })
  afterEach(() => { if (original === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = original })
  const own = 'https://cdn.example.test/media/companies/7/property.jpg'
  const foreign = 'https://cdn.example.test/media/companies/8/private.jpg'
  const setup = () => {
    const prisma = {
      properties: { create: jest.fn().mockResolvedValue({ company_id: 7, image_urls: own }),
        findMany: jest.fn().mockResolvedValue([{ company_id: 7, image_urls: foreign }]) },
      company_assets: { findMany: jest.fn().mockResolvedValue([{ file_url: own, file_type: 'image' }]) },
    }
    return { prisma, service: new PropertyService(prisma as any, { chatPilotApiKey: 'test-only' } as any) }
  }

  it('rejects foreign company URLs before persisting a property', async () => {
    const { prisma, service } = setup()
    await expect(service.create(7, { title: 'Property', image_urls: foreign })).rejects.toThrow()
    expect(prisma.properties.create).not.toHaveBeenCalled()
  })

  it('does not sign foreign links in existing records', async () => {
    const { service } = setup()
    expect((await service.list(7))[0].preview_image_urls).toEqual([])
  })

  it('signs registered same-company media', async () => {
    const { service } = setup()
    const created = await service.create(7, { title: 'Property', image_urls: own })
    expect(created.preview_image_urls[0]).toContain('sig=')
  })
})
