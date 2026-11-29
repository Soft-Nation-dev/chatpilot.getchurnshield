import { BuyerFinderIngestionService } from './buyer-finder-ingestion.service'

describe('BuyerFinderIngestionService adaptive scanning', () => {
  const service = new BuyerFinderIngestionService(
    {} as any,
    {} as any,
    {} as any,
  )
  const now = new Date('2026-11-29T08:00:00.000Z')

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
