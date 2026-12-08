import { AuthService } from './auth.service'
import { hashOtp } from 'src/common/otp'

describe('AuthService password recovery OTP', () => {
  const secret = 'unit-test-otp-hash-secret-with-more-than-32-characters'
  const genericResponse = {
    success: true,
    message:
      'If an account exists for this phone number, a verification code will be sent.',
  }

  function build(user: any = { id: 4, phone: '2348012345678' }, challenge: any = null) {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      auth_challenges: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 22 }),
      },
      users: { update: jest.fn().mockResolvedValue({ id: 4 }) },
    }
    const prisma: any = {
      users: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn().mockResolvedValue({ id: 4 }),
      },
      auth_challenges: {
        findFirst: jest.fn().mockResolvedValue(challenge),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 22 }),
      },
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    }
    const companyService = { findById: jest.fn().mockResolvedValue({ id: 1 }) }
    const whatsBaileyService = { sendMessage: jest.fn().mockResolvedValue({ success: true }) }
    const configs: any = { otpHashSecret: secret, otpDeliveryCompanyId: 1 }
    const service = new AuthService(
      prisma,
      {} as any,
      configs,
      companyService as any,
      whatsBaileyService as any,
    )
    return { service, prisma, companyService, whatsBaileyService, tx }
  }

  it('returns the same response and does not send for an unknown phone', async () => {
    const { service, prisma, whatsBaileyService } = build(null)
    await expect(service.forgotPassword({ phone: '2348000000000' } as any)).resolves.toEqual(genericResponse)
    expect(prisma.auth_challenges.create).not.toHaveBeenCalled()
    expect(whatsBaileyService.sendMessage).not.toHaveBeenCalled()
  })

  it('stores only a keyed OTP digest and sends through the configured delivery company', async () => {
    const { service, prisma, tx, companyService, whatsBaileyService } = build()
    await expect(service.forgotPassword({ phone: '2348012345678' } as any)).resolves.toEqual(genericResponse)
    const data = tx.auth_challenges.create.mock.calls[0][0].data
    expect(tx.$queryRaw).toHaveBeenCalled()
    expect(data.purpose).toBe('password_reset')
    expect(data.code_hash).toMatch(/^[a-f0-9]{64}$/)
    expect(data).not.toHaveProperty('otp_code')
    expect(companyService.findById).toHaveBeenCalledWith(1)
    expect(whatsBaileyService.sendMessage).toHaveBeenCalledTimes(1)
  })

  it('increments the attempt count for an invalid OTP', async () => {
    const challenge = {
      id: 9,
      code_hash: hashOtp('123456', secret),
      attempts: 0,
      max_attempts: 5,
    }
    const { service, prisma } = build(undefined, challenge)
    await expect(service.verifyOtp({ phone: '2348012345678', otp: '000000' } as any)).rejects.toThrow('Invalid or expired OTP')
    expect(prisma.auth_challenges.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 9, attempts: { lt: 5 } }),
      data: { attempts: { increment: 1 } },
    }))
  })

  it('consumes a verified challenge atomically and increments the token version', async () => {
    const challenge = {
      id: 9,
      code_hash: hashOtp('123456', secret),
      attempts: 0,
      max_attempts: 5,
      verified_at: new Date(),
    }
    const { service, prisma, tx } = build(undefined, challenge)
    await expect(service.resetPassword({
      phone: '2348012345678',
      otp: '123456',
      new_password: 'Str0ng!Pass',
    } as any)).resolves.toEqual({ success: true, message: 'Password reset successfully' })
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(tx.auth_challenges.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 9, purpose: 'password_reset', consumed_at: null }),
      data: { consumed_at: expect.any(Date) },
    }))
    expect(tx.users.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 4 },
      data: expect.objectContaining({ token_version: { increment: 1 } }),
    }))
  })
})
