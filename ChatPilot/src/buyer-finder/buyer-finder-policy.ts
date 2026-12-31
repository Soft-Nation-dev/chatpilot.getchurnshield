import { parseState } from '../leads/scrapers/location'

export const PUBLIC_POST_MAX_AGE_MS = 48 * 60 * 60 * 1000
const DAY = 86_400_000

export function citySearchName(state: string) {
  return state === 'Rivers' ? 'Port Harcourt' : state
}

// Public requests are keyed by source and collection window, never by company
// or button click. A retry crossing midnight retains its original window.
export function publicCollectionTimestamp(jobKey: string) {
  const match = /^buyer-finder-manual-(\d+)$/.exec(jobKey)
  return match ? Number(match[1]) * 300_000 : Date.now()
}

export function sharedPublicScope(
  kind: string,
  source: string,
  jobKey: string,
  period: 'day' | 'week' | 'once' = 'day',
) {
  const timestamp = publicCollectionTimestamp(jobKey)
  const window =
    period === 'once'
      ? 'once'
      : Math.floor(timestamp / (period === 'week' ? 7 * DAY : DAY))
  return `public-v2:${kind}:${source}:${window}`
}

export function publicGroupId(url: URL): string | null {
  const match =
    /^\/groups\/([A-Za-z0-9._-]+)(?:\/(?:posts|permalink)\/[A-Za-z0-9_-]+)?\/?$/.exec(
      url.pathname,
    )
  return match?.[1] || null
}

export function citySearchTerm(state: string, jobKey: string) {
  const variants = [
    'property for sale',
    'houses and apartments',
    'land and property inspection',
    'real estate payment plan',
  ]
  const scope = sharedPublicScope('city-search', state, jobKey)
  const day = Number(scope.split(':').at(-1))
  return `${citySearchName(state)} ${variants[day % variants.length]}`
}

const BUYER =
  /\b(price|how much|cost|location|where|available|availability|payment|installment|instalment|inspection|inspect|viewing|title|c\s*of\s*o|interested|interest|buy|buying|rent|renting|budget|looking for|need (?:a |an )?(?:house|home|flat|land|plot|apartment|duplex)|details|pictures?|photos?|videos?|dm|inbox|wetin|abeg)\b/i
const SELLER =
  /\b(i am|i'm|we are)\s+(?:an?\s+)?(?:agent|realtor|broker)\b|\b(?:dm|contact|call|whatsapp)\s+(?:me|us)\s+for\s+(?:cheap|affordable|property|properties|land|plots|sales)|\b(?:i|we)\s+(?:have|sell|offer)\s+(?:land|plots|properties|houses)\s+for\s+(?:sale|rent)/i
const SPAM =
  /\b(?:crypto|forex|betting|jackpot|giveaway|airdrop|double your|guaranteed returns|investment scheme|recover your funds|click (?:the |my )?link|follow (?:me|us)|promote (?:it|your)|send (?:it|pic|this) (?:on|to))\b/i

const SELLER_ADVERT =
  /^(?:\W|_)*(?:now selling|just listed|new listing|fresh listing|for sale|for rent|to let|distress(?:ed)? sale|direct brief)\b|\b(?:for (?:more )?(?:enquiries|inquiries|inspection|details)[\s\S]{0,45}(?:call|contact|whatsapp)|(?:call|contact|whatsapp)\s+(?:us|me)\s+(?:on|at)\s*\+?\d)/i

type StoredBuyerComment = {
  comment_text: string
  author_bio?: string | null
  author_external_id?: string | null
  post?: {
    caption?: string | null
    raw_payload?: unknown
    account?: { external_id?: string | null } | null
  }
}

// Author identity comes from the actual post, not a virtual city-search account.
export function reviewBuyerComment(comment: StoredBuyerComment) {
  const raw = (comment.post?.raw_payload || {}) as Record<string, any>
  const owners = [
    raw.user?.id,
    raw.author?.id,
    raw.owner?.id,
    raw.from?.id,
    raw.ownerId,
    raw.authorId,
    raw.ownerUsername,
    comment.post?.account?.external_id,
  ]
    .filter(value => value !== null && value !== undefined)
    .map(String)
  if (comment.author_external_id && owners.includes(comment.author_external_id))
    return {
      eligible: false,
      cleaned: comment.comment_text,
      reason: 'Comment from the property post author',
    }
  const compact = (value: string) =>
    value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const caption = compact(comment.post?.caption || '')
  if (caption.length >= 20 && compact(comment.comment_text) === caption)
    return {
      eligible: false,
      cleaned: comment.comment_text,
      reason: 'Copied property post, not a buyer enquiry',
    }
  return buyerCommentFilter(comment.comment_text, comment.author_bio || '')
}

export function buyerCommentFilter(text: string, bio = '') {
  const cleaned = text
    .replace(
      /[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
  if (
    /\b(?:not interested|not buying|do not want|don't want|no longer looking)\b/i.test(
      cleaned,
    )
  )
    return { eligible: false, cleaned, reason: 'No current buying intent' }
  if (SPAM.test(cleaned))
    return { eligible: false, cleaned, reason: 'Spam or promotion' }
  if (
    SELLER.test(cleaned) ||
    SELLER_ADVERT.test(cleaned) ||
    /#(?:realestateagent|realtor|propertyforsale)\b/i.test(cleaned) ||
    /\b(?:realtor|real estate agent|property broker)\b/i.test(bio)
  )
    return { eligible: false, cleaned, reason: 'Agent or seller promotion' }
  if (!BUYER.test(cleaned))
    return {
      eligible: false,
      cleaned,
      reason: 'No buying enquiry: praise, prayer or unrelated comment',
    }
  return { eligible: true, cleaned, reason: 'Property enquiry' }
}

export function inferredLocation(post: {
  specific_location?: string | null
  caption?: string | null
  account?: { states?: string[]; display_name?: string | null } | null
}) {
  const explicit =
    parseState(post.specific_location) || parseState(post.caption)
  if (explicit) return explicit
  const page = parseState(post.account?.display_name)
  if (page) return page
  const states = [...new Set(post.account?.states || [])]
  return states.length === 1 ? states[0] : null
}
