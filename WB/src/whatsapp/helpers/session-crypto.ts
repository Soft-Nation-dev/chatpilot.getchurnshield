import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto'

const PREFIX = 'wbs:v1:'
const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12

function getKey(): Buffer {
  const secret = process.env.WHATSAPP_SESSION_ENCRYPTION_KEY
  if (!secret || secret.length < 32) {
    throw new Error(
      'WHATSAPP_SESSION_ENCRYPTION_KEY must contain at least 32 characters',
    )
  }
  return createHash('sha256').update(secret).digest()
}

export function assertSessionEncryptionConfigured(): void {
  getKey()
}

export function encryptSessionState(serializedState: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, getKey(), iv)
  const ciphertext = Buffer.concat([
    cipher.update(serializedState, 'utf8'),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`
}

/** Decrypts new encrypted rows and passes legacy Prisma JSON values through. */
export function decryptSessionState(value: unknown): unknown {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value

  const [ivB64, tagB64, ciphertextB64] = value.slice(PREFIX.length).split(':')
  if (!ivB64 || !tagB64 || !ciphertextB64) {
    throw new Error('Stored WhatsApp session state is malformed')
  }

  const decipher = createDecipheriv(
    ALGORITHM,
    getKey(),
    Buffer.from(ivB64, 'base64'),
  )
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ]).toString('utf8')
}

export function parseSessionState(value: unknown, reviver: (key: string, value: any) => any): any {
  const decrypted = decryptSessionState(value)
  if (typeof decrypted === 'string') return JSON.parse(decrypted, reviver)
  return JSON.parse(JSON.stringify(decrypted), reviver)
}
