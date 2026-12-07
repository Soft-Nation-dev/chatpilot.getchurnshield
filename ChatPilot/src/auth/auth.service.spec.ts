import { AuthService } from './auth.service'

describe('AuthService profile data', () => {
  it('returns an allow-listed company profile without integration credentials', async () => {
    const prisma = {
      users: {
        findUnique: jest.fn().mockResolvedValue({
          id: 1,
          phone: '2348012345678',
          company_id: 7,
          company: { id: 7, name: 'Example Agency' },
        }),
      },
    }
    const service = new AuthService(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    )

    await service.getMe(1)

    const query = prisma.users.findUnique.mock.calls[0][0]
    expect(query.select.company.select).toEqual(
      expect.objectContaining({
        id: true,
        name: true,
        business_details: true,
        subscription_status: true,
      }),
    )
    expect(query.select.company.select).not.toHaveProperty('cal_api_key')
    expect(query.select.company.select).not.toHaveProperty('session_id')
  })
})
