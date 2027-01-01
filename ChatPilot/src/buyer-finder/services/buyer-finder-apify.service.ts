import { createHash } from 'crypto'
import { Injectable } from '@nestjs/common'
import { ApifyClient } from 'apify-client'
import { PrismaService } from '../../prisma/prisma.service'
import { buyerFinderPublicDiscoveryEnabled } from '../buyer-finder.constants'
import { publicGroupId } from '../buyer-finder-policy'
import { budgetUsed, settledChargeCents } from '../buyer-finder-planner'

export class BuyerFinderBudgetDeferredError extends Error {}
export class BuyerFinderSourceUnavailableError extends Error {}
// Reporting context only. Locations do not receive separate spending quotas.
export type PublicRunContext = {
  state: string
  kind: 'discovery' | 'comments'
}

export function apifyBudgetCents(key: string, fallback = 0): number {
  const value = Number(process.env[key] ?? fallback)
  return Number.isFinite(value) && value > 0 ? Math.ceil(value * 100) : 0
}

export function publicSourceUrl(
  value: unknown,
  platform: string,
): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    const domain =
      platform === 'facebook'
        ? 'facebook.com'
        : platform === 'instagram'
          ? 'instagram.com'
          : ''
    if (
      !domain ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !(url.hostname === domain || url.hostname.endsWith(`.${domain}`))
    )
      return null
    // Public page/post/group routes only; actors run without login cookies.
    if (
      /^\/(login|checkpoint|messages|direct)(\/|$)/i.test(url.pathname) ||
      (/^\/groups(\/|$)/i.test(url.pathname) && !publicGroupId(url))
    )
      return null
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

@Injectable()
export class BuyerFinderApifyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T = Record<string, unknown>>(
    scope: string,
    actorId: string,
    input: Record<string, unknown>,
    itemLimit: number,
    context?: PublicRunContext,
  ): Promise<T[]> {
    if (!buyerFinderPublicDiscoveryEnabled())
      throw new Error('Public discovery is disabled')
    const daily = apifyBudgetCents('BUYER_FINDER_APIFY_DAILY_BUDGET_USD', 4)
    const perRun = apifyBudgetCents('BUYER_FINDER_APIFY_RUN_BUDGET_USD', 0.25)
    const monthly = apifyBudgetCents('BUYER_FINDER_APIFY_MONTHLY_BUDGET_USD', 4)
    if (!daily || !perRun || !monthly || perRun > daily || daily > monthly)
      throw new Error(
        'Configure valid Apify daily and per-run budgets before enabling public discovery',
      )
    if (
      !scope ||
      !Number.isInteger(itemLimit) ||
      itemLimit < 1 ||
      itemLimit > 500
    )
      throw new Error('Invalid bounded Apify request')
    const allowed = new Set([
      'apify/facebook-search-scraper',
      'apify/facebook-posts-scraper',
      'apify/facebook-comments-scraper',
      'apify/instagram-scraper',
      'apify/facebook-groups-scraper',
    ])
    if (!allowed.has(actorId))
      throw new Error('Apify Actor has not been approved for Buyer Finder')

    // No automatic HTTP retries on a paid start: an ambiguous response can have
    // created a run. The durable reservation then requires operator reconciliation.
    const client = new ApifyClient({
      token: process.env.APIFY_TOKEN,
      maxRetries: 0,
      timeoutSecs: 75,
    })
    const requestKey = createHash('sha256')
      .update(`${scope}|${actorId}`)
      .digest('hex')
    const day = new Date(
      `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
    )
    await this.reconcile()
    // Read-only account checks; free-only mode never upgrades a plan or raises
    // provider billing limits. Use the actual Apify cycle, not calendar months.
    const [user, limits] = await Promise.all([
      client.user().get(),
      client.user().limits(),
    ]).catch(() => {
      throw new Error(
        'Apify account limits unavailable; public discovery paused',
      )
    })
    const freeOnly = process.env.BUYER_FINDER_APIFY_ALLOW_PAID !== 'true'
    const credits = user?.plan?.monthlyUsageCreditsUsd
    if (
      freeOnly &&
      (!user?.plan ||
        user.isPaying ||
        user.plan.monthlyBasePriceUsd !== 0 ||
        !credits ||
        monthly > credits * 100)
    ) {
      throw new Error(
        'Apify free-only mode requires a verified Free plan and a budget within its included credits',
      )
    }
    const cycleStart = new Date(limits?.monthlyUsageCycle?.startAt || '')
    const cycleEnd = new Date(limits?.monthlyUsageCycle?.endAt || '')
    const providerUsed = limits?.current?.monthlyUsageUsd
    const providerCap = limits?.limits?.maxMonthlyUsageUsd
    if (
      !Number.isFinite(cycleStart.getTime()) ||
      !Number.isFinite(cycleEnd.getTime()) ||
      cycleStart > new Date() ||
      cycleEnd <= new Date() ||
      typeof providerUsed !== 'number' ||
      typeof providerCap !== 'number' ||
      !Number.isFinite(providerUsed) ||
      !Number.isFinite(providerCap)
    ) {
      throw new Error(
        'Apify billing cycle or usage is unavailable; public discovery paused',
      )
    }
    const reservation = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(7351021)) AS acquired`
      const existing = await tx.buyer_finder_apify_requests.findUnique({
        where: { request_key: requestKey },
      })
      if (existing) return { row: existing, fresh: false }
      if (providerUsed * 100 + perRun > Math.min(monthly, providerCap * 100))
        throw new BuyerFinderBudgetDeferredError(
          'Apify monthly credit allowance reached',
        )
      const ledger = await tx.buyer_finder_apify_requests.findMany({
        where: {
          OR: [
            { created_at: { gte: cycleStart, lt: cycleEnd } },
            { budget_day: day },
          ],
        },
        select: {
          reserved_usd_cents: true,
          charged_usd_cents: true,
          created_at: true,
          budget_day: true,
          budget_state: true,
          request_kind: true,
        },
      })
      const cycleUsed = ledger
        .filter(r => r.created_at >= cycleStart && r.created_at < cycleEnd)
        .reduce((sum, r) => sum + budgetUsed(r), 0)
      const unsettled = ledger
        .filter(
          r =>
            r.created_at >= cycleStart &&
            r.created_at < cycleEnd &&
            r.charged_usd_cents === null,
        )
        .reduce((sum, r) => sum + r.reserved_usd_cents, 0)
      const providerRemaining = Math.floor(
        Math.min(monthly, providerCap * 100) - providerUsed * 100 - unsettled,
      )
      const today = ledger.filter(r => r.budget_day.getTime() === day.getTime())
      const dayUsed = today.reduce((sum, r) => sum + budgetUsed(r), 0)
      // Shared city scans keep their full per-request allowance, regardless of
      // how many locations or customers are enabled. Account-wide safeguards
      // still bound total spend. Customer quotas are intentionally off in pilot.
      const reserve = perRun
      if (context && !context.state)
        throw new Error('Invalid location reporting context')
      if (cycleUsed + reserve > monthly)
        throw new BuyerFinderBudgetDeferredError(
          'Apify monthly reservation allowance reached',
        )
      if (dayUsed + reserve > daily)
        throw new BuyerFinderBudgetDeferredError(
          'Apify daily budget reached; try a new scan after the UTC day resets',
        )
      if (reserve > providerRemaining)
        throw new BuyerFinderBudgetDeferredError(
          'Apify monthly credit allowance reserved by unfinished runs',
        )
      const row = await tx.buyer_finder_apify_requests.create({
        data: {
          request_key: requestKey,
          actor_id: actorId,
          status: 'starting',
          reserved_usd_cents: reserve,
          budget_state: context?.state || null,
          request_kind: context?.kind || null,
          item_limit: itemLimit,
          budget_day: day,
        },
      })
      return { row, fresh: true }
    })
    let row = reservation.row
    if (reservation.fresh) {
      try {
        const run = await client.actor(actorId).start(input, {
          timeout: 600,
          maxItems: itemLimit,
          maxTotalChargeUsd: row.reserved_usd_cents / 100,
          restartOnError: false,
        })
        row = await this.prisma.buyer_finder_apify_requests.update({
          where: { id: row.id },
          data: {
            remote_run_id: run.id,
            dataset_id: run.defaultDatasetId,
            status: 'running',
          },
        })
      } catch (error) {
        // An explicit API rejection cannot have started paid work. Release its
        // reservation; network/5xx/ambiguous failures must retain theirs.
        const status = Number((error as { statusCode?: number })?.statusCode)
        if ([400, 401, 403, 404, 422].includes(status)) {
          await this.prisma.buyer_finder_apify_requests.updateMany({
            where: { id: row.id, remote_run_id: null, status: 'starting' },
            data: {
              status: 'rejected',
              charged_usd_cents: 0,
              cost_settled_at: new Date(),
            },
          })
          throw new Error(
            `Apify request ${row.id} was rejected before starting; no scrape charge reserved`,
          )
        }
        // Never include provider errors: they may contain tokens or scraped data.
        throw new Error(
          `Apify request ${row.id} start is uncertain; reconcile in the Apify console before retrying`,
        )
      }
    }
    if (!row.remote_run_id)
      throw new Error(
        `Apify request ${row.id} requires operator reconciliation; no duplicate paid run was started`,
      )
    const run = await client
      .run(row.remote_run_id)
      .waitForFinish({ waitSecs: 60 })
      .catch(() => {
        throw new Error(
          `Apify request ${row.id} status unavailable; retry will resume the same run`,
        )
      })
    await this.prisma.buyer_finder_apify_requests.update({
      where: { id: row.id },
      data: {
        status: run.status.toLowerCase(),
        dataset_id: run.defaultDatasetId,
      },
    })
    if (run.status !== 'SUCCEEDED')
      throw new Error(
        `Apify request ${row.id} is ${run.status}; no results accepted`,
      )
    const items: T[] = []
    let offset = 0
    let unavailable = false
    // Paginate explicitly and bound retained data independently of Actor limits.
    while (offset < row.item_limit) {
      const page = await client
        .dataset(run.defaultDatasetId)
        .listItems({
          offset,
          limit: Math.min(100, row.item_limit - offset),
        })
        .catch(() => {
          throw new Error(
            `Apify request ${row.id} results unavailable; retry will reuse its dataset`,
          )
        })
      for (const item of page.items) {
        if (item.error === 'no_items') {
          unavailable = true
          continue
        }
        if (item.error || item.errorDescription)
          throw new Error(
            `Apify request ${row.id} returned a source error; scan checkpoint was not advanced`,
          )
        items.push(item as T)
      }
      offset += page.items.length
      if (!page.items.length || offset >= page.total) break
    }
    if (unavailable && !items.length)
      throw new BuyerFinderSourceUnavailableError(
        'This public source has no accessible items',
      )
    return items.slice(0, row.item_limit)
  }

  // Read-only provider calls only: never start another Actor during reconciliation.
  async reconcile(
    client = new ApifyClient({
      token: process.env.APIFY_TOKEN,
      maxRetries: 0,
      timeoutSecs: 20,
    }),
  ) {
    const rows = await this.prisma.buyer_finder_apify_requests.findMany({
      where: {
        cost_settled_at: null,
        remote_run_id: { not: null },
        created_at: { gte: new Date(Date.now() - 45 * 86400000) },
      },
      orderBy: { updated_at: 'asc' },
      take: 20,
      select: { id: true, remote_run_id: true },
    })
    let settled = 0
    const deadline = Date.now() + 10000
    for (const row of rows) {
      if (Date.now() > deadline) break
      try {
        const run = await client.run(row.remote_run_id!).get()
        const charged = settledChargeCents(run)
        if (charged === null) continue
        const result = await this.prisma.buyer_finder_apify_requests.updateMany(
          {
            where: {
              id: row.id,
              remote_run_id: row.remote_run_id,
              cost_settled_at: null,
            },
            data: { charged_usd_cents: charged, cost_settled_at: new Date() },
          },
        )
        settled += result.count
      } catch {
        /* Unknown billing keeps its full reservation. */
      }
    }
    return { checked: rows.length, settled }
  }
}
