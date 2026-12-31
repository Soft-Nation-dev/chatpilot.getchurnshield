import { BuyerFinderService } from './buyer-finder.service'

describe('BuyerFinderService', () => {
  it('cannot disable shadow review with a standalone settings request', async () => {
    const upsert = jest.fn().mockResolvedValue({})
    const service = new BuyerFinderService(
      { buyer_finder_settings: { upsert } } as any,
      {} as any,
      {} as any,
    )
    await service.updateSettings(7, { shadow_mode: false })
    expect(upsert.mock.calls[0][0].update.shadow_mode).toBe(true)
  })
  it('ignores unrecognized settings fields including company_id', async () => {
    const upsert = jest.fn().mockResolvedValue({})
    const service = new BuyerFinderService(
      { buyer_finder_settings: { upsert } } as any,
      {} as any,
      {} as any,
    )
    await service.updateSettings(7, {
      enabled: true,
      company_id: 99,
      last_scan_at: new Date(),
    } as any)
    const args = upsert.mock.calls[0][0]
    expect(args.where.company_id).toBe(7)
    expect(args.create.company_id).toBe(7)
    expect(args.update).not.toHaveProperty('company_id')
    expect(args.update).not.toHaveProperty('last_scan_at')
  })

  it('does not expose global scan runs or queue counts to tenants', async () => {
    const service = new BuyerFinderService({} as any, {} as any, {} as any)
    jest
      .spyOn(service, 'getSettings')
      .mockResolvedValue({ last_scan_at: null, sources: {} } as any)
    expect(await service.status(7)).toEqual({
      last_successful_scan: null,
      queue: null,
      sources: {},
      recent_runs: [],
      scan: null,
    })
  })

  it.each([
    ['active', 'scanning', true],
    ['delayed', 'retrying', true],
    ['completed', 'completed', false],
    ['failed', 'failed', false],
  ])(
    'reports %s safely with tenant-scoped results',
    async (state, stage, active) => {
      const requested = new Date('2026-12-26T12:00:00Z')
      const count = jest.fn().mockResolvedValue(2)
      const job = {
        getState: jest.fn().mockResolvedValue(state),
        progress: { stage: 'scanning', privateDetails: 'other-company' },
        attemptsMade: 1,
        opts: { attempts: 3 },
        failedReason: 'private-provider-token',
        finishedOn:
          state === 'completed' ? requested.getTime() + 60000 : undefined,
      }
      const service = new BuyerFinderService(
        { buyer_finder_allocations: { count } } as any,
        {} as any,
        { getJob: jest.fn().mockResolvedValue(job) } as any,
      )
      jest.spyOn(service, 'getSettings').mockResolvedValue({
        manual_scan_job_id: 'shared-scan',
        manual_scan_requested_at: requested,
        last_scan_at: null,
        sources: {},
      } as any)
      const result = await service.status(7)
      expect(result.scan).toMatchObject({ stage, active, new_opportunities: 2 })
      expect(count).toHaveBeenCalledWith({
        where: {
          company_id: 7,
          candidate: { is_high_intent: true, status: 'qualified' },
          allocated_at: {
            gte: requested,
            ...(job.finishedOn ? { lte: new Date(job.finishedOn) } : {}),
          },
        },
      })
      expect(JSON.stringify(result)).not.toMatch(
        /private-provider-token|other-company/,
      )
    },
  )

  it('reports cleared jobs without pretending the scan completed', async () => {
    const service = new BuyerFinderService(
      {
        buyer_finder_allocations: { count: jest.fn().mockResolvedValue(0) },
      } as any,
      {} as any,
      { getJob: jest.fn().mockResolvedValue(null) } as any,
    )
    jest.spyOn(service, 'getSettings').mockResolvedValue({
      manual_scan_job_id: 'removed',
      manual_scan_requested_at: new Date(),
      sources: {},
    } as any)
    expect((await service.status(7)).scan).toMatchObject({
      stage: 'unavailable',
      active: false,
    })
  })

  it('exposes only bounded public coverage for the company target states', async () => {
    const service = new BuyerFinderService(
      {
        buyer_finder_allocations: { count: jest.fn().mockResolvedValue(0) },
      } as any,
      {} as any,
      {
        getJob: jest.fn().mockResolvedValue({
          getState: async () => 'completed',
          opts: {},
          returnvalue: {
            locations: [
              {
                state: 'Lagos',
                posts: 12,
                comments: 25,
                budgetDeferred: true,
                privatePayload: 'secret',
              },
              { state: 'Abuja', posts: 99, comments: 99 },
            ],
          },
        }),
      } as any,
    )
    jest.spyOn(service, 'getSettings').mockResolvedValue({
      manual_scan_job_id: 'job',
      manual_scan_requested_at: new Date(),
      target_states: ['Lagos'],
      sources: {},
    } as any)
    const result = await service.status(7)
    expect(result.scan).toMatchObject({ stage: 'limited', active: false })
    expect(result.scan?.locations).toEqual([
      {
        state: 'Lagos',
        posts: 12,
        comments: 25,
        cached: false,
        budget_deferred: true,
        errors: 0,
      },
    ])
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  it('returns multiple saved buyers again after reload and hides legacy seller results', async () => {
    const row = (id: number, text: string) => ({
      id,
      candidate: {
        comment: {
          comment_text: text,
          author_name: `Buyer ${id}`,
          post: {
            caption: 'Duplex for sale in Lagos',
            account: { source: 'public' },
          },
        },
      },
      events: [],
    })
    const findMany = jest
      .fn()
      .mockResolvedValue([
        row(1, 'Price?'),
        row(2, 'DM'),
        row(3, 'Can I inspect?'),
        row(4, 'NOW SELLING duplex, price 60 million'),
      ])
    const prisma = { buyer_finder_allocations: { findMany } }
    const first = new BuyerFinderService(prisma as any, {} as any, {} as any)
    const reloaded = new BuyerFinderService(prisma as any, {} as any, {} as any)
    expect((await first.feed(7, {})).map(r => r.id)).toEqual([1, 2, 3])
    expect((await reloaded.feed(7, {})).map(r => r.id)).toEqual([1, 2, 3])
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          company_id: 7,
          candidate: { is_high_intent: true, status: 'qualified' },
        }),
        take: 50,
      }),
    )
  })

  it('persists discovery immediately while enforcing shadow review', async () => {
    const prisma = {
      buyer_finder_settings: {
        upsert: jest.fn().mockResolvedValue({
          company_id: 7,
          enabled: true,
          shadow_mode: true,
        }),
      },
    }
    const service = new BuyerFinderService(
      prisma as any,
      { sync: jest.fn(), status: jest.fn() } as any,
      { add: jest.fn() } as any,
    )

    await service.updateSettings(7, {
      enabled: true,
      shadow_mode: false,
    })

    expect(prisma.buyer_finder_settings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          enabled: true,
          shadow_mode: true,
        }),
        update: expect.objectContaining({
          enabled: true,
          shadow_mode: true,
        }),
      }),
    )
  })
})
