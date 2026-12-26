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
  const originalCutoff = process.env.BUYER_FINDER_APIFY_NOT_BEFORE_MS

  beforeEach(() => { delete process.env.BUYER_FINDER_APIFY_NOT_BEFORE_MS })

  afterEach(() => {
    process.env.BUYER_FINDER_ENABLED = originalBuyerFinder
    process.env.SCRAPING_ENABLED = originalScraping
    process.env.APIFY_TOKEN = originalApify
    process.env.BUYER_FINDER_PUBLIC_ENABLED = originalPublic
    process.env.BUYER_FINDER_APIFY_SCHEDULED = originalScheduled
    if (originalCutoff === undefined) delete process.env.BUYER_FINDER_APIFY_NOT_BEFORE_MS
    else process.env.BUYER_FINDER_APIFY_NOT_BEFORE_MS = originalCutoff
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

  it('blocks old public jobs after an operator clears the scraping backlog', () => {
    process.env.BUYER_FINDER_ENABLED = 'true'
    process.env.BUYER_FINDER_PUBLIC_ENABLED = 'true'
    process.env.APIFY_TOKEN = 'test-token'
    process.env.BUYER_FINDER_APIFY_NOT_BEFORE_MS = String(124 * 300_000)
    expect(buyerFinderPublicRunEnabled('buyer-finder-manual-123')).toBe(false)
    expect(buyerFinderPublicRunEnabled('buyer-finder-manual-124')).toBe(true)
    expect(buyerFinderPublicRunEnabled('buyer-finder-manual-invalid')).toBe(false)
  })
})
