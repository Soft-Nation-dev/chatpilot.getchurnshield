import { BuyerFinderIngestionService } from './buyer-finder-ingestion.service'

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
