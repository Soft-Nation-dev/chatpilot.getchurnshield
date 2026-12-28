import {
  BuyerFinderApifyService,
  publicSourceUrl,
} from './buyer-finder-apify.service'

const start = jest.fn()
const waitForFinish = jest.fn()
const listItems = jest.fn()
const getUser = jest.fn()
const getLimits = jest.fn()
jest.mock('apify-client', () => ({
  ApifyClient: jest.fn().mockImplementation(() => ({
    actor: () => ({ start }),
    run: () => ({ waitForFinish }),
    dataset: () => ({ listItems }),
    user: () => ({ get: getUser, limits: getLimits }),
  })),
}))

describe('Buyer Finder paid public runs', () => {
  const originalEnv = { ...process.env }
  let requests: any
  let service: BuyerFinderApifyService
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
    requests = {
      findUnique: jest.fn().mockResolvedValue(null),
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
    requests.aggregate.mockResolvedValue({ _sum: { reserved_usd_cents: 195 } })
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
    requests.aggregate.mockResolvedValue({ _sum: { reserved_usd_cents: 400 } })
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
