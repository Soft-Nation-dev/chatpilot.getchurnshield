import {
  assertSessionEncryptionConfigured,
  decryptSessionState,
  encryptSessionState,
  parseSessionState,
} from './session-crypto'

describe('WhatsApp session state encryption', () => {
  const previous = process.env.WHATSAPP_SESSION_ENCRYPTION_KEY
  afterEach(() => {
    if (previous === undefined) delete process.env.WHATSAPP_SESSION_ENCRYPTION_KEY
    else process.env.WHATSAPP_SESSION_ENCRYPTION_KEY = previous
  })

  it('requires a dedicated sufficiently long key', () => {
    delete process.env.WHATSAPP_SESSION_ENCRYPTION_KEY
    expect(() => assertSessionEncryptionConfigured()).toThrow('WHATSAPP_SESSION_ENCRYPTION_KEY')
    process.env.WHATSAPP_SESSION_ENCRYPTION_KEY = 'short'
    expect(() => encryptSessionState('{}')).toThrow('WHATSAPP_SESSION_ENCRYPTION_KEY')
  })

  it('round-trips encrypted state and preserves legacy JSON objects', () => {
    process.env.WHATSAPP_SESSION_ENCRYPTION_KEY = 'whatsapp-session-key-with-at-least-32-characters'
    const serialized = JSON.stringify({ registered: true, counter: 3 })
    const encrypted = encryptSessionState(serialized)
    expect(encrypted).toContain('wbs:v1:')
    expect(decryptSessionState(encrypted)).toBe(serialized)
    expect(parseSessionState(encrypted, (_key, value) => value)).toEqual({
      registered: true,
      counter: 3,
    })
    expect(parseSessionState({ registered: false }, (_key, value) => value)).toEqual({
      registered: false,
    })
  })

  it('rejects ciphertext that cannot be authenticated', () => {
    process.env.WHATSAPP_SESSION_ENCRYPTION_KEY = 'whatsapp-session-key-with-at-least-32-characters'
    const encrypted = encryptSessionState('{}')
    const corrupted = encrypted.slice(0, -2) + 'xx'
    expect(() => decryptSessionState(corrupted)).toThrow()
  })
})
