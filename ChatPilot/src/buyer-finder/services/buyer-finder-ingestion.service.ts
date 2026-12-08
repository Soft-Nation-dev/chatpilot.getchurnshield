import { createHash } from 'crypto'
import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import { AiRoutingService } from '../../ai-routing/ai-routing.service'
import { AiWorkload } from '../../ai-routing/ai-routing.types'
import { runActor } from '../../leads/scrapers/apify-client'
import { scraperConfig } from '../../leads/scrapers/scraper-config'
import { extractPhone, normalizeNgPhone } from '../../leads/scrapers/extract'
import { parseState } from '../../leads/scrapers/location'
import { buyerFinderPublicDiscoveryEnabled } from '../buyer-finder.constants'
import { BuyerFinderConnectedSourceService } from './buyer-finder-connected-source.service'

type JsonRow = Record<string, any>

type PostFetchPlan = {
  backfill: boolean
  since: Date
  limit: number
}

type PostFetchResult = {
  rows: JsonRow[]
  succeeded: boolean
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

@Injectable()
export class BuyerFinderIngestionService {
  private readonly logger = new Logger(BuyerFinderIngestionService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiRouting: AiRoutingService,
    private readonly connectedSource: BuyerFinderConnectedSourceService,
  ) {}

  startRun(input: {
    kind: string
    jobId: string
    attempt: number
    maxAttempts: number
  }) {
    return this.prisma.buyer_finder_runs.create({
      data: {
        kind: input.kind,
        status: 'running',
        job_id: input.jobId || null,
        attempt: input.attempt,
        max_attempts: input.maxAttempts,
      },
    })
  }

  completeRun(runId: number, summary: unknown) {
    return this.prisma.buyer_finder_runs.update({
      where: { id: runId },
      data: {
        status: 'succeeded',
        summary: summary as any,
        completed_at: new Date(),
      },
    })
  }

  failRun(runId: number, error: unknown) {
    return this.prisma.buyer_finder_runs.update({
      where: { id: runId },
      data: {
        status: 'failed',
        error_message: (error instanceof Error
          ? error.message
          : String(error)
        ).slice(0, 2000),
        completed_at: new Date(),
      },
    })
  }

  async discover(): Promise<{
    states: number
    accounts: number
    connectedAccounts: number
    publicFallback: boolean
  }> {
    const settings = await this.prisma.buyer_finder_settings.findMany({
      where: { enabled: true },
      select: { id: true, company_id: true, target_states: true },
    })
    const connected = await this.connectedSource.sync(settings)
    const fallbackSettings = settings.filter(
      setting => !connected.companyIds.has(setting.company_id),
    )
    const states = [
      ...new Set(fallbackSettings.flatMap(row => row.target_states)),
    ]
    let accounts = connected.accounts
    if (buyerFinderPublicDiscoveryEnabled()) {
      for (const state of states) {
        accounts += await this.discoverInstagram(state)
        accounts += await this.discoverFacebook(state)
      }
    }
    if (settings.length) {
      await this.prisma.buyer_finder_settings.updateMany({
        where: { id: { in: settings.map(row => row.id) } },
        data: { last_discovery_at: new Date() },
      })
    }
    return {
      states: states.length,
      accounts,
      connectedAccounts: connected.accounts,
      publicFallback: buyerFinderPublicDiscoveryEnabled(),
    }
  }

  async scan(): Promise<{
    accounts: number
    posts: number
    commentIds: number[]
    backfilledAccounts: number
    revisitedPosts: number
  }> {
    const settings = await this.prisma.buyer_finder_settings.findMany({
      where: { enabled: true },
      select: {
        id: true,
        company_id: true,
        target_states: true,
        min_post_comments: true,
      },
    })
    if (!settings.length) {
      return {
        accounts: 0,
        posts: 0,
        commentIds: [],
        backfilledAccounts: 0,
        revisitedPosts: 0,
      }
    }
    const connected = await this.connectedSource.sync(settings)
    const fallbackCompanyIds = settings
      .filter(setting => !connected.companyIds.has(setting.company_id))
      .map(setting => setting.company_id)
    const states = [...new Set(settings.flatMap(row => row.target_states))]
    const settingsByCompany = new Map(
      settings.map(setting => [setting.company_id, setting]),
    )
    const fallbackMinComments = Math.min(
      ...settings.map(row => row.min_post_comments),
    )
    const accounts = await this.prisma.buyer_finder_accounts.findMany({
      where: {
        OR: [
          {
            source: 'connected_social',
            company_id: { in: settings.map(setting => setting.company_id) },
            status: { in: ['active', 'api_error', 'rate_limited'] },
          },
          ...(buyerFinderPublicDiscoveryEnabled() && fallbackCompanyIds.length
            ? [
                {
                  source: 'public',
                  states: { hasSome: states },
                  status: 'active',
                },
              ]
            : []),
        ],
      },
      orderBy: [{ last_scanned_at: 'asc' }, { id: 'asc' }],
    })
    // A prior scan may have committed its checkpoint before Redis accepted the jobs.
    const pending = await this.prisma.buyer_finder_comments.findMany({
      where: {
        status: 'pending',
        post: { account_id: { in: accounts.map(account => account.id) } },
      },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      take: 250,
      select: { id: true },
    })
    const commentIds = pending.map(comment => comment.id)
    let posts = 0
    let backfilledAccounts = 0
    let revisitedPosts = 0
    const now = new Date()
    for (const account of accounts) {
      const plan = this.postFetchPlan(account, now)
      const fetched = await this.fetchPosts(account, plan)
      const minComments = account.company_id
        ? settingsByCompany.get(account.company_id)?.min_post_comments ||
          fallbackMinComments
        : fallbackMinComments
      const commentTargets = new Map<
        number,
        { post: any; rawExternalId: string }
      >()

      for (const item of fetched.rows) {
        const normalized = this.normalizePost(
          item,
          account.platform,
          plan.since,
        )
        if (!normalized) continue
        const post = await this.prisma.buyer_finder_posts.upsert({
          where: {
            platform_external_id: {
              platform: account.platform,
              external_id: normalized.externalId,
            },
          },
          create: {
            account_id: account.id,
            platform: account.platform,
            external_id: normalized.externalId,
            post_url: normalized.url,
            caption: normalized.caption,
            published_at: normalized.publishedAt,
            comment_count: normalized.commentCount,
            eligible_until: normalized.eligibleUntil,
            raw_payload: item as any,
          },
          update: {
            account_id: account.id,
            post_url: normalized.url,
            caption: normalized.caption,
            published_at: normalized.publishedAt,
            comment_count: normalized.commentCount,
            eligible_until: normalized.eligibleUntil,
            raw_payload: item as any,
          },
        })
        posts += 1
        if (normalized.commentCount >= minComments) {
          commentTargets.set(post.id, {
            post,
            rawExternalId: normalized.rawExternalId,
          })
        }
      }

      const revisitBefore = new Date(
        now.getTime() -
          this.hours('BUYER_FINDER_COMMENT_RESCAN_HOURS', 2) * HOUR_MS,
      )
      const activePosts = await this.prisma.buyer_finder_posts.findMany({
        where: {
          account_id: account.id,
          eligible_until: { gte: now },
          OR: [
            { last_comments_scan_at: null },
            { last_comments_scan_at: { lte: revisitBefore } },
          ],
        },
        orderBy: [{ last_comments_scan_at: 'asc' }, { published_at: 'desc' }],
        take: this.limit('BUYER_FINDER_ACTIVE_POST_RESCAN_LIMIT', 25),
      })
      for (const post of activePosts) {
        if (commentTargets.has(post.id)) continue
        const rawExternalId = this.rawPostExternalId(post)
        if (!rawExternalId) continue
        commentTargets.set(post.id, { post, rawExternalId })
        revisitedPosts += 1
      }

      let commentsComplete = true
      for (const { post, rawExternalId } of commentTargets.values()) {
        if (post.context_status !== 'ready') {
          await this.enrichPostContext(post.id)
        }
        const comments = await this.fetchComments(account, {
          url: post.post_url,
          externalId: rawExternalId,
        })
        for (const raw of comments.rows) {
          const value = this.normalizeComment(raw, account.platform)
          if (!value) continue
          if (value.authorExternalId === account.external_id) continue
          const saved = await this.prisma.buyer_finder_comments.upsert({
            where: {
              platform_external_id: {
                platform: account.platform,
                external_id: value.externalId,
              },
            },
            create: {
              post_id: post.id,
              platform: account.platform,
              external_id: value.externalId,
              author_external_id: value.authorExternalId,
              author_name: value.authorName,
              author_handle: value.authorHandle,
              author_profile_url: value.authorProfileUrl,
              author_bio: value.authorBio,
              comment_text: value.text,
              phone_normalized: value.phone,
              commented_at: value.commentedAt,
              raw_payload: raw as any,
            },
            update: {
              author_name: value.authorName,
              author_handle: value.authorHandle,
              author_profile_url: value.authorProfileUrl,
              author_bio: value.authorBio,
              comment_text: value.text,
              phone_normalized: value.phone,
              commented_at: value.commentedAt,
              raw_payload: raw as any,
            },
          })
          if (saved.status === 'pending') commentIds.push(saved.id)
        }
        if (!comments.succeeded) {
          commentsComplete = false
          continue
        }
        await this.prisma.buyer_finder_posts.update({
          where: { id: post.id },
          data: { last_comments_scan_at: new Date() },
        })
      }
      if (fetched.succeeded && commentsComplete) {
        await this.prisma.buyer_finder_accounts.update({
          where: { id: account.id },
          data: {
            last_scanned_at: now,
            ...(plan.backfill ? { backfill_completed_at: now } : {}),
          },
        })
        if (plan.backfill) backfilledAccounts += 1
      }
    }
    await this.prisma.buyer_finder_settings.updateMany({
      where: { id: { in: settings.map(row => row.id) } },
      data: { last_scan_at: new Date() },
    })
    return {
      accounts: accounts.length,
      posts,
      commentIds: [...new Set(commentIds)],
      backfilledAccounts,
      revisitedPosts,
    }
  }

  private async discoverInstagram(state: string) {
    const rows = await runActor<JsonRow>(scraperConfig.apify.instagramActor, {
      search: `${state} real estate`,
      searchType: 'user',
      resultsType: 'details',
      searchLimit: scraperConfig.apify.buyerFinderMaxAccountsPerState,
      resultsLimit: scraperConfig.apify.buyerFinderMaxAccountsPerState,
      addParentData: false,
    })
    let saved = 0
    for (const row of rows) {
      const followers = this.number(
        row.followersCount,
        row.followers,
        row.edge_followed_by?.count,
      )
      const externalId = this.string(row.id, row.username)
      const url = this.string(
        row.url,
        row.profileUrl,
        row.username && `https://instagram.com/${row.username}`,
      )
      if (!externalId || !url || followers < 3000) continue
      await this.saveAccount({
        platform: 'instagram',
        externalId,
        url,
        state,
        followers,
        row,
      })
      saved += 1
    }
    return saved
  }

  private async discoverFacebook(state: string) {
    const searchQueries = [
      `${state} Real Estate`,
      `${state} Properties`,
      `${state} Land for Sale`,
    ]
    const rows = await runActor<JsonRow>(scraperConfig.apify.fbSearchActor, {
      searchQueries,
      maxPages: scraperConfig.apify.buyerFinderMaxAccountsPerState,
      maxResults: scraperConfig.apify.buyerFinderMaxAccountsPerState,
    })
    let saved = 0
    for (const row of rows) {
      const followers = this.number(
        row.followers,
        row.followersCount,
        row.likes,
        row.likesCount,
      )
      const externalId = this.string(
        row.id,
        row.pageId,
        row.url,
        row.facebookUrl,
      )
      const url = this.string(row.url, row.facebookUrl, row.pageUrl)
      const accountType = String(row.type || row.category || '').toLowerCase()
      const publicGroup =
        accountType.includes('group') && row.isPublic !== false
      if (!externalId || !url || (!publicGroup && followers < 3000)) continue
      await this.saveAccount({
        platform: 'facebook',
        externalId,
        url,
        state,
        followers,
        row,
      })
      saved += 1
    }
    return saved
  }

  private async saveAccount(input: {
    platform: string
    externalId: string
    url: string
    state: string
    followers: number
    row: JsonRow
  }) {
    const existing = await this.prisma.buyer_finder_accounts.findUnique({
      where: {
        platform_external_id: {
          platform: input.platform,
          external_id: input.externalId,
        },
      },
    })
    const states = [...new Set([...(existing?.states || []), input.state])]
    return this.prisma.buyer_finder_accounts.upsert({
      where: {
        platform_external_id: {
          platform: input.platform,
          external_id: input.externalId,
        },
      },
      create: {
        platform: input.platform,
        external_id: input.externalId,
        profile_url: input.url,
        display_name: this.string(
          input.row.name,
          input.row.fullName,
          input.row.title,
        ),
        handle: this.string(input.row.username, input.row.handle),
        states,
        follower_count: input.followers,
        account_type: this.string(input.row.type, input.row.category),
      },
      update: {
        profile_url: input.url,
        display_name: this.string(
          input.row.name,
          input.row.fullName,
          input.row.title,
        ),
        handle: this.string(input.row.username, input.row.handle),
        states,
        follower_count: input.followers,
        account_type: this.string(input.row.type, input.row.category),
        status: 'active',
      },
    })
  }

  private postFetchPlan(account: any, now: Date): PostFetchPlan {
    const backfill = !account.backfill_completed_at
    if (backfill) {
      return {
        backfill: true,
        since: new Date(
          now.getTime() - this.days('BUYER_FINDER_BACKFILL_DAYS', 90) * DAY_MS,
        ),
        limit: this.limit('BUYER_FINDER_BACKFILL_POST_LIMIT', 100),
      }
    }

    const overlapHours = this.hours('BUYER_FINDER_SCAN_OVERLAP_HOURS', 2)
    const lastScan = account.last_scanned_at || now
    return {
      backfill: false,
      since: new Date(lastScan.getTime() - overlapHours * HOUR_MS),
      limit: this.limit('BUYER_FINDER_INCREMENTAL_POST_LIMIT', 25),
    }
  }

  private async fetchPosts(
    account: any,
    plan: PostFetchPlan,
  ): Promise<PostFetchResult> {
    if (account.source === 'connected_social') {
      return this.connectedSource.fetchPosts(account, {
        since: plan.since,
        limit: plan.limit,
      })
    }
    const ageHours = Math.max(
      1,
      Math.ceil((Date.now() - plan.since.getTime()) / HOUR_MS),
    )
    if (account.platform === 'instagram') {
      const rows = await runActor<JsonRow>(scraperConfig.apify.instagramActor, {
        directUrls: [account.profile_url],
        resultsType: 'posts',
        resultsLimit: plan.limit,
        onlyPostsNewerThan: `${ageHours} hours`,
        skipPinnedPosts: true,
      })
      return { rows, succeeded: true }
    }
    const rows = await runActor<JsonRow>(scraperConfig.apify.postsActor, {
      startUrls: [{ url: account.profile_url }],
      resultsLimit: plan.limit,
      maxPosts: plan.limit,
      onlyPostsNewerThan: `${ageHours} hours`,
    })
    return { rows, succeeded: true }
  }

  private fetchComments(
    account: any,
    post: { url: string; externalId: string },
  ) {
    if (account.source === 'connected_social') {
      return this.connectedSource.fetchComments(account, post.externalId)
    }
    if (account.platform === 'instagram') {
      return runActor<JsonRow>(scraperConfig.apify.instagramActor, {
        directUrls: [post.url],
        resultsType: 'comments',
        resultsLimit: scraperConfig.apify.buyerFinderMaxCommentsPerPost,
        isNewestComments: true,
      }).then(rows => ({ rows, succeeded: true }))
    }
    return runActor<JsonRow>(scraperConfig.apify.fbCommentsActor, {
      startUrls: [{ url: post.url }],
      resultsLimit: scraperConfig.apify.buyerFinderMaxCommentsPerPost,
      onlyCommentsNewerThan: '2 days',
      includeNestedComments: false,
    }).then(rows => ({ rows, succeeded: true }))
  }

  private normalizePost(row: JsonRow, platform: string, since: Date) {
    const url = this.string(
      row.url,
      row.postUrl,
      row.facebookUrl,
      row.displayUrl,
      row.permalink,
      row.permalink_url,
    )
    const externalId = this.string(row.id, row.postId, row.shortCode, url)
    if (!url || !externalId) return null
    const publishedAt = this.date(
      row.timestamp,
      row.takenAt,
      row.time,
      row.createdAt,
      row.created_time,
    )
    if (publishedAt && publishedAt.getTime() < since.getTime()) {
      return null
    }
    return {
      rawExternalId: externalId,
      externalId: `${platform}-${externalId}`,
      url,
      caption: this.string(row.caption, row.text, row.message, row.description),
      publishedAt,
      commentCount: this.number(
        row.commentsCount,
        row.commentCount,
        row.comments_count,
        row.comments?.summary?.total_count,
        row.comments?.length,
      ),
      eligibleUntil: publishedAt
        ? new Date(
            publishedAt.getTime() +
              this.days('BUYER_FINDER_COMMENT_MONITOR_DAYS', 7) * DAY_MS,
          )
        : new Date(
            Date.now() +
              this.days('BUYER_FINDER_COMMENT_MONITOR_DAYS', 7) * DAY_MS,
          ),
    }
  }

  private rawPostExternalId(post: any) {
    const raw = (post.raw_payload || {}) as JsonRow
    return (
      this.string(raw.id, raw.postId, raw.shortCode) ||
      (String(post.external_id || '').startsWith(`${post.platform}-`)
        ? String(post.external_id).slice(String(post.platform).length + 1)
        : this.string(post.external_id))
    )
  }

  private normalizeComment(row: JsonRow, platform: string) {
    const text = this.string(row.text, row.commentText, row.message)
    if (!text) return null
    const owner = row.owner || row.user || row.author || row.from || {}
    const authorHandle = this.string(
      owner.username,
      row.username,
      row.authorUsername,
    )
    const authorExternalId = this.string(
      owner.id,
      row.authorId,
      row.userId,
      authorHandle,
    )
    const rawId = this.string(row.id, row.commentId, row.url)
    const externalId =
      rawId ||
      createHash('sha256')
        .update(`${platform}|${authorExternalId || ''}|${text}`)
        .digest('hex')
    const phoneText = extractPhone(
      text,
      this.string(owner.biography, row.authorBio) || '',
    )
    const normalizedPhone = normalizeNgPhone(phoneText)
    return {
      externalId: `${platform}-${externalId}`,
      authorExternalId,
      authorName: this.string(owner.fullName, owner.name, row.authorName),
      authorHandle,
      authorProfileUrl: this.string(
        owner.profileUrl,
        row.profileUrl,
        row.authorProfileUrl,
      ),
      authorBio: this.string(owner.biography, row.authorBio),
      text,
      phone: normalizedPhone
        ? BigInt(normalizedPhone.replace(/\D/g, ''))
        : null,
      commentedAt: this.date(row.timestamp, row.createdAt, row.time),
    }
  }

  private async enrichPostContext(postId: number) {
    const post = await this.prisma.buyer_finder_posts.findUnique({
      where: { id: postId },
    })
    if (!post) return
    const fallbackState = parseState(post.caption || '')
    const propertyMatch = (post.caption || '').match(
      /\b(\d+[- ]?bedroom\s+)?(duplex|bungalow|apartment|flat|terrace|land|plot|house|office|shop|warehouse)\b/i,
    )
    let propertyType = propertyMatch?.[0] || null
    let location = fallbackState
    try {
      const result = await this.aiRouting.generate({
        workload: AiWorkload.BuyerFinder,
        routingKey: `buyer-finder-post:${post.platform}:${post.external_id}`,
        temperature: 0,
        maxOutputTokens: 120,
        system:
          'Extract real-estate context. Return strict JSON only: {"property_type":string|null,"specific_location":string|null}. Never invent missing details.',
        prompt: (post.caption || '').slice(0, 1500),
      })
      const start = result.text.indexOf('{')
      const end = result.text.lastIndexOf('}')
      if (start >= 0 && end > start) {
        const value = JSON.parse(result.text.slice(start, end + 1))
        propertyType = String(value.property_type || '').trim() || propertyType
        location = String(value.specific_location || '').trim() || location
      }
    } catch {
      this.logger.debug(`Using deterministic context for post ${post.id}`)
    }
    await this.prisma.buyer_finder_posts.update({
      where: { id: post.id },
      data: {
        property_type: propertyType,
        specific_location: location,
        context_status: 'ready',
      },
    })
  }

  private string(...values: any[]): string | null {
    const value = values.find(item => typeof item === 'string' && item.trim())
    return value ? value.trim() : null
  }

  private number(...values: any[]): number {
    const value = values.find(item => Number.isFinite(Number(item)))
    return value === undefined ? 0 : Number(value)
  }

  private date(...values: any[]): Date | null {
    for (const value of values) {
      if (!value) continue
      const parsed = new Date(
        typeof value === 'number' && value < 10_000_000_000
          ? value * 1000
          : value,
      )
      if (!Number.isNaN(parsed.getTime())) return parsed
    }
    return null
  }

  private limit(key: string, fallback: number) {
    const value = Number(process.env[key])
    return Number.isInteger(value) && value > 0 ? value : fallback
  }

  private hours(key: string, fallback: number) {
    const value = Number(process.env[key])
    return Number.isFinite(value) && value > 0 ? value : fallback
  }

  private days(key: string, fallback: number) {
    return this.hours(key, fallback)
  }
}
