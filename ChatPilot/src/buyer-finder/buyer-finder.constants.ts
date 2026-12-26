export const BUYER_FINDER_QUEUE = 'buyer-finder'

export enum BuyerFinderJobKind {
  DISCOVER = 'discover-accounts',
  SCAN = 'scan-posts-and-comments',
  QUALIFY = 'qualify-comment',
}

export const BUYER_FINDER_ALLOWED_STATES = [
  'Abia',
  'Abuja',
  'Adamawa',
  'Akwa Ibom',
  'Anambra',
  'Bauchi',
  'Bayelsa',
  'Benue',
  'Borno',
  'Cross River',
  'Delta',
  'Ebonyi',
  'Edo',
  'Ekiti',
  'Enugu',
  'Gombe',
  'Imo',
  'Jigawa',
  'Kaduna',
  'Kano',
  'Katsina',
  'Kebbi',
  'Kogi',
  'Kwara',
  'Lagos',
  'Nasarawa',
  'Niger',
  'Ogun',
  'Ondo',
  'Osun',
  'Oyo',
  'Plateau',
  'Rivers',
  'Sokoto',
  'Taraba',
  'Yobe',
  'Zamfara',
] as const

export const buyerFinderGloballyEnabled = () =>
  ['1', 'true'].includes(
    String(process.env.BUYER_FINDER_ENABLED || 'false').toLowerCase(),
  )

export const buyerFinderPublicDiscoveryEnabled = () =>
  buyerFinderGloballyEnabled() &&
  ['1', 'true'].includes(
    String(process.env.BUYER_FINDER_PUBLIC_ENABLED || 'false').toLowerCase(),
  ) &&
  Boolean(process.env.APIFY_TOKEN?.trim())

// Free-credit pilot is manual-only unless the operator explicitly enables schedules.
export const buyerFinderPublicRunEnabled = (jobKey: string) => {
  if (!buyerFinderPublicDiscoveryEnabled()) return false
  if (jobKey.startsWith('buyer-finder-manual-')) {
    // Operator clean-slate cutoff: old queued/retrying jobs may still scan
    // connected accounts, but must never spend newly configured Apify credits.
    const cutoff = Number(process.env.BUYER_FINDER_APIFY_NOT_BEFORE_MS || 0)
    const bucket = Number(jobKey.slice('buyer-finder-manual-'.length))
    return Number.isFinite(cutoff) && Number.isFinite(bucket) && bucket * 300_000 >= cutoff
  }
  return process.env.BUYER_FINDER_APIFY_SCHEDULED === 'true'
}
