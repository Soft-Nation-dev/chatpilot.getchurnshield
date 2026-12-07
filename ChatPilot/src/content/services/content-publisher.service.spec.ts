import { ContentPublisherService } from './content-publisher.service'
import { SOCIAL_PLATFORM } from 'src/social/constants/social.constants'

describe('ContentPublisherService media publication', () => {
  const buildService = (publishResult: any, assetPublic = false) => {
    const imageUrl = 'https://cdn.example.test/media/companies/7/marketing.jpg'
    const prisma = {
      content_posts: {
        findUnique: jest.fn().mockResolvedValue({
          id: 4, company_id: 7, status: 'approved', platforms: SOCIAL_PLATFORM.FACEBOOK,
          caption: 'New property', hashtags: '#property', image_urls: imageUrl,
          fb_post_id: null, ig_post_id: null, published_at: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      social_accounts: {
        findMany: jest.fn().mockResolvedValue([{
          id: 11, company_id: 7, platform: SOCIAL_PLATFORM.FACEBOOK,
          page_id: 'page-1', external_id: 'page-1',
        }]),
      },
      company_assets: {
        findFirst: jest.fn().mockResolvedValue({ id: 19, is_public: assetPublic, file_type: 'image', mime_type: 'image/jpeg' }),
        update: jest.fn().mockResolvedValue({}),
      },
    }
    const graph = { publishPagePost: jest.fn().mockResolvedValue(publishResult) }
    const socialAccountService = { token: jest.fn().mockReturnValue('test-access-token'), deactivate: jest.fn() }
    const notifications = { create: jest.fn().mockResolvedValue({}) }
    const service = new ContentPublisherService(prisma as any, graph as any, socialAccountService as any, notifications as any)
    return { service, prisma, graph }
  }

  it('skips provider and media writes when another worker claimed the post', async () => {
    const { service, prisma, graph } = buildService({ success: true })
    prisma.content_posts.updateMany.mockResolvedValue({ count: 0 })
    await expect(service.publish(4)).resolves.toBe('already_processing')
    expect(graph.publishPagePost).not.toHaveBeenCalled()
    expect(prisma.company_assets.update).not.toHaveBeenCalled()
  })

  it('publishes the media asset only as the explicit content publishing operation succeeds', async () => {
    const { service, prisma, graph } = buildService({ success: true, data: { post_id: 'facebook-post-1' } })
    await expect(service.publish(4)).resolves.toBe('published')
    expect(prisma.company_assets.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 19 }, data: expect.objectContaining({ is_public: true }),
    }))
    expect(graph.publishPagePost).toHaveBeenCalledWith('page-1', 'New property\n\n#property', 'https://cdn.example.test/media/companies/7/marketing.jpg', 'test-access-token')
    expect(prisma.content_posts.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'published' }),
    }))
    expect(prisma.content_posts.update).toHaveBeenNthCalledWith(1, {
      where: { id: 4 },
      data: { fb_post_id: 'facebook-post-1' },
    })
  })

  it('returns assets to private when no platform publishes them', async () => {
    const { service, prisma } = buildService({ success: false, error: 'Graph API rejected the post' })
    await expect(service.publish(4)).resolves.toBe('failed')
    expect(prisma.company_assets.update).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: expect.objectContaining({ is_public: true }) }))
    expect(prisma.company_assets.update).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: { is_public: false, published_at: null } }))
  })

  it('does not revoke assets that were public before a failed retry', async () => {
    const { service, prisma } = buildService({ success: false, error: 'Graph API rejected the post' }, true)
    await expect(service.publish(4)).resolves.toBe('failed')
    expect(prisma.company_assets.update).not.toHaveBeenCalled()
  })
  it('will not publish a PDF or foreign/unregistered media', async () => {
    const { service, prisma, graph } = buildService({ success: true, data: { post_id: 'test' } })
    prisma.company_assets.findFirst.mockResolvedValue({ id: 19, is_public: false, file_type: 'pdf', mime_type: 'application/pdf' })
    await expect(service.publish(4)).resolves.toBe('failed')
    prisma.company_assets.findFirst.mockResolvedValue(null)
    await expect(service.publish(4)).resolves.toBe('failed')
    expect(graph.publishPagePost).not.toHaveBeenCalled()
    expect(prisma.company_assets.update).not.toHaveBeenCalled()
  })
})
