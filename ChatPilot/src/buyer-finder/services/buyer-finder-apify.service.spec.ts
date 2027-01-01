import {
  BuyerFinderApifyService,
  BuyerFinderSourceUnavailableError,
  publicSourceUrl,
} from './buyer-finder-apify.service'

const start = jest.fn()
const waitForFinish = jest.fn()
const listItems = jest.fn()
const getUser = jest.fn()
const getLimits = jest.fn()
const getRun = jest.fn()
jest.mock('apify-client', () => ({
  ApifyClient: jest.fn().mockImplementation(() => ({
    actor: () => ({ start }),
    run: () => ({ waitForFinish, get: getRun }),
    dataset: () => ({ listItems }),
    user: () => ({ get: getUser, limits: getLimits }),
  })),
}))

describe('Buyer Finder paid public runs', () => {
  const originalEnv = { ...process.env }
  let requests: any
  let service: BuyerFinderApifyService
  let ledger: any[]
  beforeEach(() => {
    jest.clearAllMocks()
    Object.assign(process.env, {
      BUYER_FINDER_ENABLED: 'true',
      SCRAPING_ENABLED: 'true',
      BUYER_FINDER_PUBLIC_ENABLED: 'true',
      APIFY_TOKEN: 'test-only',
      BUYER_FINDER_APIFY_DAILY_BUDGET_USD: '2',
      BUYER_FINDER_APIFY_RUN_BUDGET_USD: '0.10',
      BUYER_FINDER_APIFY_MONTHLY_BUDGET_USD: '4',
      BUYER_FINDER_APIFY_ALLOW_PAID: 'false',
    })
    const row = { id: 1, remote_run_id: null, item_limit: 150 }
    ledger = []
    requests = {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest
        .fn()
        .mockImplementation(async ({ where }) =>
          where.cost_settled_at === null ? [] : ledger,
        ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      aggregate: jest
        .fn()
        .mockResolvedValue({ _sum: { reserved_usd_cents: 0 } }),
      create: jest
        .fn()
        .mockImplementation(async ({ data }) => Object.assign(row, data)),
      update: jest
        .fn()
        .mockImplementation(async ({ data }) => Object.assign(row, data)),
    }
    const tx = { buyer_finder_apify_requests: requests, $queryRaw: jest.fn() }
    service = new BuyerFinderApifyService({
      ...tx,
      $transaction: (fn: any) => fn(tx),
    } as any)
    start.mockResolvedValue({ id: 'remote-1', defaultDatasetId: 'dataset-1' })
    getRun.mockResolvedValue({ status: 'RUNNING' })
    waitForFinish.mockResolvedValue({
      status: 'SUCCEEDED',
      defaultDatasetId: 'dataset-1',
    })
    listItems.mockResolvedValue({ items: [], total: 0 })
    getUser.mockResolvedValue({
      isPaying: false,
      plan: { monthlyBasePriceUsd: 0, monthlyUsageCreditsUsd: 5 },
    })
    getLimits.mockResolvedValue({
      monthlyUsageCycle: {
        startAt: new Date(Date.now() - 86400000),
        endAt: new Date(Date.now() + 86400000),
      },
      current: { monthlyUsageUsd: 0 },
      limits: { maxMonthlyUsageUsd: 5 },
    })
  })
  afterEach(() => {
    process.env = { ...originalEnv }
  })
  const run = () =>
    service.run(
      'job-1:comments:post-1',
      'apify/facebook-comments-scraper',
      { resultsLimit: 150 },
      150,
    )
  const entry = (
    reserved: number,
    charged: number | null = null,
    state = 'Lagos',
    kind = 'comments',
  ) => ({
    reserved_usd_cents: reserved,
    charged_usd_cents: charged,
    created_at: new Date(),
    budget_day: new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z'),
    budget_state: state,
    request_kind: kind,
  })

  it('does not start paid work without a budget or enabled switch', async () => {
    process.env.BUYER_FINDER_APIFY_DAILY_BUDGET_USD = '0'
    await expect(run()).rejects.toThrow('budgets')
    process.env.BUYER_FINDER_ENABLED = 'false'
    await expect(run()).rejects.toThrow('disabled')
    expect(start).not.toHaveBeenCalled()
  })
  it('reserves a bounded budget before starting with provider limits', async () => {
    await run()
    expect(requests.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reserved_usd_cents: 10 }),
      }),
    )
    expect(start).toHaveBeenCalledWith(expect.anything(), {
      timeout: 600,
      maxItems: 150,
      maxTotalChargeUsd: 0.1,
      restartOnError: false,
    })
  })
  it('blocks starts when the daily reservation allowance is exhausted', async () => {
    ledger = [entry(195)]
    await expect(run()).rejects.toThrow('daily budget')
    expect(start).not.toHaveBeenCalled()
  })
  it('blocks starts on a paid account in free-only mode', async () => {
    getUser.mockResolvedValue({
      isPaying: true,
      plan: { monthlyBasePriceUsd: 19, monthlyUsageCreditsUsd: 19 },
    })
    await expect(run()).rejects.toThrow('free-only mode')
    expect(start).not.toHaveBeenCalled()
  })
  it('blocks monthly exhaustion even when daily allowance remains', async () => {
    ledger = [entry(400)]
    await expect(run()).rejects.toThrow('monthly reservation')
    expect(start).not.toHaveBeenCalled()
  })
  it('accounts for usage by other apps on the same Apify account', async () => {
    getLimits.mockResolvedValue({
      monthlyUsageCycle: {
        startAt: new Date(Date.now() - 86400000),
        endAt: new Date(Date.now() + 86400000),
      },
      current: { monthlyUsageUsd: 4 },
      limits: { maxMonthlyUsageUsd: 5 },
    })
    await expect(run()).rejects.toThrow('monthly credit')
    expect(start).not.toHaveBeenCalled()
  })
  it('resumes existing paid runs even when the budget has since been used', async () => {
    requests.findUnique.mockResolvedValue({
      id: 1,
      remote_run_id: 'remote-1',
      item_limit: 150,
    })
    await run()
    expect(start).not.toHaveBeenCalled()
    expect(requests.aggregate).not.toHaveBeenCalled()
  })
  it('never starts another run after an ambiguous start response', async () => {
    start.mockRejectedValueOnce(new Error('secret provider response'))
    await expect(run()).rejects.toThrow('start is uncertain')
    requests.findUnique.mockResolvedValue({
      id: 1,
      remote_run_id: null,
      item_limit: 150,
    })
    await expect(run()).rejects.toThrow('reconciliation')
    expect(start).toHaveBeenCalledTimes(1)
  })
  it.each([400, 401, 403, 404, 422])(
    'releases a reservation after an explicit %s start rejection',
    async statusCode => {
      start.mockRejectedValueOnce(
        Object.assign(new Error('do not expose provider details'), {
          statusCode,
        }),
      )
      await expect(run()).rejects.toThrow('rejected before starting')
      expect(requests.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'rejected',
            charged_usd_cents: 0,
          }),
        }),
      )
    },
  )
  it.each([429, 500, 503, undefined])(
    'retains reservations for uncertain %s failures',
    async statusCode => {
      start.mockRejectedValueOnce(
        Object.assign(new Error('uncertain'), { statusCode }),
      )
      await expect(run()).rejects.toThrow('start is uncertain')
      expect(requests.updateMany).not.toHaveBeenCalled()
    },
  )
  it('distinguishes inaccessible data from retryable source errors', async () => {
    listItems.mockResolvedValue({ items: [{ error: 'no_items' }], total: 1 })
    await expect(run()).rejects.toBeInstanceOf(
      BuyerFinderSourceUnavailableError,
    )
  })
  it('retains accessible comments when another dataset row is unavailable', async () => {
    listItems.mockResolvedValue({
      items: [
        { error: 'no_items' },
        { id: 'buyer-comment', text: 'How much?' },
      ],
      total: 2,
    })
    expect(await run()).toEqual([{ id: 'buyer-comment', text: 'How much?' }])
    expect(listItems).toHaveBeenCalledTimes(1)
  })
  it.each(['RUNNING', 'FAILED', 'ABORTED', 'TIMED-OUT'])(
    'rejects %s instead of accepting it as an empty success',
    async status => {
      waitForFinish.mockResolvedValue({ status, defaultDatasetId: 'dataset-1' })
      await expect(run()).rejects.toThrow(status)
      expect(listItems).not.toHaveBeenCalled()
    },
  )
  it('paginates the dataset without exceeding the retained item cap', async () => {
    listItems
      .mockResolvedValueOnce({
        items: Array.from({ length: 100 }, (_, id) => ({ id })),
        total: 300,
      })
      .mockResolvedValueOnce({
        items: Array.from({ length: 50 }, (_, id) => ({ id: id + 100 })),
        total: 300,
      })
    expect(await run()).toHaveLength(150)
    expect(listItems.mock.calls).toEqual([
      [{ offset: 0, limit: 100 }],
      [{ offset: 100, limit: 50 }],
    ])
  })
  it('does not accept Actor error rows as a successful empty source', async () => {
    listItems.mockResolvedValue({
      items: [{ error: 'private account' }],
      total: 1,
    })
    await expect(run()).rejects.toThrow('source error')
  })
  it('blocks unreviewed Actors', async () => {
    await expect(
      service.run('job-1', 'other/private-scraper', {}, 10),
    ).rejects.toThrow('approved')
    expect(start).not.toHaveBeenCalled()
  })

  it('reconciles stable billed costs without starting an Actor', async () => {
    requests.findMany.mockResolvedValue([{ id: 10, remote_run_id: 'finished' }])
    getRun.mockResolvedValue({
      status: 'SUCCEEDED',
      finishedAt: new Date(Date.now() - 30000),
      usageTotalUsd: 0.0123,
    })
    expect(await service.reconcile()).toEqual({ checked: 1, settled: 1 })
    expect(requests.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ charged_usd_cents: 2 }),
      }),
    )
    expect(start).not.toHaveBeenCalled()
  })
  it('retains reservations if billing is preliminary, missing or unavailable', async () => {
    requests.findMany.mockResolvedValue([{ id: 10, remote_run_id: 'finished' }])
    getRun.mockResolvedValue({
      status: 'SUCCEEDED',
      finishedAt: new Date(),
      usageTotalUsd: 0,
    })
    expect((await service.reconcile()).settled).toBe(0)
    getRun.mockRejectedValue(new Error('unavailable'))
    expect((await service.reconcile()).settled).toBe(0)
    expect(requests.updateMany).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })
  it('uses confirmed charges rather than full old reservations for new work', async () => {
    process.env.BUYER_FINDER_APIFY_DAILY_BUDGET_USD = '0.20'
    ledger = [entry(10, 1), entry(10, 1)]
    await run()
    expect(start).toHaveBeenCalledTimes(1)
  })
  it('allows a pilot scan beyond the former fifty-cent cutoff while keeping the cycle ceiling', async () => {
    delete process.env.BUYER_FINDER_APIFY_DAILY_BUDGET_USD
    delete process.env.BUYER_FINDER_APIFY_RUN_BUDGET_USD
    ledger = [entry(80, 80)]
    await run()
    expect(start).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ maxTotalChargeUsd: 0.25 }),
    )
    ledger = [entry(390, 390)]
    await expect(run()).rejects.toThrow('monthly reservation')
    expect(start).toHaveBeenCalledTimes(1)
  })
  it('gives searches and comments the full request allowance without location quotas', async () => {
    process.env.BUYER_FINDER_APIFY_DAILY_BUDGET_USD = '0.50'
    await service.run('lagos-search', 'apify/facebook-search-scraper', {}, 24, {
      state: 'Lagos',
      kind: 'discovery',
    })
    expect(start).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ maxTotalChargeUsd: 0.1 }),
    )
    ledger = [entry(4, 4, 'Lagos', 'discovery')]
    await service.run(
      'more-lagos-search',
      'apify/facebook-search-scraper',
      {},
      24,
      { state: 'Lagos', kind: 'discovery' },
    )
    await service.run('abuja-search', 'apify/facebook-search-scraper', {}, 24, {
      state: 'Abuja',
      kind: 'discovery',
    })
    expect(start).toHaveBeenCalledTimes(3)
    await service.run(
      'lagos-comments',
      'apify/facebook-comments-scraper',
      {},
      15,
      { state: 'Lagos', kind: 'comments' },
    )
    expect(start).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ maxTotalChargeUsd: 0.1 }),
    )
  })
  it('retains the global daily limit for location-tagged requests', async () => {
    process.env.BUYER_FINDER_APIFY_DAILY_BUDGET_USD = '0.50'
    ledger = [entry(45, 45, 'Abuja', 'discovery')]
    await expect(
      service.run('lagos-search', 'apify/facebook-search-scraper', {}, 24, {
        state: 'Lagos',
        kind: 'discovery',
      }),
    ).rejects.toThrow('daily budget')
    expect(start).not.toHaveBeenCalled()
  })
  it('retains monthly and unsettled-run protection for location-tagged requests', async () => {
    ledger = [entry(395)]
    await expect(
      service.run('lagos-search', 'apify/facebook-search-scraper', {}, 24, {
        state: 'Lagos',
        kind: 'discovery',
      }),
    ).rejects.toThrow('monthly reservation')
    expect(start).not.toHaveBeenCalled()
  })
  it('reuses shared requests without spending again for another location', async () => {
    requests.findUnique.mockResolvedValue({
      id: 1,
      remote_run_id: 'shared',
      item_limit: 24,
    })
    ledger = [entry(400)]
    await service.run(
      'shared-post',
      'apify/facebook-comments-scraper',
      {},
      24,
      { state: 'Abuja', kind: 'comments' },
    )
    expect(requests.create).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })
})

describe('public source URLs', () => {
  it.each([
    'https://facebook.com.evil.example/post',
    'http://facebook.com/post',
    'https://user:pass@facebook.com/post',
    'https://facebook.com/groups/123/members',
    'https://facebook.com/login',
    'https://localhost/post',
    'https://facebook.com:8080/post',
  ])('rejects %s', url => {
    expect(publicSourceUrl(url, 'facebook')).toBeNull()
  })
  it('accepts HTTPS Facebook and Instagram post URLs', () => {
    expect(
      publicSourceUrl(
        'https://www.facebook.com/groups/123/posts/456/',
        'facebook',
      ),
    ).toBeTruthy()
    expect(
      publicSourceUrl('https://www.facebook.com/page/posts/123', 'facebook'),
    ).toBeTruthy()
    expect(
      publicSourceUrl('https://www.instagram.com/p/123/', 'instagram'),
    ).toBeTruthy()
  })
})
