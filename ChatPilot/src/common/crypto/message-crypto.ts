import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto'

const PREFIX_V1 = 'enc:v1:'
const PREFIX_V2 = 'enc:v2:'
const ALGO = 'aes-256-gcm'
const IV_LEN = 12

function getKey(version: 1 | 2): Buffer {
  const secret =
    version === 2 ? process.env.DATA_ENCRYPTION_KEY : process.env.JWT_SECRET
  const variable = version === 2 ? 'DATA_ENCRYPTION_KEY' : 'JWT_SECRET'
  if (!secret) {
    throw new Error(`${variable} is not defined — required to decrypt stored data`)
  }
  return createHash('sha256').update(secret).digest()
}

export function encryptMessage(plain: string | null | undefined): string {
  if (plain == null || plain === '') return plain as string

  // Preserve already-encrypted values. Legacy v1 records remain readable.
  if (
    typeof plain === 'string' &&
    (plain.startsWith(PREFIX_V1) || plain.startsWith(PREFIX_V2))
  ) {
    return plain
  }

  // New writes use the dedicated data key when configured. Until rollout is
  // complete, the legacy JWT key remains a compatibility fallback.
  const useDedicatedKey = Boolean(process.env.DATA_ENCRYPTION_KEY)
  const version = useDedicatedKey ? 2 : 1
  const iv = randomBytes(IV_LEN)
  const cipher = createCipheriv(ALGO, getKey(version), iv)
  const ciphertext = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
  ])
  const authTag = cipher.getAuthTag()
  const prefix = useDedicatedKey ? PREFIX_V2 : PREFIX_V1
  return `${prefix}${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`
}

export function decryptMessage(stored: string | null | undefined): string {
  if (stored == null || stored === '') return stored as string
  if (typeof stored !== 'string') return stored as string

  const version: 1 | 2 | null = stored.startsWith(PREFIX_V2)
    ? 2
    : stored.startsWith(PREFIX_V1)
      ? 1
      : null
  if (!version) return stored

  const prefix = version === 2 ? PREFIX_V2 : PREFIX_V1
  const body = stored.slice(prefix.length)
  const [ivB64, tagB64, ctB64] = body.split(':')
  if (!ivB64 || !tagB64 || !ctB64) return stored

  try {
    const iv = Buffer.from(ivB64, 'base64')
    const authTag = Buffer.from(tagB64, 'base64')
    const ciphertext = Buffer.from(ctB64, 'base64')
    const decipher = createDecipheriv(ALGO, getKey(version), iv)
    decipher.setAuthTag(authTag)
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return plain.toString('utf8')
  } catch {
    // Preserve existing behavior for malformed or undecryptable legacy data.
    return stored
  }
}

export function decryptMessagesInPlace<T extends { message?: string | null }>(
  rows: T[],
): T[] {
  for (const row of rows) {
    if (row.message != null) row.message = decryptMessage(row.message)
  }
  return rows
}
