import { decryptMessage, encryptMessage } from './message-crypto'

describe('message encryption key migration', () => {
  const oldJwt = process.env.JWT_SECRET
  const oldDataKey = process.env.DATA_ENCRYPTION_KEY

  afterEach(() => {
    if (oldJwt === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = oldJwt
    if (oldDataKey === undefined) delete process.env.DATA_ENCRYPTION_KEY
    else process.env.DATA_ENCRYPTION_KEY = oldDataKey
  })

  it('continues to decrypt legacy v1 values after a dedicated key is configured', () => {
    process.env.JWT_SECRET = 'legacy-jwt-encryption-secret'
    delete process.env.DATA_ENCRYPTION_KEY
    const legacy = encryptMessage('existing customer conversation')
    expect(legacy).toContain('enc:v1:')

    process.env.DATA_ENCRYPTION_KEY = 'dedicated-data-encryption-key'
    expect(decryptMessage(legacy)).toBe('existing customer conversation')
  })

  it('writes new ciphertext with the dedicated v2 key when configured', () => {
    process.env.JWT_SECRET = 'legacy-jwt-encryption-secret'
    process.env.DATA_ENCRYPTION_KEY = 'dedicated-data-encryption-key'
    const encrypted = encryptMessage('new customer conversation')
    expect(encrypted).toContain('enc:v2:')
    expect(decryptMessage(encrypted)).toBe('new customer conversation')
  })

  it('keeps unencrypted legacy values readable', () => {
    expect(decryptMessage('legacy plaintext')).toBe('legacy plaintext')
  })
})
