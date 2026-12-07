import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'

/** Generate a zero-padded six-digit OTP using a cryptographically secure RNG. */
export function createOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0')
}

/** Store a keyed digest so a database-only disclosure does not reveal OTPs. */
export function hashOtp(code: string, secret: string): string {
  if (!secret || secret.length < 32) {
    throw new Error('OTP_HASH_SECRET must contain at least 32 characters')
  }
  return createHmac('sha256', secret).update(code, 'utf8').digest('hex')
}

/** Compare fixed-length digests in constant time. */
export function verifyOtpHash(code: string, digest: string, secret: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(digest || '')) return false
  const supplied = Buffer.from(hashOtp(code, secret), 'hex')
  const expected = Buffer.from(digest, 'hex')
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}
