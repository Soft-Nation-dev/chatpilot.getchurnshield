import { CompanyScopeGuard } from './company-scope.guard'

describe('CompanyScopeGuard', () => {
  const guard = new CompanyScopeGuard()
  function context(companyId: unknown, userCompany: number | undefined = 7) {
    return { switchToHttp: () => ({ getRequest: () => ({ params: { companyId }, user: { companyId: userCompany } }) }) } as any
  }
  it('allows the authenticated company', () => expect(guard.canActivate(context('7'))).toBe(true))
  it.each([undefined, 'bad', '8', '7.5', '0', '-7'])('denies invalid or foreign company %s', id => {
    expect(() => guard.canActivate(context(id))).toThrow('You do not own this company')
  })
})
