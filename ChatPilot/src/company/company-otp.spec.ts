import { CompanyService } from './company.service'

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
})
