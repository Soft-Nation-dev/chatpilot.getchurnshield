import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from 'src/prisma/prisma.service'
import { GraphApiService } from 'src/social/services/graph-api.service'
import { SocialAccountService } from 'src/social/services/social-account.service'
import { SOCIAL_PLATFORM } from 'src/social/constants/social.constants'
import { NotificationsService } from 'src/notifications/notifications.service'

const PUBLISH_ENABLED =
  (process.env.CONTENT_PUBLISH_ENABLED || 'true') !== 'false'

@Injectable()
export class ContentPublisherService {
  private readonly logger = new Logger(ContentPublisherService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: GraphApiService,
    private readonly socialAccountService: SocialAccountService,
    private readonly notifications: NotificationsService,
  ) {}

  async publish(postId: number): Promise<string> {
    const post = await this.prisma.content_posts.findUnique({
      where: { id: postId },
    })

    if (!post) return 'not_found'
    if (post.status === 'publishing') return 'already_processing'
    if (!['approved', 'scheduled', 'published'].includes(post.status)) return 'not_approved'

    const platforms = (post.platforms || 'facebook,instagram')
      .split(',')
      .map(p => p.trim())
      .filter(Boolean)

    const wantsFacebook = platforms.includes(SOCIAL_PLATFORM.FACEBOOK)
    const wantsInstagram = platforms.includes(SOCIAL_PLATFORM.INSTAGRAM)
    const alreadyComplete =
      (!wantsFacebook || Boolean(post.fb_post_id)) &&
      (!wantsInstagram || Boolean(post.ig_post_id))

    if (post.status === 'published' && alreadyComplete) {
      return 'already_published'
    }

    // One worker owns the attempt before it can expose media or contact Meta.
    // A crash leaves a visible publishing state for reconciliation.
    const claim = await this.prisma.content_posts.updateMany({
      where: { id: postId, status: post.status, updated_at: post.updated_at },
      data: { status: 'publishing' },
    })
    if (claim.count !== 1) return 'already_processing'

    if (!PUBLISH_ENABLED) {
      await this.fail(
        postId,
        'publishing disabled by configuration',
        post.company_id,
      )
      return 'disabled'
    }

    const accounts = await this.prisma.social_accounts.findMany({
      where: { company_id: post.company_id, is_active: true },
    })

    if (!accounts.length) {
      await this.fail(postId, 'no connected social account', post.company_id)
      return 'no_account'
    }

    const message = [post.caption, post.hashtags].filter(Boolean).join('\n\n')
    const imageUrl = this.firstImage(post.image_urls)
    const mediaAsset = imageUrl
      ? await this.prisma.company_assets.findFirst({
          where: { company_id: post.company_id, file_url: imageUrl },
          select: { id: true, is_public: true, file_type: true, mime_type: true },
        })
      : null
    if (imageUrl && (!mediaAsset || mediaAsset.file_type !== 'image' ||
        /\.pdf(?:$|\?)/i.test(imageUrl) || mediaAsset.mime_type === 'application/pdf')) {
      await this.fail(postId, 'Use a registered marketing image owned by this company', post.company_id)
      return 'failed'
    }
    const mediaWasPublic = Boolean(mediaAsset?.is_public)
    if (mediaAsset && !mediaWasPublic) {
      await this.prisma.company_assets.update({
        where: { id: mediaAsset.id },
        data: { is_public: true, published_at: new Date() },
      })
    }
    const errors: string[] = []
    let fbPostId: string | null = post.fb_post_id
    let igPostId: string | null = post.ig_post_id

    try {
      if (wantsFacebook && !fbPostId) {
        const account = accounts.find(
          a => a.platform === SOCIAL_PLATFORM.FACEBOOK,
        )
        if (account) {
          const result = await this.graph.publishPagePost(
            account.page_id || account.external_id,
            message,
            imageUrl,
            this.socialAccountService.token(account),
          )
          if (result.success) {
            fbPostId = result.data?.post_id ?? result.data?.id ?? null
            if (fbPostId) await this.prisma.content_posts.update({ where: { id: postId }, data: { fb_post_id: fbPostId } })
          } else {
            errors.push(`facebook: ${result.error}`)
            if (result.isAuthError) {
              await this.socialAccountService.deactivate(
                account.id,
                result.error ?? 'oauth error',
              )
            }
          }
        } else {
          errors.push('facebook: no connected account')
        }
      }

      if (wantsInstagram && !igPostId) {
        const account = accounts.find(
          a => a.platform === SOCIAL_PLATFORM.INSTAGRAM,
        )
        if (account) {
          if (!imageUrl) {
            errors.push('instagram: an image is required')
          } else {
            const result = await this.graph.publishInstagramPost(
              account.ig_user_id || account.external_id,
              message,
              imageUrl,
              this.socialAccountService.token(account),
            )
            if (result.success) {
              igPostId = result.data?.id ?? null
              if (igPostId) await this.prisma.content_posts.update({ where: { id: postId }, data: { ig_post_id: igPostId } })
            } else {
              errors.push(`instagram: ${result.error}`)
              if (result.isAuthError) {
                await this.socialAccountService.deactivate(
                  account.id,
                  result.error ?? 'oauth error',
                )
              }
            }
          }
        } else {
          errors.push('instagram: no connected account')
        }
      }

    } catch (error) {
      if (mediaAsset && !mediaWasPublic && !fbPostId && !igPostId) {
        await this.prisma.company_assets.update({ where: { id: mediaAsset.id }, data: { is_public: false, published_at: null } })
      }
      throw error
    }

    if (!fbPostId && !igPostId) {
      if (mediaAsset && !mediaWasPublic) {
        await this.prisma.company_assets.update({ where: { id: mediaAsset.id }, data: { is_public: false, published_at: null } })
      }
      await this.fail(
        postId,
        errors.join(' | ') || 'no platform published',
        post.company_id,
      )
      return 'failed'
    }

    await this.prisma.content_posts.update({
      where: { id: postId },
      data: {
        status: 'published',
        published_at: post.published_at ?? new Date(),
        fb_post_id: fbPostId,
        ig_post_id: igPostId,
        error: errors.length ? errors.join(' | ') : null,
      },
    })

    this.logger.log(
      `Published content post ${postId} (fb=${fbPostId ?? '-'} ig=${igPostId ?? '-'})`,
    )

    const completedAllRequestedPlatforms =
      (!wantsFacebook || Boolean(fbPostId)) &&
      (!wantsInstagram || Boolean(igPostId))

    await this.notifications.create({
      companyId: post.company_id,
      type: completedAllRequestedPlatforms
        ? 'content_published'
        : 'content_partially_published',
      severity: completedAllRequestedPlatforms ? 'success' : 'warning',
      title: completedAllRequestedPlatforms
        ? 'Content published'
        : 'Content partially published',
      message: completedAllRequestedPlatforms
        ? 'Your approved post was published to every selected platform.'
        : `The post was published to at least one platform, but another platform needs attention: ${errors.join(' | ')}`,
      entity: 'content',
      entityId: postId,
      dedupeKey: `content-publish:${postId}:${completedAllRequestedPlatforms ? 'complete' : 'partial'}`,
    })

    return completedAllRequestedPlatforms ? 'published' : 'partially_published'
  }

  async publishDue(): Promise<number> {
    const due = await this.prisma.content_posts.findMany({
      where: {
        status: { in: ['approved', 'scheduled'] },
        scheduled_at: { not: null, lte: new Date() },
      },
      select: { id: true },
      take: 25,
    })

    let published = 0
    for (const post of due) {
      try {
        const result = await this.publish(post.id)
        if (result === 'published') published++
      } catch (error) {
        this.logger.error(
          `Failed to publish content post ${post.id}`,
          error?.message,
        )
      }
    }

    return published
  }

  private firstImage(imageUrls: string | null): string | null {
    if (!imageUrls) return null
    const first = imageUrls
      .split(',')
      .map(u => u.trim())
      .filter(Boolean)[0]
    return first ?? null
  }

  private async fail(postId: number, reason: string, companyId?: number) {
    await this.prisma.content_posts.update({
      where: { id: postId },
      data: { status: 'failed', error: reason.slice(0, 1000) },
    })
    if (companyId) {
      await this.notifications.create({
        companyId,
        type: 'content_publish_failed',
        severity: 'error',
        title: 'Content publishing needs attention',
        message: reason,
        entity: 'content',
        entityId: postId,
        dedupeKey: `content-publish:${postId}:failed`,
      })
    }
  }
}
