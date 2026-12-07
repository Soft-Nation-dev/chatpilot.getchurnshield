import { TeamService } from './team.service'

describe('TeamService phone visibility defaults', () => {
  it('grants new agents permission to see customer phone numbers by default', async () => {
    const prisma = {
      users: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ id: 2, ...data }),
        ),
      },
      audit_logs: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    }
    const companyService = {
      findById: jest.fn().mockResolvedValue({ id: 7, name: 'Example Agency' }),
    }
    const whatsapp = { sendMessage: jest.fn().mockResolvedValue(undefined) }
    const service = new TeamService(
      prisma as any,
      companyService as any,
      whatsapp as any,
    )

    await service.invite(7, 1, {
      phone: '2348012345678',
      role: 'agent',
    })

    expect(prisma.users.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: 'agent',
          can_view_contact_phone: true,
        }),
      }),
    )
  })

  it('grants phone visibility when a manager is promoted to agent unless explicitly overridden', async () => {
    const prisma = {
      users: {
        findFirst: jest.fn().mockResolvedValue({
          id: 2,
          role: 'manager',
          status: 'active',
          can_view_contact_phone: false,
        }),
        update: jest.fn().mockResolvedValue({ id: 2, role: 'agent' }),
      },
      audit_logs: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    }
    const service = new TeamService(
      prisma as any,
      {} as any,
      {} as any,
    )

    await service.updateRole(7, 1, 2, { role: 'agent' })

    expect(prisma.users.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: 'agent',
          can_view_contact_phone: true,
        }),
      }),
    )
  })
})
