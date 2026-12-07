import { UnauthorizedException } from '@nestjs/common'
import { InternalServiceAuthGuard } from './internal-service-auth.guard'

describe('InternalServiceAuthGuard', () => {
  const configuredKey = 'unit-test-internal-service-key'
  const guard = new InternalServiceAuthGuard({
    get chatPilotApiKey() {
      return configuredKey
    },
  } as any)

  const context = (header?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ headers: { 'chatpilot-api-key': header } }),
      }),
    }) as any

  it('accepts the configured service credential', () => {
    expect(guard.canActivate(context(configuredKey))).toBe(true)
  })

  it.each([undefined, '', 'wrong-key'])('rejects invalid credentials: %s', key => {
    expect(() => guard.canActivate(context(key))).toThrow(
      UnauthorizedException,
    )
  })
})
