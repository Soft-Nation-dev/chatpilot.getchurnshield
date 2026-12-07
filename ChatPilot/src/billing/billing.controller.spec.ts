import { ForbiddenException } from '@nestjs/common'
import { BillingController } from './billing.controller'

describe('BillingController access control', () => {
  it('allows the workspace owner to view current billing details', async () => {
    const billing = { current: jest.fn().mockResolvedValue({ subscription: {}, transactions: [] }) }
    const controller = new BillingController(billing as any)

    await expect(controller.current({ user: { role: 'owner', companyId: 12 } })).resolves.toEqual({
      subscription: {},
      transactions: [],
    })
    expect(billing.current).toHaveBeenCalledWith(12)
  })

  it('denies managers and agents access to billing transactions', () => {
    const billing = { current: jest.fn() }
    const controller = new BillingController(billing as any)

    expect(() => controller.current({ user: { role: 'manager', companyId: 12 } }))
      .toThrow(ForbiddenException)
    expect(() => controller.current({ user: { role: 'agent', companyId: 12 } }))
      .toThrow(ForbiddenException)
    expect(billing.current).not.toHaveBeenCalled()
  })
})
