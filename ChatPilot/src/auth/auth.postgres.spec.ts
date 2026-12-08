import { createHash, randomUUID } from 'node:crypto'
import { JwtService } from '@nestjs/jwt'
import { UnauthorizedException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { digestInvitation } from '../common/invitation'
import { TeamService } from '../team/team.service'
import { AuthService } from './auth.service'

const databaseSuite = process.env.AUTH_POSTGRES_CI === '1' ? describe : describe.skip

databaseSuite('invitation acceptance on PostgreSQL', () => {
  let db: PrismaService
  let auth: AuthService

  beforeAll(() => {
    db = new PrismaService()
    auth = new AuthService(db, new JwtService(), {
      jwtSecret: 'fixture-access-key', jwtRefreshSecret: 'fixture-refresh-key',
    } as any, {} as any, {} as any)
  })

  afterAll(async () => { await db.$disconnect() })

  it('activates once and stores the winning refresh digest', async () => {
    const token = randomUUID()
    const [workspace] = await db.$queryRaw<{ id: number }[]>`
      INSERT INTO companies(name) VALUES ('Invitation fixture') RETURNING id
    `
    await db.$executeRaw`
      INSERT INTO users(phone, company_id, password, status, role, invite_token, invite_expires_at)
      VALUES ('fixture-invite', ${workspace.id}, '', 'invited', 'agent', ${digestInvitation(token)}, now() + interval '1 minute')
    `
    const accept = () => auth.acceptInvite({ token, password: 'fixture-password' })
    const results = await Promise.allSettled([accept(), accept()])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const winner = results.find(r => r.status === 'fulfilled')
    const loser = results.find(r => r.status === 'rejected')
    if (winner?.status !== 'fulfilled' || loser?.status !== 'rejected') throw new Error('Unexpected invitation result')
    expect(loser.reason).toBeInstanceOf(UnauthorizedException)
    const user = await db.users.findUniqueOrThrow({
      where: { phone: 'fixture-invite' },
      select: { invite_token: true, status: true, token_version: true, refresh_token_hash: true },
    })
    expect(user).toEqual({
      invite_token: null, status: 'active', token_version: 1,
      refresh_token_hash: createHash('sha256').update(winner.value.refresh_token).digest('hex'),
    })
  })

  it('retains one active owner when two owners revoke each other concurrently', async () => {
    const [workspace] = await db.$queryRaw<{ id: number }[]>`
      INSERT INTO companies(name) VALUES ('Owner concurrency fixture') RETURNING id
    `
    const [first, second] = await db.$queryRaw<{ id: number }[]>`
      INSERT INTO users(phone, company_id, password, status, role)
      VALUES ('fixture-owner-a', ${workspace.id}, '', 'active', 'owner'),
             ('fixture-owner-b', ${workspace.id}, '', 'active', 'owner') RETURNING id
    `
    const team = new TeamService(db, {} as any, {} as any)
    const results = await Promise.allSettled([
      team.revoke(workspace.id, first.id, second.id),
      team.revoke(workspace.id, second.id, first.id),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(await db.users.count({
      where: { company_id: workspace.id, role: 'owner', status: 'active' },
    })).toBe(1)
  })
})
