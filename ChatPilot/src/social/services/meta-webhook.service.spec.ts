import { MetaWebhookService } from './meta-webhook.service'
import { SOCIAL_EVENT_TYPE, SOCIAL_PLATFORM } from '../constants/social.constants'

describe('MetaWebhookService webhook idempotency', () => {
  const build = (createResult: any = { id: 41 }) => {
    const tx = {
      social_events: { create: jest.fn().mockResolvedValue(createResult) },
      content_posts: { update: jest.fn().mockResolvedValue({ id: 99 }) },
    }
    const prisma = {
      $transaction: jest.fn(async (callback: (client: any) => Promise<any>) => callback(tx)),
      content_posts: {
        findFirst: jest.fn().mockResolvedValue({ id: 99 }),
      },
    }
    const accounts = {
      resolveByExternalId: jest.fn().mockResolvedValue({ id: 8, company_id: 7 }),
      externalIdsForCompany: jest.fn().mockResolvedValue(new Set<string>()),
    }
    const queue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) }
    const service = new MetaWebhookService(prisma as any, accounts as any, queue as any)
    return { service, prisma, tx, accounts, queue }
  }

  const comment = {
    platform: SOCIAL_PLATFORM.FACEBOOK,
    eventType: SOCIAL_EVENT_TYPE.COMMENT,
    accountExternalId: 'page-7',
    externalId: 'comment-123',
    externalUserId: 'person-9',
    externalUserName: 'Example',
    postId: 'post-55',
    parentId: null,
    text: null,
  }

  it('increments the post comment count atomically with a newly inserted comment event', async () => {
    const { service, prisma, tx, queue } = build()

    await (service as any).persistAndQueue(comment)

    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(tx.social_events.create).toHaveBeenCalledTimes(1)
    expect(tx.content_posts.update).toHaveBeenCalledWith({
      where: { id: 99 },
      data: { comments_count: { increment: 1 } },
    })
    expect(queue.add).toHaveBeenCalledTimes(1)
  })

  it('does not increment the comment count or enqueue work for a duplicate webhook event', async () => {
    const duplicate = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
    const { service, tx, queue } = build()
    tx.social_events.create.mockRejectedValue(duplicate)

    await (service as any).persistAndQueue(comment)

    expect(tx.content_posts.update).not.toHaveBeenCalled()
    expect(queue.add).not.toHaveBeenCalled()
  })

  it('does not change a post comment count for a direct-message event', async () => {
    const { service, tx, queue } = build()
    const directMessage = {
      ...comment,
      eventType: SOCIAL_EVENT_TYPE.DM,
      externalId: 'message-456',
      postId: null,
    }

    await (service as any).persistAndQueue(directMessage)

    expect(tx.content_posts.update).not.toHaveBeenCalled()
    expect(queue.add).toHaveBeenCalledTimes(1)
  })
})
