import { UnauthorizedException } from '@nestjs/common'
import { AdminSecretGuard } from './admin-secret.guard'

describe('AdminSecretGuard', () => {
  const originalSecret = process.env.ADMIN_SECRET
  const guard = new AdminSecretGuard()
  const context = (header?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'x-admin-secret': header } }),
      }),
    }) as any

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.ADMIN_SECRET
    else process.env.ADMIN_SECRET = originalSecret
  })

  it('accepts the configured admin secret', () => {
    process.env.ADMIN_SECRET = 'test-admin-secret'
    expect(guard.canActivate(context('test-admin-secret'))).toBe(true)
  })

  it('fails closed when no admin secret is configured', () => {
    delete process.env.ADMIN_SECRET
    expect(() => guard.canActivate(context('admin'))).toThrow(
      UnauthorizedException,
    )
  })

  it('rejects an incorrect admin secret', () => {
    process.env.ADMIN_SECRET = 'test-admin-secret'
    expect(() => guard.canActivate(context('wrong-secret'))).toThrow(
      UnauthorizedException,
    )
  })
})
