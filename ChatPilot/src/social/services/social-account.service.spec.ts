import { ConflictException } from '@nestjs/common'
import { SocialAccountService } from './social-account.service'

jest.mock('src/common/crypto/message-crypto', () => ({
  encryptMessage: jest.fn(() => 'encrypted-test-token'),
  decryptMessage: jest.fn(),
}))

describe('SocialAccountService tenant ownership', () => {
  const input = {
    companyId: 7,
    platform: 'facebook',
    externalId: 'page-1',
    accessToken: 'test-token',
  }

  const setup = () => {
    const accounts = {
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
    }
    return {
      accounts,
      service: new SocialAccountService({ social_accounts: accounts } as any),
    }
  }

  const where = {
    company_id: 7,
    platform: 'facebook',
    external_id: 'page-1',
  }

  it('updates an existing same-company account without changing ownership', async () => {
    const { accounts, service } = setup()
    const account = { id: 1, company_id: 7 }
    accounts.updateManyAndReturn.mockResolvedValue([account])

    await expect(service.upsert(input)).resolves.toEqual(account)
    expect(accounts.updateManyAndReturn).toHaveBeenCalledWith({
      where,
      data: expect.objectContaining({ access_token: 'encrypted-test-token' }),
    })
    expect(accounts.updateManyAndReturn.mock.calls[0][0].data).not.toHaveProperty(
      'company_id',
    )
    expect(accounts.create).not.toHaveBeenCalled()
  })

  it('creates a previously unclaimed account for the requesting company', async () => {
    const { accounts, service } = setup()
    const account = { id: 1, company_id: 7 }
    accounts.create.mockResolvedValue(account)

    await expect(service.upsert(input)).resolves.toEqual(account)
    expect(accounts.create).toHaveBeenCalledWith({
      data: expect.objectContaining(where),
    })
  })

  it('rejects another company claiming an existing account without overwriting it', async () => {
    const { accounts, service } = setup()
    accounts.create.mockRejectedValue({ code: 'P2002' })

    await expect(service.upsert(input)).rejects.toBeInstanceOf(ConflictException)
    expect(accounts.updateManyAndReturn).toHaveBeenCalledTimes(2)
    for (const [args] of accounts.updateManyAndReturn.mock.calls) {
      expect(args.where).toEqual(where)
      expect(args.data).not.toHaveProperty('company_id')
    }
  })

  it('handles a concurrent creation by the same company safely', async () => {
    const { accounts, service } = setup()
    const account = { id: 1, company_id: 7 }
    accounts.updateManyAndReturn
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([account])
    accounts.create.mockRejectedValue({ code: 'P2002' })

    await expect(service.upsert(input)).resolves.toEqual(account)
    expect(accounts.updateManyAndReturn.mock.calls[1][0].where).toEqual(where)
  })

  it('propagates unexpected database errors', async () => {
    const { accounts, service } = setup()
    const error = new Error('database unavailable')
    accounts.create.mockRejectedValue(error)

    await expect(service.upsert(input)).rejects.toBe(error)
    expect(accounts.updateManyAndReturn).toHaveBeenCalledTimes(1)
  })
})
