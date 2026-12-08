import { createHash } from 'node:crypto'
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

describe('AuthService refresh-token rotation', () => {
  const refreshToken = 'old-refresh-token'
  const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex')
  const activeUser = (storedHash: string | null) => ({
    id: 8,
    phone: '2348012345678',
    company_id: 7,
    role: 'owner',
    status: 'active',
    token_version: 3,
    refresh_token_hash: storedHash,
    company: {
      account_status: 'active',
      subscription_status: 'active',
      subscription_expires_at: null,
    },
  })

  it('starts a new token family on login so an old device cannot revoke the new one', async () => {
    const current = {
      id: 8, phone: '2348012345678', company_id: 7, role: 'owner', token_version: 4,
    }
    const tx = {
      users: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(current),
        update: jest.fn().mockResolvedValue({ id: 8 }),
      },
    }
    const prisma = {
      $transaction: jest.fn(async callback => callback(tx)),
    }
    const jwt = {
      sign: jest.fn()
        .mockReturnValueOnce('new-access-token')
        .mockReturnValueOnce('new-refresh-token'),
    }
    const service = new AuthService(prisma as any, jwt as any, {
      jwtSecret: 'access-secret',
      jwtRefreshSecret: 'refresh-secret',
    } as any, {} as any, {} as any)

    await (service as any).issueTokens({
      id: 8, phone: '2348012345678', company_id: 7, role: 'owner', token_version: 3,
    })

    expect(tx.users.updateMany).toHaveBeenCalledWith({
      where: { id: 8, status: 'active', token_version: 3 },
      data: { token_version: { increment: 1 }, refresh_token_hash: null },
    })
    expect(tx.users.update).toHaveBeenCalledWith({
      where: { id: 8 },
      data: { refresh_token_hash: tokenHash('new-refresh-token') },
      select: { id: true },
    })
  })

  it('rotates a stored refresh token and persists only the next token hash', async () => {
    const user = activeUser(tokenHash(refreshToken))
    const prisma = {
      users: {
        findUnique: jest.fn().mockResolvedValue(user),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    }
    const jwt = {
      verify: jest.fn().mockReturnValue({ sub: 8, tv: 3 }),
      sign: jest.fn()
        .mockReturnValueOnce('new-access-token')
        .mockReturnValueOnce('new-refresh-token'),
    }
    const service = new AuthService(prisma as any, jwt as any, {
      jwtSecret: 'access-secret',
      jwtRefreshSecret: 'refresh-secret',
    } as any, {} as any, {} as any)

    await expect(service.refresh(refreshToken)).resolves.toEqual({
      access_token: 'new-access-token',
      refresh_token: 'new-refresh-token',
    })
    expect(prisma.users.updateMany).toHaveBeenCalledWith({
      where: {
        id: 8,
        status: 'active',
        token_version: 3,
        refresh_token_hash: tokenHash(refreshToken),
      },
      data: { refresh_token_hash: tokenHash('new-refresh-token') },
    })
  })

  it('revokes the token family when an already-rotated refresh token is replayed', async () => {
    const prisma = {
      users: {
        findUnique: jest.fn().mockResolvedValue(activeUser(tokenHash('current-refresh-token'))),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    }
    const jwt = {
      verify: jest.fn().mockReturnValue({ sub: 8, tv: 3 }),
      sign: jest.fn()
        .mockReturnValueOnce('unused-access-token')
        .mockReturnValueOnce('unused-refresh-token'),
    }
    const service = new AuthService(prisma as any, jwt as any, {
      jwtSecret: 'access-secret',
      jwtRefreshSecret: 'refresh-secret',
    } as any, {} as any, {} as any)

    await expect(service.refresh(refreshToken)).rejects.toThrow('Invalid refresh token')
    expect(prisma.users.updateMany).toHaveBeenCalledWith({
      where: {
        id: 8,
        token_version: 3,
        refresh_token_hash: tokenHash('current-refresh-token'),
      },
      data: {
        token_version: { increment: 1 },
        refresh_token_hash: null,
        revoked_at: expect.any(Date),
      },
    })
  })

  it('upgrades a legacy refresh token without a stored hash exactly once', async () => {
    const prisma = {
      users: {
        findUnique: jest.fn().mockResolvedValue(activeUser(null)),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    }
    const jwt = {
      verify: jest.fn().mockReturnValue({ sub: 8, tv: 3 }),
      sign: jest.fn()
        .mockReturnValueOnce('new-access-token')
        .mockReturnValueOnce('new-refresh-token'),
    }
    const service = new AuthService(prisma as any, jwt as any, {
      jwtSecret: 'access-secret',
      jwtRefreshSecret: 'refresh-secret',
    } as any, {} as any, {} as any)

    await service.refresh(refreshToken)
    expect(prisma.users.updateMany).toHaveBeenCalledWith({
      where: { id: 8, status: 'active', token_version: 3, refresh_token_hash: null },
      data: { refresh_token_hash: tokenHash('new-refresh-token') },
    })
  })
})


describe('AuthService invitation consumption', () => {
  it('rejects a stored invitation digest as a credential', async () => {
    const prisma = { users: { findFirst: jest.fn() } }
    const service = new AuthService(prisma as any, {} as any, {} as any, {} as any, {} as any)
    await expect(service.acceptInvite({ token: 'sha256:' + 'a'.repeat(64), password: 'test-password' }))
      .rejects.toThrow('Invalid or already used invitation')
    expect(prisma.users.findFirst).not.toHaveBeenCalled()
  })

  it('requires the invitation to remain valid when activation is written', async () => {
    const users = { updateMany: jest.fn().mockResolvedValue({ count: 0 }) }
    const prisma = {
      users: { findFirst: jest.fn().mockResolvedValue({
        id: 8, status: 'invited', token_version: 3, invite_token: 'test-invite',
        invite_expires_at: new Date(Date.now() + 60000),
      }) },
      $transaction: jest.fn(async callback => callback({ users })),
    }
    const jwt = { sign: jest.fn() }
    const service = new AuthService(prisma as any, jwt as any, {} as any, {} as any, {} as any)
    await expect(service.acceptInvite({ token: 'test-invite', password: 'test-password' }))
      .rejects.toThrow('Invalid or already used invitation')
    expect(users.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: 8, status: 'invited', invite_token: 'test-invite', token_version: 3,
        invite_expires_at: { gt: expect.any(Date) },
      },
    }))
    expect(jwt.sign).not.toHaveBeenCalled()
  })
})
