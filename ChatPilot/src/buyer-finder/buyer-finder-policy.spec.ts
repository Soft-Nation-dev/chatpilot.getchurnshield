import {
  buyerCommentFilter,
  citySearchName,
  citySearchTerm,
  inferredLocation,
  sharedPublicScope,
  reviewBuyerComment,
} from './buyer-finder-policy'

describe('shared city collection policy', () => {
  const job = (iso: string) =>
    `buyer-finder-manual-${Math.floor(new Date(iso).getTime() / 300000)}`
  it('reuses the same collection key for different clicks on the same UTC day', () => {
    expect(sharedPublicScope('posts', '12', job('2026-12-28T01:00:00Z'))).toBe(
      sharedPublicScope('posts', '12', job('2026-12-28T21:00:00Z')),
    )
    expect(
      sharedPublicScope('posts', '12', job('2026-12-28T21:00:00Z')),
    ).not.toBe(sharedPublicScope('posts', '12', job('2026-12-29T01:00:00Z')))
  })
  it('never creates a second comment collection scope for the same post', () => {
    expect(
      sharedPublicScope(
        'comments',
        'facebook:456',
        job('2026-12-28T01:00:00Z'),
        'once',
      ),
    ).toBe(
      sharedPublicScope(
        'comments',
        'facebook:456',
        job('2027-01-28T01:00:00Z'),
        'once',
      ),
    )
  })
  it('rotates search terms across days, not across customers', () => {
    const first = job('2026-12-28T01:00:00Z')
    expect(citySearchTerm('Rivers', first)).toContain('Port Harcourt')
    expect(citySearchTerm('Lagos', first)).not.toBe(
      citySearchTerm('Lagos', job('2026-12-29T01:00:00Z')),
    )
    expect(citySearchName('Abuja')).toBe('Abuja')
  })
  it('uses post location before the page and never invents a multi-city fallback', () => {
    expect(
      inferredLocation({
        caption: 'Duplex in Port Harcourt',
        account: { states: ['Lagos'] },
      }),
    ).toBe('Rivers')
    expect(
      inferredLocation({
        caption: 'Duplex',
        account: { display_name: 'Abuja homes', states: ['Lagos', 'Abuja'] },
      }),
    ).toBe('Abuja')
    expect(
      inferredLocation({
        caption: 'Duplex',
        account: { states: ['Lagos', 'Abuja'] },
      }),
    ).toBeNull()
  })
  it('removes emoji from model input, not from the saved original', () => {
    expect(buyerCommentFilter('😍 price? 🙏')).toMatchObject({
      eligible: true,
      cleaned: 'price?',
    })
    expect(buyerCommentFilter('DM')).toMatchObject({ eligible: true })
    expect(buyerCommentFilter('price?', 'Real estate agent')).toMatchObject({
      eligible: false,
    })
  })

  it.each([
    '*NOW SELLING!!!* Luxury 3 bedroom property FOR SALE Lagos Price: #60M',
    'FOR SALE: Duplex in Lagos. Location: Lekki. Inspection available.',
    'Luxury duplex, price 60M. For more enquiries and inspection call 08000000000',
    'Location Lagos, price available #realestateagent',
  ])('rejects seller adverts despite buyer keywords: %s', text => {
    expect(buyerCommentFilter(text).eligible).toBe(false)
  })

  it.each([
    'price?',
    'DM',
    'How much is this house for sale?',
    'Does the price include agent fees?',
    'Can I inspect on Saturday?',
  ])('preserves genuine questions: %s', text => {
    expect(buyerCommentFilter(text).eligible).toBe(true)
  })

  it('rejects the actual post owner even when the source is a virtual city account', () => {
    expect(
      reviewBuyerComment({
        comment_text: 'Available, DM',
        author_external_id: 'seller',
        post: {
          raw_payload: { user: { id: 'seller' } },
          account: { external_id: 'city-search:Lagos' },
        },
      }).eligible,
    ).toBe(false)
    expect(
      reviewBuyerComment({
        comment_text: 'Available?',
        author_external_id: 'buyer',
        post: { raw_payload: { user: { id: 'seller' } } },
      }).eligible,
    ).toBe(true)
  })

  it('rejects copied captions independently of seller identity', () => {
    const caption = 'Three bedroom duplex with pool, price 60 million'
    expect(
      reviewBuyerComment({ comment_text: caption, post: { caption } }).eligible,
    ).toBe(false)
    expect(
      reviewBuyerComment({
        comment_text: 'What is the price?',
        post: { caption },
      }).eligible,
    ).toBe(true)
  })
})
