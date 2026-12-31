import { parseState } from '../leads/scrapers/location'
import {
  citySearchName,
  citySearchTerm,
  publicCollectionTimestamp,
  PUBLIC_POST_MAX_AGE_MS,
} from './buyer-finder-policy'

const NEIGHBOURHOODS: Record<string, string[]> = {
  Lagos: ['Lekki', 'Ajah', 'Ikeja', 'Ikorodu', 'Yaba', 'Ibeju Lekki'],
  Abuja: ['Lugbe', 'Gwarinpa', 'Kubwa', 'Wuse', 'Jabi', 'Lokogoma'],
  Rivers: [
    'Port Harcourt',
    'Woji',
    'Rumuodara',
    'GRA Port Harcourt',
    'Rukpokwu',
  ],
  Enugu: [
    'New Haven',
    'Independence Layout',
    'GRA Enugu',
    'Emene',
    'Trans Ekulu',
  ],
}

export function citySearchTerms(state: string, jobKey: string) {
  const day = Math.floor(publicCollectionTimestamp(jobKey) / 86400000)
  const areas = NEIGHBOURHOODS[state] || [citySearchName(state)]
  const categories = [
    'apartments for rent',
    'houses for sale',
    'land for sale',
    'duplex inspection',
    'property payment plan',
  ]
  const area = [
    ...new Set([areas[day % areas.length], citySearchName(state)]),
  ].join(' ')
  const terms = [
    ...new Set([
      citySearchTerm(state, jobKey),
      `${area} ${categories[day % categories.length]}`,
      `${citySearchName(state)} ${categories[(day + 2) % categories.length]}`,
    ]),
  ]
  const start = day % terms.length
  return [...terms.slice(start), ...terms.slice(0, start)]
}

export type SourceYield = { comments: number; buyers: number }

// Smoothed yield: a single lucky result must not monopolise future collection.
export function sourceYieldScore(value?: SourceYield) {
  return value ? (value.buyers + 1) / (value.comments + 20) : 0.05
}

export function publicPostScore(post: any, states: string[], now: Date) {
  const published =
    post.published_at instanceof Date ? post.published_at.getTime() : NaN
  const age = now.getTime() - published
  const text = String(post.caption || '')
  if (
    !Number.isFinite(age) ||
    age < 0 ||
    age > PUBLIC_POST_MAX_AGE_MS ||
    !/\b(property|properties|house|houses|home|homes|land|plot|apartment|flat|duplex|bedroom|estate|rent|sale)\b/i.test(
      text,
    ) ||
    /\b(forex|crypto|giveaway|betting|investment scheme)\b/i.test(text)
  )
    return -1
  const location = parseState(text)
  if (location && states.length && !states.includes(location)) return -1
  // Cap engagement influence: viral spam is not automatically a good source.
  return (
    Math.log2(1 + Math.min(100, Math.max(0, post.comment_count || 0))) * 3 +
    (1 - age / PUBLIC_POST_MAX_AGE_MS) * 4 +
    (location ? 2 : 0)
  )
}

export function selectPublicPosts<T extends { post: any }>(
  targets: T[],
  states: string[],
  now: Date,
  limit: number,
): T[] {
  const ranked = targets
    .map(target => ({
      target,
      score: publicPostScore(target.post, states, now),
    }))
    .filter(row => row.score >= 0)
    .sort((a, b) => b.score - a.score || a.target.post.id - b.target.post.id)
  const seenOwners = new Set<string>()
  const seenCaptions = new Set<string>()
  const unique: T[] = []
  const repeats: T[] = []
  for (const { target } of ranked) {
    const raw = target.post.raw_payload || {}
    const owner = String(raw.user?.id || raw.author?.id || raw.owner?.id || '')
    const caption = String(target.post.caption || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '')
    if (caption.length >= 40 && seenCaptions.has(caption)) continue
    if (caption.length >= 40) seenCaptions.add(caption)
    if (owner && seenOwners.has(owner)) repeats.push(target)
    else {
      unique.push(target)
      if (owner) seenOwners.add(owner)
    }
  }
  return [...unique, ...repeats].slice(0, Math.max(0, limit))
}

export function settledChargeCents(run: any, now = Date.now()): number | null {
  // Apify documents preliminary costs on the first completion response. Only
  // reconcile a fresh GET at least 15 seconds after terminal completion.
  if (!['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(run?.status))
    return null
  const finished = new Date(run.finishedAt || '').getTime()
  if (!Number.isFinite(finished) || now - finished < 15000) return null
  const usd = run.usageTotalUsd
  if (
    typeof usd !== 'number' ||
    !Number.isFinite(usd) ||
    usd < 0 ||
    usd > 100000
  )
    return null
  return Math.ceil(usd * 100)
}

export function budgetUsed(row: {
  charged_usd_cents?: number | null
  reserved_usd_cents: number
}) {
  return row.charged_usd_cents ?? row.reserved_usd_cents
}
