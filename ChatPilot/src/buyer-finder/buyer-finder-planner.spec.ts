import {
  budgetUsed,
  citySearchTerms,
  publicPostScore,
  selectPublicPosts,
  settledChargeCents,
  sourceYieldScore,
} from './buyer-finder-planner'

describe('Buyer Finder bounded reach planner', () => {
  const now = new Date('2026-12-31T10:00:00Z')
  const job = (date: string) =>
    `buyer-finder-manual-${Math.floor(new Date(date).getTime() / 300000)}`
  const post = (
    id: number,
    owner: string,
    caption = `Duplex ${id} for sale in Lagos`,
    comments = 20,
  ) => ({
    post: {
      id,
      caption,
      comment_count: comments,
      published_at: new Date(now.getTime() - 3600000),
      raw_payload: { user: { id: owner } },
    },
  })
  it.each(['Lagos', 'Abuja', 'Rivers', 'Enugu', 'Oyo', 'Kano'])(
    'broadens %s deterministically within one daily collection',
    state => {
      const first = citySearchTerms(state, job('2026-12-31T08:00:00Z'))
      expect(first.length).toBeGreaterThan(1)
      expect(first.length).toBeLessThanOrEqual(3)
      expect(citySearchTerms(state, job('2026-12-31T20:00:00Z'))).toEqual(first)
      expect(citySearchTerms(state, job('2027-01-01T08:00:00Z'))).not.toEqual(
        first,
      )
      if (state === 'Rivers') expect(first.join(' ')).toContain('Port Harcourt')
    },
  )
  it('prioritises active relevant posts but spreads samples across sellers', () => {
    const selected = selectPublicPosts(
      [
        post(1, 'seller-a', undefined, 100),
        post(2, 'seller-a', undefined, 90),
        post(3, 'seller-b', undefined, 30),
      ],
      ['Lagos'],
      now,
      2,
    )
    expect(selected.map(x => x.post.id)).toEqual([1, 3])
  })
  it('does not spend on unrelated, stale, future or wrong-location posts', () => {
    const invalid = [
      { ...post(1, 'a').post, caption: 'Forex giveaway, property returns' },
      { ...post(2, 'a').post, caption: 'Beautiful birthday celebration' },
      { ...post(3, 'a').post, caption: 'Duplex for sale in Abuja' },
      {
        ...post(4, 'a').post,
        published_at: new Date(now.getTime() - 49 * 3600000),
      },
      { ...post(5, 'a').post, published_at: new Date(now.getTime() + 1000) },
    ]
    for (const row of invalid)
      expect(publicPostScore(row, ['Lagos'], now)).toBe(-1)
  })
  it('skips duplicate adverts without confusing them with buyers', () => {
    const caption =
      'A four-bedroom duplex with a swimming pool for sale in Lagos'
    expect(
      selectPublicPosts(
        [post(1, 'a', caption), post(2, 'b', caption)],
        ['Lagos'],
        now,
        5,
      ),
    ).toHaveLength(1)
  })
  it('favours proven sources without treating an untested source as worthless', () => {
    expect(sourceYieldScore({ comments: 100, buyers: 20 })).toBeGreaterThan(
      sourceYieldScore(),
    )
    expect(sourceYieldScore()).toBeGreaterThan(
      sourceYieldScore({ comments: 100, buyers: 0 }),
    )
  })
  it('settles only stable final provider costs and rounds up to protect credits', () => {
    const run = {
      status: 'SUCCEEDED',
      finishedAt: new Date(now.getTime() - 20000),
      usageTotalUsd: 0.0123,
    }
    expect(settledChargeCents(run, now.getTime())).toBe(2)
    expect(
      settledChargeCents({ ...run, usageTotalUsd: 0 }, now.getTime()),
    ).toBe(0)
    for (const change of [
      { status: 'RUNNING' },
      { finishedAt: now },
      { usageTotalUsd: undefined },
      { usageTotalUsd: -1 },
      { usageTotalUsd: NaN },
    ])
      expect(
        settledChargeCents({ ...run, ...change }, now.getTime()),
      ).toBeNull()
    expect(
      budgetUsed({ reserved_usd_cents: 10, charged_usd_cents: null }),
    ).toBe(10)
    expect(budgetUsed({ reserved_usd_cents: 10, charged_usd_cents: 2 })).toBe(2)
    expect(budgetUsed({ reserved_usd_cents: 10, charged_usd_cents: 12 })).toBe(
      12,
    )
  })
})
