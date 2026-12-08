import { createOtpCode, hashOtp, verifyOtpHash } from './otp'

describe('OTP utilities', () => {
  const secret = 'unit-test-otp-hash-secret-with-more-than-32-characters'

  it('generates six decimal digits', () => {
    for (let i = 0; i < 100; i++) {
      expect(createOtpCode()).toMatch(/^\d{6}$/)
    }
  })

  it('stores a keyed digest rather than the supplied code', () => {
    const digest = hashOtp('012345', secret)
    expect(digest).toMatch(/^[a-f0-9]{64}$/)
    expect(digest).not.toContain('012345')
    expect(verifyOtpHash('012345', digest, secret)).toBe(true)
    expect(verifyOtpHash('012346', digest, secret)).toBe(false)
    expect(verifyOtpHash('012345', digest, secret + '-wrong')).toBe(false)
  })

  it('rejects weak or missing hash secrets', () => {
    expect(() => hashOtp('123456', 'weak')).toThrow('OTP_HASH_SECRET')
  })
})
