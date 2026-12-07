import { BuyerFinderConnectedSourceService } from './buyer-finder-connected-source.service'

describe('BuyerFinderConnectedSourceService', () => {
  const socialRow = {
    id: 31,
    company_id: 7,
    platform: 'facebook',
    external_id: 'page-1',
    page_id: 'page-1',
    ig_user_id: null,
    name: 'Acme Homes',
    username: null,
    access_token: 'encrypted-token',
    token_expires_at: null,
    last_error: null,
    is_active: true,
  }

  function setup() {
    const prisma = {
      social_accounts: {
        findMany: jest.fn().mockResolvedValue([socialRow]),
        findFirst: jest.fn().mockResolvedValue(socialRow),
      },
      buyer_finder_accounts: {
        upsert: jest.fn().mockResolvedValue({ id: 44 }),
        update: jest.fn().mockResolvedValue({ id: 44 }),
      },
    }
    const graph = {
      get: jest.fn().mockResolvedValue({
        success: true,
        error: null,
        isAuthError: false,
        data: { data: [{ id: 'post-1', message: 'House for sale' }] },
      }),
    }
    const socialAccounts = {
      token: jest.fn().mockReturnValue('page-token'),
      clearError: jest.fn().mockResolvedValue(undefined),
      recordError: jest.fn().mockResolvedValue(undefined),
    }
    return {
      service: new BuyerFinderConnectedSourceService(
        prisma as any,
        graph as any,
        socialAccounts as any,
      ),
      prisma,
      graph,
      socialAccounts,
    }
  }

  it('maps each connected Meta account to the company that owns it', async () => {
    const setupValue = setup()
    const result = await setupValue.service.sync([
      { company_id: 7, target_states: ['Lagos'] },
    ])

    expect(result.companyIds.has(7)).toBe(true)
    expect(setupValue.prisma.buyer_finder_accounts.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          company_id: 7,
          social_account_id: 31,
          source: 'connected_social',
          platform: 'facebook',
          external_id: 'page-1',
        }),
      }),
    )
  })

  it('reads owned Page posts through Graph API without copying the token', async () => {
    const setupValue = setup()
    const rows = await setupValue.service.fetchPosts(
      {
        id: 44,
        company_id: 7,
        platform: 'facebook',
        external_id: 'page-1',
        social_account_id: 31,
      },
      { since: new Date('2026-08-01T00:00:00.000Z'), limit: 100 },
    )

    expect(rows.succeeded).toBe(true)
    expect(rows.rows).toHaveLength(1)
    expect(setupValue.socialAccounts.token).toHaveBeenCalledWith(socialRow)
    expect(setupValue.graph.get).toHaveBeenCalledWith(
      'page-1/published_posts',
      expect.objectContaining({
        access_token: 'page-token',
        limit: 100,
        since: 1785542400,
      }),
    )
  })

  it('requires tenant ownership before reading comments and preserves an incomplete scan', async () => {
    const { service, prisma, graph } = setup()
    prisma.social_accounts.findFirst.mockResolvedValue(null)
    const result = await service.fetchComments({
      id: 44, company_id: 9, social_account_id: 31, platform: 'facebook',
    }, 'post-1')
    expect(prisma.social_accounts.findFirst).toHaveBeenCalledWith({
      where: { id: 31, company_id: 9, platform: 'facebook' },
    })
    expect(graph.get).not.toHaveBeenCalled()
    expect(result).toEqual({ rows: [], succeeded: false })
  })

  it('paginates owned posts up to the requested safety limit', async () => {
    const setupValue = setup()
    setupValue.graph.get
      .mockResolvedValueOnce({
        success: true,
        error: null,
        isAuthError: false,
        data: {
          data: [{ id: 'post-1' }],
          paging: { cursors: { after: 'next-page' } },
        },
      })
      .mockResolvedValueOnce({
        success: true,
        error: null,
        isAuthError: false,
        data: { data: [{ id: 'post-2' }] },
      })

    const result = await setupValue.service.fetchPosts(
      {
        id: 44,
        company_id: 7,
        platform: 'facebook',
        external_id: 'page-1',
        social_account_id: 31,
      },
      { since: new Date('2026-08-01T00:00:00.000Z'), limit: 2 },
    )

    expect(result.rows.map(row => row.id)).toEqual(['post-1', 'post-2'])
    expect(setupValue.graph.get).toHaveBeenNthCalledWith(
      2,
      'page-1/published_posts',
      expect.objectContaining({ after: 'next-page', limit: 1 }),
    )
  })
})
