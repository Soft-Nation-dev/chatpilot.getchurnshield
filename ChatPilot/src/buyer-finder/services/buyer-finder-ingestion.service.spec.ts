import { BuyerFinderIngestionService } from './buyer-finder-ingestion.service'
import {
  BuyerFinderBudgetDeferredError,
  BuyerFinderSourceUnavailableError,
} from './buyer-finder-apify.service'

describe('BuyerFinderIngestionService adaptive scanning', () => {
  const service = new BuyerFinderIngestionService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  )
  const now = new Date('2026-11-29T08:00:00.000Z')

  it('keeps identical ID-less comments on different posts separate', () => {
    const raw = { text: 'Is this available?', ownerUsername: 'buyer' }
    const first = (service as any).normalizeComment(raw, 'instagram', 'post-1')
    const second = (service as any).normalizeComment(raw, 'instagram', 'post-2')
    expect(first.externalId).not.toBe(second.externalId)
    expect(first.externalId).toBe(
      (service as any).normalizeComment(raw, 'instagram', 'post-1').externalId,
    )
    expect(first.authorProfileUrl).toBe('https://www.instagram.com/buyer/')
  })

  it('understands Facebook profile-shaped authors and numeric comment counts', () => {
    const comment = (service as any).normalizeComment(
      {
        id: '123',
        text: 'I want to buy',
        profile: { id: '456', name: 'Buyer' },
      },
      'facebook',
      'post-1',
    )
    expect(comment.authorName).toBe('Buyer')
    expect(comment.authorExternalId).toBe('456')
    const post = (service as any).normalizePost(
      { id: 'post-1', url: 'https://facebook.com/page/posts/123', comments: 9 },
      'facebook',
      now,
    )
    expect(post.commentCount).toBe(9)
  })

  it('does not mistake an image CDN URL for a source post', () => {
    expect(
      (service as any).normalizePost(
        { id: '123', displayUrl: 'https://cdn.example/photo.jpg' },
        'instagram',
        now,
      ),
    ).toBeNull()
  })

  it('uses the comment profile and timestamp rather than a nested post identity', () => {
    const result = (service as any).normalizeComment(
      {
        id: 'comment-9',
        text: 'Price?',
        profileId: 'buyer-9',
        profileName: 'Interested buyer',
        profileUrl: 'https://facebook.com/buyer-9',
        author: { id: 'seller', name: 'Post seller' },
        date: now.toISOString(),
      },
      'facebook',
      'post-1',
    )
    expect(result).toMatchObject({
      authorExternalId: 'buyer-9',
      authorName: 'Interested buyer',
      authorProfileUrl: 'https://facebook.com/buyer-9',
      commentedAt: now,
    })
  })

  it('uses a 90-day, 100-post plan until an account is backfilled', () => {
    const plan = (service as any).postFetchPlan(
      { backfill_completed_at: null, last_scanned_at: now },
      now,
    )

    expect(plan).toEqual({
      backfill: true,
      since: new Date('2026-08-31T08:00:00.000Z'),
      limit: 100,
    })
  })

  it('limits public sources to 48 hours even on their very first scan', () => {
    expect((service as any).postFetchPlan({ source: 'public' }, now)).toEqual({
      backfill: false,
      since: new Date('2026-11-27T08:00:00.000Z'),
      limit: 24,
    })
  })

  it('normalizes Facebook post IDs across group, search and page results', () => {
    const raw = {
      id: 'opaque-graph-id',
      legacyId: '123',
      url: 'https://facebook.com/groups/99/posts/123/',
      time: now.toISOString(),
    }
    const post = (service as any).normalizePost(raw, 'facebook', now)
    expect(post.externalId).toBe('facebook-123')
    expect(post.legacyExternalId).toBe('facebook-opaque-graph-id')
  })

  it('uses a bounded incremental plan with a two-hour overlap afterwards', () => {
    const plan = (service as any).postFetchPlan(
      {
        backfill_completed_at: new Date('2026-11-28T08:00:00.000Z'),
        last_scanned_at: new Date('2026-11-29T07:30:00.000Z'),
      },
      now,
    )

    expect(plan).toEqual({
      backfill: false,
      since: new Date('2026-11-29T05:30:00.000Z'),
      limit: 25,
    })
  })

  it('keeps newly discovered posts eligible for comment checks for seven days', () => {
    const post = (service as any).normalizePost(
      {
        id: 'post-1',
        permalink_url: 'https://facebook.com/post-1',
        created_time: '2026-11-29T07:00:00.000Z',
      },
      'facebook',
      new Date('2026-11-01T00:00:00.000Z'),
    )

    expect(post.eligibleUntil).toEqual(new Date('2026-12-06T07:00:00.000Z'))
  })
})

describe('public ingestion credit protection', () => {
  const originalEnv = { ...process.env }
  beforeEach(() => {
    process.env.BUYER_FINDER_ENABLED = 'true'
    process.env.BUYER_FINDER_PUBLIC_ENABLED = 'true'
    process.env.APIFY_TOKEN = 'test-only'
    delete process.env.BUYER_FINDER_APIFY_NOT_BEFORE_MS
  })
  afterEach(() => {
    process.env = { ...originalEnv }
  })
  const setup = () => {
    const account = {
      id: 1,
      source: 'public',
      platform: 'facebook',
      company_id: null,
      states: ['Lagos'],
      external_id: 'page1',
      last_scanned_at: null,
    }
    const settings = [7, 8].map(company_id => ({
      id: company_id,
      company_id,
      target_states: ['Lagos'],
      min_post_comments: 3,
    }))
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      buyer_finder_settings: {
        findMany: jest.fn().mockResolvedValue(settings),
        updateMany: jest.fn(),
      },
      buyer_finder_accounts: {
        findMany: jest.fn().mockResolvedValue([account]),
        update: jest.fn(),
      },
      buyer_finder_comments: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn(async ({ create }) => ({ ...create, id: 9 })),
      },
      buyer_finder_candidates: { findMany: jest.fn().mockResolvedValue([]) },
      buyer_finder_posts: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        upsert: jest.fn(async ({ create }) => ({
          ...create,
          id: 2,
          context_status: 'pending',
        })),
      },
    }
    const ai = { generate: jest.fn() }
    const service = new BuyerFinderIngestionService(
      prisma as any,
      ai as any,
      { sync: jest.fn() } as any,
      {} as any,
    )
    const fetchPosts = jest
      .spyOn(service as any, 'fetchPosts')
      .mockResolvedValue({ rows: [], succeeded: true })
    const fetchComments = jest
      .spyOn(service as any, 'fetchComments')
      .mockResolvedValue({ rows: [], succeeded: true })
    const jobKey = `buyer-finder-manual-${Math.floor(Date.now() / 300000)}`
    const row = {
      id: '123',
      url: 'https://facebook.com/page/posts/123',
      time: new Date(Date.now() - 3600000).toISOString(),
      text: 'Home in Lagos',
      commentsCount: 1,
    }
    return {
      prisma,
      service,
      ai,
      account,
      fetchPosts,
      fetchComments,
      jobKey,
      row,
    }
  }
  it('does not scrape a successful shared source again for a second client that day', async () => {
    const s = setup()
    Object.assign(s.account, { last_scanned_at: new Date() })
    await s.service.scan(s.jobKey)
    expect(s.fetchPosts).not.toHaveBeenCalled()
    expect(s.fetchComments).not.toHaveBeenCalled()
  })
  it.each([true, false])(
    'continues to other posts after an unavailable comment source (known=%s)',
    async known => {
      const s = setup()
      s.fetchPosts.mockResolvedValue({
        rows: [
          s.row,
          {
            ...s.row,
            id: '124',
            url: 'https://facebook.com/page/posts/124',
            text: 'Apartment for sale Lagos',
          },
        ],
        succeeded: true,
      })
      let id = 10
      s.prisma.buyer_finder_posts.upsert.mockImplementation(
        async ({ create }) => ({
          ...create,
          id: id++,
          context_status: 'ready',
        }),
      )
      s.fetchComments
        .mockRejectedValueOnce(
          known
            ? new BuyerFinderSourceUnavailableError('unavailable')
            : new Error('temporary failure'),
        )
        .mockResolvedValueOnce({
          rows: [
            { id: 'real-comment', text: 'How much?', profile: { id: 'buyer' } },
          ],
          succeeded: true,
        })
      const result = await s.service.scan(s.jobKey)
      expect(s.fetchComments).toHaveBeenCalledTimes(2)
      expect(s.prisma.buyer_finder_comments.upsert).toHaveBeenCalledTimes(1)
      expect(result.commentIds).toEqual([9])
      expect(result.failedAccounts).toBe(known ? 0 : 1)
      expect(s.prisma.buyer_finder_posts.update).toHaveBeenCalledTimes(1)
      expect(result.locations?.[0].errors).toBe(1)
    },
  )
  it('rejects old or undated public posts before comments or AI', async () => {
    const s = setup()
    s.fetchPosts.mockResolvedValue({
      rows: [
        { ...s.row, time: new Date(Date.now() - 49 * 3600000).toISOString() },
        { ...s.row, time: null },
      ],
      succeeded: true,
    })
    await s.service.scan(s.jobKey)
    expect(s.prisma.buyer_finder_posts.upsert).not.toHaveBeenCalled()
    expect(s.fetchComments).not.toHaveBeenCalled()
    expect(s.ai.generate).not.toHaveBeenCalled()
  })
  it('does not re-harvest known public posts', async () => {
    const s = setup()
    s.fetchPosts.mockResolvedValue({ rows: [s.row], succeeded: true })
    s.prisma.buyer_finder_posts.findFirst.mockResolvedValue({
      external_id: 'legacy-post',
      last_comments_scan_at: new Date(),
    } as never)
    await s.service.scan(s.jobKey)
    expect(s.fetchComments).not.toHaveBeenCalled()
  })
  it('keeps filtered comment IDs but does not spend AI credit on a noise-only post', async () => {
    const s = setup()
    s.fetchPosts.mockResolvedValue({ rows: [s.row], succeeded: true })
    s.fetchComments.mockResolvedValue({
      rows: [{ id: 'comment-1', text: 'Amen 🙏' }],
      succeeded: true,
    })
    const result = await s.service.scan(s.jobKey)
    expect(s.prisma.buyer_finder_comments.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          external_id: 'facebook-comment-1',
          status: 'filtered',
        }),
      }),
    )
    expect(result.commentIds).toEqual([])
    expect(s.ai.generate).not.toHaveBeenCalled()
  })
  it('reallocates an unclaimed city-pool candidate without scraping or AI', async () => {
    const s = setup()
    Object.assign(s.account, { last_scanned_at: new Date() })
    s.prisma.buyer_finder_candidates.findMany.mockResolvedValue([
      { comment_id: 42 },
    ] as never)
    const result = await s.service.scan(s.jobKey)
    expect(result.commentIds).toContain(42)
    expect(s.fetchPosts).not.toHaveBeenCalled()
  })

  it('continues to another state when one state reaches its protected budget', async () => {
    const s = setup()
    s.prisma.buyer_finder_settings.findMany.mockResolvedValue([
      {
        id: 7,
        company_id: 7,
        target_states: ['Lagos', 'Abuja'],
        min_post_comments: 1,
      },
    ] as never)
    s.prisma.buyer_finder_accounts.findMany.mockResolvedValue([
      { ...s.account, account_type: 'city_search' },
      { ...s.account, id: 2, states: ['Abuja'], account_type: 'city_search' },
    ] as never)
    s.fetchPosts.mockImplementation(async (...args: unknown[]) => {
      if ((args[0] as any).states[0] === 'Lagos')
        throw new BuyerFinderBudgetDeferredError('budget')
      return { rows: [], succeeded: true }
    })
    const result = await s.service.scan(s.jobKey)
    expect(s.fetchPosts).toHaveBeenCalledTimes(2)
    expect(result.failedAccounts).toBe(0)
    expect(result.locations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: 'Lagos', budgetDeferred: true }),
        expect.objectContaining({
          state: 'Abuja',
          budgetDeferred: false,
          errors: 0,
        }),
      ]),
    )
  })

  it('skips AI extraction for explicit public property context', async () => {
    const s = setup()
    Object.assign(s.prisma.buyer_finder_posts, {
      findUnique: jest.fn().mockResolvedValue({
        id: 2,
        caption: '4-bedroom duplex in Lagos',
        account: { source: 'public', states: ['Lagos'] },
      }),
    })
    await (s.service as any).enrichPostContext(2)
    expect(s.ai.generate).not.toHaveBeenCalled()
    expect(s.prisma.buyer_finder_posts.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: {
        property_type: '4-bedroom duplex',
        specific_location: 'Lagos',
        context_status: 'ready',
      },
    })
  })

  it('saves and queues every distinct buyer while retaining seller IDs as filtered', async () => {
    const s = setup()
    Object.assign(s.account, {
      external_id: 'city-search:Lagos',
      account_type: 'city_search',
    })
    const advert = 'NOW SELLING a luxury duplex in Lagos. Price 60 million'
    s.fetchPosts.mockResolvedValue({
      rows: [
        { ...s.row, text: advert, user: { id: 'seller' }, commentsCount: 5 },
      ],
      succeeded: true,
    })
    const rows = [
      { id: 'buyer-1', profileId: 'person-1', text: 'Price?' },
      { id: 'buyer-2', profileId: 'person-2', text: 'DM' },
      {
        id: 'buyer-3',
        profileId: 'person-3',
        text: 'Can I book an inspection?',
      },
      { id: 'seller-1', profileId: 'seller', text: 'DM for price' },
      { id: 'copy-1', profileId: 'copy', text: advert },
    ]
    s.fetchComments.mockResolvedValue({
      rows: [...rows, rows[0]],
      succeeded: true,
    })
    const saved = new Map<string, any>()
    s.prisma.buyer_finder_comments.upsert.mockImplementation(
      async ({ create }) => {
        if (!saved.has(create.external_id))
          saved.set(create.external_id, { ...create, id: saved.size + 1 })
        return saved.get(create.external_id)
      },
    )
    jest
      .spyOn(s.service as any, 'enrichPostContext')
      .mockResolvedValue(undefined)
    const result = await s.service.scan(s.jobKey)
    expect(result.commentIds).toEqual([1, 2, 3])
    expect(saved.size).toBe(5)
    expect([...saved.values()].map(row => row.status)).toEqual([
      'pending',
      'pending',
      'pending',
      'filtered',
      'filtered',
    ])
    expect(s.ai.generate).not.toHaveBeenCalled()
  })

  it('collects city posts before spending credit discovering additional pages', async () => {
    const s = setup()
    const calls: string[] = []
    s.prisma.buyer_finder_accounts.findMany.mockResolvedValue([
      { ...s.account, id: 2, account_type: 'page_discovery' },
      { ...s.account, account_type: 'city_search' },
    ] as never)
    s.fetchPosts.mockImplementation(async () => {
      calls.push('city-posts')
      return { rows: [], succeeded: true }
    })
    jest
      .spyOn(s.service as any, 'discoverFacebook')
      .mockImplementation(async () => {
        calls.push('page-discovery')
        return 0
      })
    await s.service.scan(s.jobKey)
    expect(calls).toEqual(['city-posts', 'page-discovery'])
  })

  it('discovers public group links from city search results without a curated list', async () => {
    const s = setup()
    s.fetchPosts.mockRestore()
    const apify = {
      run: jest.fn().mockResolvedValue([
        {
          url: 'https://www.facebook.com/groups/123/posts/456/',
          groupTitle: 'Lagos homes',
        },
        {
          url: 'https://www.facebook.com/groups/789/posts/999/',
          isPrivate: true,
        },
      ]),
    }
    const service = new BuyerFinderIngestionService(
      {} as any,
      {} as any,
      {} as any,
      apify as any,
    )
    const save = jest.spyOn(service as any, 'saveAccount').mockResolvedValue({})
    const result = await (service as any).fetchPosts(
      {
        ...s.account,
        account_type: 'city_search',
        profile_url: 'https://www.facebook.com/',
      },
      {
        since: new Date(Date.now() - 48 * 3600000),
        limit: 15,
        backfill: false,
      },
      s.jobKey,
    )
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: 'group:123',
        state: 'Lagos',
        url: 'https://www.facebook.com/groups/123/',
      }),
    )
    expect(result.rows).toHaveLength(1)
    expect(apify.run).toHaveBeenCalledWith(
      expect.stringContaining('public-v2:city-posts:Lagos:'),
      expect.any(String),
      expect.objectContaining({ searchType: 'posts', resultsLimit: 15 }),
      15,
      { state: 'Lagos', kind: 'discovery' },
    )
  })
})
