import {
  buyerFinderGloballyEnabled,
  buyerFinderPublicDiscoveryEnabled,
  buyerFinderPublicRunEnabled,
} from './buyer-finder.constants'

describe('buyerFinderGloballyEnabled', () => {
  const originalBuyerFinder = process.env.BUYER_FINDER_ENABLED
  const originalScraping = process.env.SCRAPING_ENABLED
  const originalApify = process.env.APIFY_TOKEN
  const originalPublic = process.env.BUYER_FINDER_PUBLIC_ENABLED
  const originalScheduled = process.env.BUYER_FINDER_APIFY_SCHEDULED

  afterEach(() => {
    process.env.BUYER_FINDER_ENABLED = originalBuyerFinder
    process.env.SCRAPING_ENABLED = originalScraping
    process.env.APIFY_TOKEN = originalApify
    process.env.BUYER_FINDER_PUBLIC_ENABLED = originalPublic
    process.env.BUYER_FINDER_APIFY_SCHEDULED = originalScheduled
  })

  it('allows connected social scanning without enabling paid scraping', () => {
    process.env.BUYER_FINDER_ENABLED = 'true'
    process.env.SCRAPING_ENABLED = 'false'
    expect(buyerFinderGloballyEnabled()).toBe(true)
  })

  it('requires every public discovery safety control', () => {
    process.env.BUYER_FINDER_ENABLED = 'true'
    process.env.SCRAPING_ENABLED = 'true'
    process.env.BUYER_FINDER_PUBLIC_ENABLED = 'true'
    process.env.APIFY_TOKEN = ''
    expect(buyerFinderPublicDiscoveryEnabled()).toBe(false)

    process.env.APIFY_TOKEN = 'test-token'
    expect(buyerFinderPublicDiscoveryEnabled()).toBe(true)
  })

  it('enables manual public discovery without enabling legacy scraping or schedules', () => {
    process.env.BUYER_FINDER_ENABLED = 'true'
    process.env.BUYER_FINDER_PUBLIC_ENABLED = 'true'
    process.env.APIFY_TOKEN = 'test-token'
    process.env.SCRAPING_ENABLED = 'false'
    process.env.BUYER_FINDER_APIFY_SCHEDULED = 'false'
    expect(buyerFinderPublicRunEnabled('buyer-finder-manual-123')).toBe(true)
    expect(buyerFinderPublicRunEnabled('repeat:scheduled:123')).toBe(false)
    process.env.BUYER_FINDER_APIFY_SCHEDULED = 'true'
    expect(buyerFinderPublicRunEnabled('repeat:scheduled:123')).toBe(true)
  })

  it('does not enable public discovery using the legacy scraping switch', () => {
    process.env.BUYER_FINDER_ENABLED = 'true'
    process.env.SCRAPING_ENABLED = 'true'
    process.env.BUYER_FINDER_PUBLIC_ENABLED = 'false'
    process.env.APIFY_TOKEN = 'test-token'
    expect(buyerFinderPublicDiscoveryEnabled()).toBe(false)
  })
})
