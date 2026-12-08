import { CompanyService } from './company.service'
import { hashOtp } from 'src/common/otp'

describe('CompanyService company-deletion OTP isolation', () => {
  it('creates a purpose-scoped hashed challenge and sends to the owner', async () => {
    const company = { id: 12, phone: 2348012345678n, session_id: null, assistant_id: null }
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      auth_challenges: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ id: 77 }),
      },
    }
    const prisma: any = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
      companies: { findFirst: jest.fn().mockResolvedValue(company) },
      users: { findFirst: jest.fn().mockResolvedValue({ id: 3, phone: '2348012345678' }) },
    }
    const whatsapp = { sendMessage: jest.fn().mockResolvedValue({ success: true }) }
    const configs: any = {
      otpHashSecret: 'unit-test-otp-hash-secret-with-more-than-32-characters',
      otpDeliveryCompanyId: 1,
    }
    const service = new CompanyService(
      prisma,
      whatsapp as any,
      {} as any,
      {} as any,
      {} as any,
      configs,
    )

    await expect(service.sendDeleteOtp(12)).resolves.toEqual({
      success: true,
      message: 'OTP sent to the company owner WhatsApp number',
    })
    const data = tx.auth_challenges.create.mock.calls[0][0].data
    expect(tx.$queryRaw).toHaveBeenCalled()
    expect(data.purpose).toBe('company_delete')
    expect(data.code_hash).toMatch(/^[a-f0-9]{64}$/)
    expect(data).not.toHaveProperty('otp_code')
    expect(whatsapp.sendMessage).toHaveBeenCalledTimes(1)
  })
  it('consumes only a valid company-deletion challenge before deleting', async () => {
    const secret = 'unit-test-otp-hash-secret-with-more-than-32-characters'
    const company = { id: 12, phone: 2348012345678n, session_id: null, assistant_id: null }
    const challenge = {
      id: 77,
      purpose: 'company_delete',
      code_hash: hashOtp('123456', secret),
      attempts: 0,
      max_attempts: 5,
      expires_at: new Date(Date.now() + 60_000),
      consumed_at: null,
    }
    const tx: any = {
      contacts: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      messages: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      companies: {
        delete: jest.fn().mockResolvedValue(company),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      assistant_instructions: { delete: jest.fn().mockResolvedValue({ id: 1 }) },
    }
    const prisma: any = {
      companies: { findFirst: jest.fn().mockResolvedValue(company) },
      users: { findFirst: jest.fn().mockResolvedValue({ id: 3 }) },
      auth_challenges: {
        findFirst: jest.fn().mockResolvedValue(challenge),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    }
    const configs: any = { otpHashSecret: secret, otpDeliveryCompanyId: 1 }
    const service = new CompanyService(
      prisma,
      { removeSession: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      configs,
    )

    await expect(service.deleteCompany(12, '123456')).resolves.toEqual({
      success: true,
      message: 'Company and all related data deleted successfully',
    })
    expect(prisma.auth_challenges.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ purpose: 'company_delete', user_id: 3 }),
    }))
    expect(prisma.auth_challenges.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 77, purpose: 'company_delete' }),
      data: { consumed_at: expect.any(Date) },
    }))
    expect(tx.companies.delete).toHaveBeenCalledWith({ where: { id: 12 } })
  })

})
