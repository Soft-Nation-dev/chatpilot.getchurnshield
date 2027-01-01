import { createHash } from 'crypto'
import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import { AiRoutingService } from '../../ai-routing/ai-routing.service'
import { AiWorkload } from '../../ai-routing/ai-routing.types'
import { scraperConfig } from '../../leads/scrapers/scraper-config'
import { extractPhone, normalizeNgPhone } from '../../leads/scrapers/extract'
import {
  buyerFinderPublicDiscoveryEnabled,
  buyerFinderPublicRunEnabled,
} from '../buyer-finder.constants'
import { BuyerFinderConnectedSourceService } from './buyer-finder-connected-source.service'
import {
  reviewBuyerComment,
  citySearchName,
  citySearchTerm,
  inferredLocation,
  PUBLIC_POST_MAX_AGE_MS,
  publicCollectionTimestamp,
  publicGroupId,
  sharedPublicScope,
} from '../buyer-finder-policy'
import {
  BuyerFinderApifyService,
  BuyerFinderBudgetDeferredError,
  BuyerFinderSourceUnavailableError,
  publicSourceUrl,
} from './buyer-finder-apify.service'
import {
  citySearchTerms,
  publicPostScore,
  selectPublicPosts,
  sourceYieldScore,
} from '../buyer-finder-planner'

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
    private readonly apify: BuyerFinderApifyService,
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

  async discover(jobKey: string): Promise<{
    states: number
    accounts: number
    connectedAccounts: number
    publicFallback: boolean
  }> {
    const settings = await this.prisma.buyer_finder_settings.findMany({
      where: { enabled: true, company: { account_status: 'active' } },
      select: {
        id: true,
        company_id: true,
        target_states: true,
        last_discovery_at: true,
      },
    })
    const connected = await this.connectedSource.sync(settings)
    const fallbackSettings = settings.filter(
      setting =>
        !setting.last_discovery_at ||
        setting.last_discovery_at.getTime() < Date.now() - 7 * DAY_MS,
    )
    const states = [
      ...new Set(fallbackSettings.flatMap(row => row.target_states)),
    ]
    let accounts = connected.accounts
    if (buyerFinderPublicRunEnabled(jobKey)) {
      // One shared city-search account, not one scrape per subscriber. This
      // discovers current posts and public group links without a curated list.
      for (const state of [
        ...new Set(settings.flatMap(row => row.target_states)),
      ]) {
        await this.saveAccount({
          platform: 'facebook',
          externalId: `city-search:${state}`,
          url: 'https://www.facebook.com/',
          state,
          followers: 0,
          row: {
            name: `${citySearchName(state)} public property posts`,
            type: 'city_search',
          },
        })
      }
      for (const state of states) {
        // Defer broad page discovery until after city posts and comments. Four
        // up-front searches could otherwise consume the pilot budget before
        // collecting even one buyer comment.
        await this.saveAccount({
          platform: 'facebook',
          externalId: `page-discovery:${state}`,
          url: 'https://www.facebook.com/',
          state,
          followers: 0,
          row: {
            name: `${citySearchName(state)} public page discovery`,
            type: 'page_discovery',
          },
        })
        accounts += 1
      }
    }
    if (buyerFinderPublicRunEnabled(jobKey) && fallbackSettings.length) {
      await this.prisma.buyer_finder_settings.updateMany({
        where: { id: { in: fallbackSettings.map(row => row.id) } },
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

  async scan(jobKey: string): Promise<{
    accounts: number
    posts: number
    commentIds: number[]
    backfilledAccounts: number
    revisitedPosts: number
    failedAccounts?: number
    locations?: Array<{
      state: string
      posts: number
      comments: number
      enquiries: number
      cached: boolean
      budgetDeferred: boolean
      errors: number
    }>
  }> {
    const settings = await this.prisma.buyer_finder_settings.findMany({
      where: { enabled: true, company: { account_status: 'active' } },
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
    await this.connectedSource.sync(settings)
    const fallbackCompanyIds = settings.map(setting => setting.company_id)
    const states = [
      ...new Set(
        settings
          .filter(row => fallbackCompanyIds.includes(row.company_id))
          .flatMap(row => row.target_states),
      ),
    ]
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
          ...(buyerFinderPublicRunEnabled(jobKey) && fallbackCompanyIds.length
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
        post: {
          account_id: { in: accounts.map(account => account.id) },
          OR: [
            { account: { source: 'connected_social' } },
            {
              published_at: {
                gte: new Date(Date.now() - PUBLIC_POST_MAX_AGE_MS),
              },
            },
          ],
        },
      },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      take: 250,
      select: { id: true },
    })
    const commentIds = pending.map(comment => comment.id)
    const unallocated = await this.prisma.buyer_finder_candidates.findMany({
      where: {
        is_high_intent: true,
        status: 'qualified',
        allocations: { none: {} },
        location_state: { in: states },
        comment: {
          post: {
            account: { source: 'public' },
            published_at: {
              gte: new Date(Date.now() - PUBLIC_POST_MAX_AGE_MS),
            },
          },
        },
      },
      select: { comment_id: true },
      take: 250,
    })
    commentIds.push(...unallocated.map(candidate => candidate.comment_id))
    let posts = 0
    let backfilledAccounts = 0
    let revisitedPosts = 0
    let failedAccounts = 0
    const now = new Date()
    const coverage = new Map(
      states.map(state => [
        state,
        {
          state,
          posts: 0,
          comments: 0,
          enquiries: 0,
          cached: false,
          budgetDeferred: false,
          errors: 0,
        },
      ]),
    )
    const sourceYields = new Map<number, { comments: number; buyers: number }>()
    const authorYields = new Map<string, { comments: number; buyers: number }>()
    if (accounts.some(a => a.source === 'public')) {
      const yields = await this.prisma.$queryRaw<
        Array<{
          account_id: number
          author_key: string | null
          comments: bigint
          buyers: bigint
        }>
      >`
        SELECT p.account_id, COALESCE(p.raw_payload->'user'->>'id', p.raw_payload->'author'->>'id', p.raw_payload->'owner'->>'id') AS author_key, COUNT(c.id) AS comments,
          COUNT(c.id) FILTER (WHERE b.is_high_intent = true AND b.status = 'qualified') AS buyers
        FROM buyer_finder_comments c
        JOIN buyer_finder_posts p ON p.id = c.post_id
        JOIN buyer_finder_accounts a ON a.id = p.account_id AND a.source = 'public'
        LEFT JOIN buyer_finder_candidates b ON b.comment_id = c.id
        WHERE c.created_at >= NOW() - INTERVAL '30 days'
        GROUP BY p.account_id, author_key`
      for (const row of yields) {
        const previous = sourceYields.get(row.account_id) || {
          comments: 0,
          buyers: 0,
        }
        sourceYields.set(row.account_id, {
          comments: previous.comments + Number(row.comments),
          buyers: previous.buyers + Number(row.buyers),
        })
        if (row.author_key) {
          const previous = authorYields.get(row.author_key) || {
            comments: 0,
            buyers: 0,
          }
          authorYields.set(row.author_key, {
            comments: previous.comments + Number(row.comments),
            buyers: previous.buyers + Number(row.buyers),
          })
        }
      }
    }
    // Stable daily rotation is shared by all subscribers, so varying discovery
    // does not multiply requests when a second company clicks Scan now.
    accounts.sort((a, b) => {
      const yieldFor = (account: typeof a) =>
        authorYields.get(account.external_id) || sourceYields.get(account.id)
      const explorationDay =
        Math.floor(publicCollectionTimestamp(jobKey) / DAY_MS) % 4 === 0
      const priority = (account: typeof a) =>
        account.source === 'connected_social'
          ? 0
          : account.account_type === 'city_search'
            ? explorationDay
              ? 1
              : 2
            : account.account_type === 'page_discovery'
              ? 4
              : sourceYieldScore(yieldFor(account)) > 0.08
                ? 1
                : 3
      const difference = priority(a) - priority(b)
      if (difference) return difference
      // One in four sources gets an exploration slot; otherwise prefer measured yield.
      if (
        a.source === 'public' &&
        b.source === 'public' &&
        a.account_type !== 'city_search' &&
        b.account_type !== 'city_search'
      ) {
        const day = Math.floor(publicCollectionTimestamp(jobKey) / DAY_MS)
        const exploring = (id: number) => ((id + day) % 4 === 0 ? 1 : 0)
        const difference =
          exploring(b.id) - exploring(a.id) ||
          sourceYieldScore(yieldFor(b)) - sourceYieldScore(yieldFor(a))
        if (difference) return difference
      }
      const rank = (id: number) =>
        createHash('sha256')
          .update(sharedPublicScope('rotation', String(id), jobKey))
          .digest('hex')
      return rank(a.id).localeCompare(rank(b.id))
    })
    for (const persistedAccount of accounts) {
      const budgetState =
        states.find(state => persistedAccount.states.includes(state)) ||
        persistedAccount.states[0]
      const account = {
        ...persistedAccount,
        budgetState,
      }
      const location =
        account.source === 'public' ? coverage.get(budgetState) : undefined
      try {
        // A retry finishing tomorrow must not mark tomorrow's collection done.
        const checkpoint =
          account.source === 'public'
            ? new Date(
                Math.max(
                  publicCollectionTimestamp(jobKey),
                  account.last_scanned_at?.getTime() || 0,
                ),
              )
            : now
        if (account.account_type === 'page_discovery') {
          if (
            account.last_scanned_at &&
            sharedPublicScope('week', '', jobKey, 'week') ===
              sharedPublicScope(
                'week',
                '',
                `buyer-finder-manual-${Math.floor(account.last_scanned_at.getTime() / 300_000)}`,
                'week',
              )
          )
            continue
          await this.discoverFacebook(account.states[0], jobKey)
          await this.prisma.buyer_finder_accounts.update({
            where: { id: account.id },
            data: { last_scanned_at: checkpoint },
          })
          continue
        }
        // The city-search pass already supplied posts for newly found groups.
        // Begin broader group collection in the next daily window.
        if (
          account.account_type === 'public_group' &&
          account.discovered_at &&
          sharedPublicScope('day', '', jobKey) ===
            sharedPublicScope(
              'day',
              '',
              `buyer-finder-manual-${Math.floor(account.discovered_at.getTime() / 300_000)}`,
            )
        )
          continue
        if (
          account.source === 'public' &&
          account.last_scanned_at &&
          sharedPublicScope('day', '', jobKey) ===
            sharedPublicScope(
              'day',
              '',
              `buyer-finder-manual-${Math.floor(account.last_scanned_at.getTime() / 300_000)}`,
            )
        ) {
          if (location) location.cached = true
          continue
        }
        const plan = this.postFetchPlan(account, now)
        const fetched = await this.fetchPosts(account, plan, jobKey)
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
          if (
            account.source === 'public' &&
            (!normalized.publishedAt ||
              normalized.publishedAt.getTime() <
                now.getTime() - PUBLIC_POST_MAX_AGE_MS ||
              normalized.publishedAt > now)
          )
            continue
          const existingPost = await this.prisma.buyer_finder_posts.findFirst({
            where: {
              platform: account.platform,
              OR: [
                { external_id: normalized.externalId },
                { external_id: normalized.legacyExternalId },
                { post_url: normalized.url },
              ],
            },
          })
          if (existingPost) normalized.externalId = existingPost.external_id
          // Keep persisted IDs and the original source association. Already
          // collected public comments are never scraped or reclassified again.
          if (
            account.source === 'public' &&
            existingPost?.last_comments_scan_at
          )
            continue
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
              post_url: normalized.url,
              caption: normalized.caption,
              published_at: normalized.publishedAt,
              comment_count: normalized.commentCount,
              eligible_until: normalized.eligibleUntil,
              raw_payload: item as any,
            },
          })
          // A public scan must never take ownership of a connected-source post.
          if (post.account_id !== account.id) continue
          posts += 1
          if (location) location.posts += 1
          if (
            normalized.commentCount >=
            (account.source === 'public' ? 1 : minComments)
          ) {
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
            ...(account.source === 'public'
              ? {
                  last_comments_scan_at: null,
                  published_at: {
                    gte: new Date(now.getTime() - PUBLIC_POST_MAX_AGE_MS),
                    lte: now,
                  },
                }
              : {}),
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
        const targets =
          account.source === 'public'
            ? selectPublicPosts(
                [...commentTargets.values()],
                account.states,
                now,
                this.limit('BUYER_FINDER_PUBLIC_COMMENT_POSTS_PER_SOURCE', 5),
              )
            : [...commentTargets.values()]
        for (const { post, rawExternalId } of targets) {
          let comments: { rows: JsonRow[]; succeeded: boolean }
          try {
            comments = await this.fetchComments(
              account,
              {
                url: post.post_url,
                externalId: rawExternalId,
                storedId: post.external_id,
              },
              jobKey,
            )
          } catch (error) {
            if (error instanceof BuyerFinderBudgetDeferredError) throw error
            if (location) location.errors += 1
            // An inaccessible post is not a reason to replay the whole scan.
            // Keep its comment checkpoint untouched and inspect other posts.
            if (!(error instanceof BuyerFinderSourceUnavailableError))
              commentsComplete = false
            continue
          }
          for (const raw of comments.rows) {
            const value = this.normalizeComment(
              raw,
              account.platform,
              post.external_id,
            )
            if (!value) continue
            if (location) location.comments += 1
            const eligible = reviewBuyerComment({
              comment_text: value.text,
              author_bio: value.authorBio,
              author_external_id: value.authorExternalId,
              post: { ...post, account },
            }).eligible
            if (eligible && location) location.enquiries += 1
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
                status: eligible ? 'pending' : 'filtered',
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
          if (
            post.context_status !== 'ready' &&
            comments.rows.some(raw => {
              const value = this.normalizeComment(
                raw,
                account.platform,
                post.external_id,
              )
              return (
                value &&
                reviewBuyerComment({
                  comment_text: value.text,
                  author_bio: value.authorBio,
                  author_external_id: value.authorExternalId,
                  post: { ...post, account },
                }).eligible
              )
            })
          )
            await this.enrichPostContext(post.id)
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
              last_scanned_at: checkpoint,
              ...(plan.backfill ? { backfill_completed_at: now } : {}),
            },
          })
          if (plan.backfill) backfilledAccounts += 1
        } else {
          failedAccounts += 1
        }
      } catch (error) {
        if (error instanceof BuyerFinderBudgetDeferredError) {
          if (location) location.budgetDeferred = true
          continue
        }
        if (location) location.errors += 1
        if (error instanceof BuyerFinderSourceUnavailableError) continue
        failedAccounts += 1
        this.logger.warn(
          `Buyer Finder account ${account.id} scan incomplete; checkpoint retained for retry`,
        )
      }
    }
    if (
      !failedAccounts &&
      ![...coverage.values()].some(row => row.budgetDeferred)
    )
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
      failedAccounts,
      locations: [...coverage.values()],
    }
  }

  private async discoverInstagram(state: string, jobKey: string) {
    const limit = this.limit('BUYER_FINDER_MAX_ACCOUNTS_PER_STATE', 15)
    const rows = await this.apify.run<JsonRow>(
      sharedPublicScope('discover-instagram', state, jobKey, 'week'),
      scraperConfig.apify.instagramActor,
      {
        search: `${citySearchName(state)} real estate`,
        searchType: 'user',
        resultsType: 'details',
        searchLimit: limit,
        resultsLimit: limit,
        addParentData: false,
      },
      limit,
    )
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
      if (
        !externalId ||
        !url ||
        !publicSourceUrl(url, 'instagram') ||
        row.isPrivate === true ||
        followers < 3000
      )
        continue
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

  private async discoverFacebook(state: string, jobKey: string) {
    const categories = [citySearchTerm(state, jobKey)]
    const limit = this.limit('BUYER_FINDER_MAX_ACCOUNTS_PER_STATE', 15)
    const rows = await this.apify.run<JsonRow>(
      sharedPublicScope('discover-facebook', state, jobKey, 'week'),
      scraperConfig.apify.fbSearchActor,
      {
        categories,
        locations: [`${citySearchName(state)}, Nigeria`],
        searchType: 'pages',
        resultsLimit: limit,
      },
      limit,
      { state, kind: 'discovery' },
    )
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
      if (
        !externalId ||
        !url ||
        !publicSourceUrl(url, 'facebook') ||
        accountType.includes('group') ||
        row.isPrivate === true ||
        row.isPublic === false ||
        followers < 3000
      )
        continue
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
    if (
      existing &&
      (existing.source !== 'public' ||
        existing.company_id ||
        existing.status === 'blocked')
    )
      return existing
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
    if (account.source === 'public')
      return {
        backfill: false,
        since: new Date(now.getTime() - PUBLIC_POST_MAX_AGE_MS),
        limit: this.limit('BUYER_FINDER_PUBLIC_POST_LIMIT', 24),
      }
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
    jobKey: string,
  ): Promise<PostFetchResult> {
    if (account.source === 'connected_social') {
      return this.connectedSource.fetchPosts(account, {
        since: plan.since,
        limit: plan.limit,
      })
    }
    const sourceUrl = publicSourceUrl(account.profile_url, account.platform)
    if (!sourceUrl) throw new Error('Unsupported public source URL')
    if (account.account_type === 'city_search') {
      const state = account.states[0]
      const rows = await this.apify.run<JsonRow>(
        sharedPublicScope('city-posts', state, jobKey),
        scraperConfig.apify.fbSearchActor,
        {
          categories: citySearchTerms(state, jobKey),
          locations: [`${citySearchName(state)}, Nigeria`],
          searchType: 'posts',
          resultsLimit: plan.limit,
        },
        plan.limit,
        { state, kind: 'discovery' },
      )
      for (const row of rows) {
        const rawUrl = this.string(row.url, row.postUrl)
        if (
          !rawUrl ||
          !publicSourceUrl(rawUrl, 'facebook') ||
          row.isPrivate === true ||
          row.isPublic === false
        )
          continue
        const group = publicGroupId(new URL(rawUrl))
        if (group)
          await this.saveAccount({
            platform: 'facebook',
            externalId: `group:${group}`,
            url: `https://www.facebook.com/groups/${group}/`,
            state,
            followers: 0,
            row: {
              name: row.groupTitle || `${citySearchName(state)} property group`,
              type: 'public_group',
            },
          })
        // Reuse search metadata to remember productive pages without paying
        // for a separate page-discovery Actor. Connected ownership is preserved.
        const owner = row.user || row.author || {}
        const normalized = this.normalizePost(row, 'facebook', plan.since)
        if (
          !group &&
          /^\d+$/.test(String(owner.id || '')) &&
          normalized &&
          normalized.commentCount >= 3 &&
          publicPostScore(
            {
              caption: normalized.caption,
              published_at: normalized.publishedAt,
              comment_count: normalized.commentCount,
            },
            [state],
            new Date(),
          ) >= 0
        ) {
          await this.saveAccount({
            platform: 'facebook',
            externalId: String(owner.id),
            url: `https://www.facebook.com/${owner.id}/`,
            state,
            followers: 0,
            row: { name: owner.name, type: 'page' },
          })
        }
      }
      return {
        rows: rows.filter(
          row => row.isPrivate !== true && row.isPublic !== false,
        ),
        succeeded: true,
      }
    }
    const ageHours = Math.max(
      1,
      Math.ceil((Date.now() - plan.since.getTime()) / HOUR_MS),
    )
    if (account.platform === 'instagram') {
      const rows = await this.apify.run<JsonRow>(
        sharedPublicScope('posts', String(account.id), jobKey),
        scraperConfig.apify.instagramActor,
        {
          directUrls: [sourceUrl],
          resultsType: 'posts',
          resultsLimit: plan.limit,
          onlyPostsNewerThan: `${ageHours} hours`,
          skipPinnedPosts: true,
        },
        plan.limit,
        {
          state: account.budgetState || account.states[0],
          kind: 'discovery',
        },
      )
      return { rows, succeeded: true }
    }
    const rows = await this.apify.run<JsonRow>(
      sharedPublicScope('posts', String(account.id), jobKey),
      account.account_type === 'public_group'
        ? 'apify/facebook-groups-scraper'
        : scraperConfig.apify.postsActor,
      {
        startUrls: [{ url: sourceUrl }],
        resultsLimit: plan.limit,
        onlyPostsNewerThan: `${ageHours} hours`,
        ...(account.account_type === 'public_group'
          ? { viewOption: 'CHRONOLOGICAL' }
          : {}),
      },
      plan.limit,
      {
        state: account.budgetState || account.states[0],
        kind: 'discovery',
      },
    )
    return { rows, succeeded: true }
  }

  private fetchComments(
    account: any,
    post: { url: string; externalId: string; storedId?: string },
    jobKey: string,
  ) {
    if (account.source === 'connected_social') {
      return this.connectedSource.fetchComments(account, post.externalId)
    }
    const sourceUrl = publicSourceUrl(post.url, account.platform)
    if (!sourceUrl) throw new Error('Unsupported public post URL')
    const limit = this.limit('BUYER_FINDER_MAX_COMMENTS_PER_POST', 15)
    if (account.platform === 'instagram') {
      return this.apify
        .run<JsonRow>(
          sharedPublicScope(
            'comments',
            `${account.platform}:${post.storedId || post.externalId}`,
            jobKey,
            'once',
          ),
          scraperConfig.apify.instagramActor,
          {
            directUrls: [sourceUrl],
            resultsType: 'comments',
            resultsLimit: limit,
          },
          limit,
          {
            state: account.budgetState || account.states[0],
            kind: 'comments',
          },
        )
        .then(rows => ({ rows, succeeded: true }))
    }
    return this.apify
      .run<JsonRow>(
        sharedPublicScope(
          'comments',
          `${account.platform}:${post.storedId || post.externalId}`,
          jobKey,
          'once',
        ),
        scraperConfig.apify.fbCommentsActor,
        {
          startUrls: [{ url: sourceUrl }],
          resultsLimit: limit,
          viewOption: 'RECENT_ACTIVITY',
          includeNestedComments: true,
        },
        limit,
        {
          state: account.budgetState || account.states[0],
          kind: 'comments',
        },
      )
      .then(rows => ({ rows, succeeded: true }))
  }

  private normalizePost(row: JsonRow, platform: string, since: Date) {
    const url = this.string(
      row.url,
      row.postUrl,
      row.facebookUrl,
      row.permalink,
      row.permalink_url,
    )
    const pathId = url?.match(/\/(?:posts|permalink)\/(\d+)(?:\/|\?|$)/)?.[1]
    const externalId = this.string(
      platform === 'facebook' ? row.legacyId || pathId : undefined,
      row.id,
      row.postId,
      row.shortCode,
      url,
    )
    if (!url || !externalId || !publicSourceUrl(url, platform)) return null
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
      rawExternalId: this.string(
        row.id,
        row.postId,
        row.shortCode,
        externalId,
      )!,
      externalId: `${platform}-${externalId}`,
      legacyExternalId: `${platform}-${this.string(row.id, row.postId, row.shortCode, url)}`,
      url,
      caption: this.string(row.caption, row.text, row.message, row.description),
      publishedAt,
      commentCount: this.number(
        row.commentsCount,
        row.commentCount,
        row.comments_count,
        row.comments?.summary?.total_count,
        row.comments?.length,
        typeof row.comments === 'number' ? row.comments : undefined,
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

  private normalizeComment(
    row: JsonRow,
    platform: string,
    postExternalId: string,
  ) {
    const text = this.string(row.text, row.commentText, row.message)
    if (!text) return null
    const owner =
      row.owner || row.user || row.author || row.from || row.profile || {}
    const authorHandle = this.string(
      owner.username,
      row.username,
      row.authorUsername,
      row.ownerUsername,
    )
    const authorExternalId = this.string(
      row.profileId,
      owner.id,
      row.authorId,
      row.userId,
      row.ownerId,
      authorHandle,
    )
    const commentUrl = this.string(row.commentUrl, row.url)
    const rawId = this.string(row.id, row.commentId, commentUrl)
    const externalId =
      rawId ||
      createHash('sha256')
        .update(
          `${platform}|${postExternalId}|${authorExternalId || ''}|${text}`,
        )
        .digest('hex')
    const phoneText = extractPhone(
      text,
      this.string(owner.biography, row.authorBio) || '',
    )
    const normalizedPhone = normalizeNgPhone(phoneText)
    return {
      externalId: `${platform}-${externalId}`,
      authorExternalId,
      authorName: this.string(
        row.profileName,
        owner.fullName,
        owner.name,
        row.authorName,
        row.ownerFullName,
      ),
      authorHandle,
      authorProfileUrl: this.string(
        row.profileUrl,
        owner.profileUrl,
        row.authorProfileUrl,
        platform === 'instagram' && authorHandle
          ? `https://www.instagram.com/${authorHandle}/`
          : null,
      ),
      authorBio: this.string(owner.biography, row.authorBio),
      text,
      phone: normalizedPhone
        ? BigInt(normalizedPhone.replace(/\D/g, ''))
        : null,
      commentedAt: this.date(row.date, row.timestamp, row.createdAt, row.time),
    }
  }

  private async enrichPostContext(postId: number) {
    const post = await this.prisma.buyer_finder_posts.findUnique({
      where: { id: postId },
      include: { account: true },
    })
    if (!post) return
    const fallbackState = inferredLocation(post)
    const propertyMatch = (post.caption || '').match(
      /\b(\d+[- ]?bedroom\s+)?(duplex|bungalow|apartment|flat|terrace|land|plot|house|office|shop|warehouse)\b/i,
    )
    let propertyType = propertyMatch?.[0] || null
    let location = fallbackState
    if (post.account?.source === 'public') {
      // The classifier already receives the caption. Avoid a second model call
      // just to restate explicit property/location context on public posts.
      await this.prisma.buyer_finder_posts.update({
        where: { id: post.id },
        data: {
          property_type: propertyType,
          specific_location: location,
          context_status: 'ready',
        },
      })
      return
    }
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
        const proposed = String(value.specific_location || '').trim()
        // Keep location grounded in the original caption, not a model guess.
        if (
          proposed &&
          (post.caption || '').toLowerCase().includes(proposed.toLowerCase())
        )
          location = proposed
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
    const value = values.find(
      item =>
        (typeof item === 'string' && item.trim()) ||
        (typeof item === 'number' && Number.isSafeInteger(item)),
    )
    return value === undefined ? null : String(value).trim()
  }

  private number(...values: any[]): number {
    const value = values.find(
      item =>
        item !== null &&
        item !== undefined &&
        item !== '' &&
        Number.isFinite(Number(item)),
    )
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
    return Number.isInteger(value) && value > 0
      ? Math.min(value, 500)
      : fallback
  }

  private hours(key: string, fallback: number) {
    const value = Number(process.env[key])
    return Number.isFinite(value) && value > 0 ? value : fallback
  }

  private days(key: string, fallback: number) {
    return this.hours(key, fallback)
  }
}
