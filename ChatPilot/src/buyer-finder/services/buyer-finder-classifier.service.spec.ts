import { BuyerFinderClassifierService } from './buyer-finder-classifier.service'

const comment = (text: string) => ({
  id: 11,
  platform: 'instagram',
  external_id: 'instagram-comment-11',
  comment_text: text,
  author_bio: null,
  author_profile_url: 'https://instagram.com/buyer',
  phone_normalized: null,
  status: 'pending',
  post: {
    property_type: '4-bedroom duplex',
    specific_location: 'Lekki, Lagos',
    caption: '4-bedroom duplex in Lekki, Lagos',
    account: { states: ['Lagos'] },
  },
})

describe('BuyerFinderClassifierService', () => {
  function serviceFor(
    value: any,
    generate = jest
      .fn()
      .mockResolvedValue({
        provider: 'test',
        text: JSON.stringify({
          is_high_intent: true,
          intent_score: 8,
          reason: 'Buyer enquiry',
          dm_script: '',
          whatsapp_script: '',
        }),
      }),
  ) {
    const candidate = {
      id: 22,
      is_high_intent: false,
      intent_score: 1,
    }
    const tx = {
      buyer_finder_candidates: {
        upsert: jest.fn(async ({ create }) => ({ ...candidate, ...create })),
      },
      buyer_finder_comments: { update: jest.fn() },
    }
    const prisma = {
      buyer_finder_comments: { findUnique: jest.fn().mockResolvedValue(value) },
      $transaction: jest.fn(async callback => callback(tx)),
    }
    const allocation = { allocate: jest.fn() }
    return {
      service: new BuyerFinderClassifierService(
        prisma as any,
        { generate } as any,
        allocation as any,
      ),
      generate,
      allocation,
      tx,
    }
  }

  it('resumes allocation after a retry without classifying the same comment again', async () => {
    const setup = serviceFor({
      ...comment('Is this still available?'),
      status: 'classified',
      candidate: { id: 22, status: 'qualified', is_high_intent: true },
    })
    await setup.service.classify(11)
    expect(setup.generate).not.toHaveBeenCalled()
    expect(setup.tx.buyer_finder_candidates.upsert).not.toHaveBeenCalled()
    expect(setup.allocation.allocate).toHaveBeenCalledWith(22)
  })

  it('rejects praise without spending an AI request', async () => {
    const setup = serviceFor(comment('Beautiful house!'))
    const result = await setup.service.classify(11)

    expect(setup.generate).not.toHaveBeenCalled()
    expect(result?.is_high_intent).toBe(false)
    expect(setup.allocation.allocate).not.toHaveBeenCalled()
  })

  it('does not allocate stale public comments when an old job retries', async () => {
    const value = comment('price?')
    const setup = serviceFor({
      ...value,
      status: 'classified',
      candidate: { id: 22, status: 'qualified', is_high_intent: true },
      post: {
        ...value.post,
        published_at: new Date(Date.now() - 49 * 3600000),
        account: { source: 'public', states: ['Lagos'] },
      },
    })
    expect(await setup.service.classify(11)).toBeNull()
    expect(setup.generate).not.toHaveBeenCalled()
    expect(setup.allocation.allocate).not.toHaveBeenCalled()
  })

  it.each([
    '🙏🙏',
    'Amen',
    'Amen 🙏',
    'Wow nice one',
    'Follow me for forex investment',
    'DM me for cheap properties',
    'I am a realtor, price?',
  ])('rejects noise before AI: %s', async text => {
    const setup = serviceFor(comment(text))
    expect((await setup.service.classify(11))?.is_high_intent).toBe(false)
    expect(setup.generate).not.toHaveBeenCalled()
  })

  it.each([
    'price?',
    'DM',
    'How much? 😍',
    'Is it available?',
    'Can I book an inspection?',
  ])(
    'keeps buyer enquiries and inherits the source location: %s',
    async text => {
      const value = comment(text)
      value.post.specific_location = ''
      value.post.caption = 'A four-bedroom duplex for sale'
      value.post.account.states = ['Enugu']
      const setup = serviceFor(
        value,
        jest
          .fn()
          .mockResolvedValue({
            provider: 'test',
            text: JSON.stringify({
              is_high_intent: true,
              intent_score: 8,
              reason: 'Buyer enquiry',
              dm_script: '',
              whatsapp_script: '',
            }),
          }),
      )
      const result = await setup.service.classify(11)
      expect(setup.generate).toHaveBeenCalled()
      expect(result?.location_state).toBe('Enugu')
      expect(result?.is_high_intent).toBe(true)
    },
  )

  it('does not choose an arbitrary city for a multi-city source', async () => {
    const value = comment('DM')
    value.post.specific_location = ''
    value.post.caption = 'Property for sale'
    value.post.account.states = ['Abuja', 'Lagos']
    const result = await serviceFor(value).service.classify(11)
    expect(result?.location_state).toBeNull()
  })

  it('keeps enquiries pending for retry instead of inventing buyers when AI is unavailable', async () => {
    const generate = jest.fn().mockRejectedValue(new Error('quota'))
    const setup = serviceFor(
      comment('How much? Can I inspect on Saturday?'),
      generate,
    )
    await expect(setup.service.classify(11)).rejects.toThrow('saved for retry')
    expect(generate).toHaveBeenCalled()
    expect(setup.tx.buyer_finder_candidates.upsert).not.toHaveBeenCalled()
    expect(setup.tx.buyer_finder_comments.update).not.toHaveBeenCalled()
    expect(setup.allocation.allocate).not.toHaveBeenCalled()
  })

  it('respects model rejection instead of forcing keyword matches to score eight', async () => {
    const generate = jest.fn().mockResolvedValue({
      provider: 'cloudflare',
      text: JSON.stringify({
        is_high_intent: false,
        intent_score: 1,
        reason: 'Low intent',
        dm_script: '',
        whatsapp_script: '',
      }),
    })
    const setup = serviceFor(
      comment('I am interested in this property, how much is it?'),
      generate,
    )

    const result = await setup.service.classify(11)

    expect(result?.is_high_intent).toBe(false)
    expect(result?.intent_score).toBe(1)
    expect(result?.classifier).toBe('cloudflare')
    expect(setup.allocation.allocate).not.toHaveBeenCalled()
  })

  it('rejects the reported seller advert before AI, even if it was previously classified', async () => {
    const text =
      '*NOW SELLING!!!* Luxury 3 bedroom property FOR SALE LAGOS Price: #60M Title: Governors Consent. For more enquiries and inspection call 08000000000 #realestateagent'
    const value = comment(text)
    const setup = serviceFor({
      ...value,
      status: 'classified',
      candidate: { id: 22, is_high_intent: true, status: 'qualified' },
      post: { ...value.post, caption: text },
    })
    const result = await setup.service.classify(11)
    expect(result?.is_high_intent).toBe(false)
    expect(result?.status).toBe('rejected')
    expect(setup.generate).not.toHaveBeenCalled()
    expect(setup.allocation.allocate).not.toHaveBeenCalled()
  })

  it('does not treat a string false as an approved buyer', async () => {
    const setup = serviceFor(
      comment('price?'),
      jest
        .fn()
        .mockResolvedValue({
          text: '{"is_high_intent":"false","intent_score":8}',
        }),
    )
    await expect(setup.service.classify(11)).rejects.toThrow('saved for retry')
    expect(setup.allocation.allocate).not.toHaveBeenCalled()
  })
})
