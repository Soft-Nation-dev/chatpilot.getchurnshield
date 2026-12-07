import { CompanyController } from './company.controller'

describe('CompanyController tenant boundaries', () => {
  const buildController = () => {
    const companyService = {
      findById: jest.fn().mockResolvedValue({
        id: 7,
        name: 'Example Agency',
        phone: 2348012345678,
        cal_api_key: 'must-not-leak',
        session_id: 'internal-session-id',
      }),
      updateBusinessDetails: jest.fn().mockResolvedValue({ cal_api_key: 'must-not-leak' }),
      setBotActivation: jest.fn().mockResolvedValue({ cal_api_key: 'must-not-leak' }),
      updateCompany: jest.fn().mockResolvedValue({ cal_api_key: 'must-not-leak' }),
      canAccessPrivateMedia: jest.fn().mockResolvedValue(true),
    }
    const contactService = {
      getContactById: jest.fn(),
      sendMessage: jest.fn(),
    }
    const companyAccess = { assertAccess: jest.fn().mockResolvedValue(undefined) }
    const formatter = {
      splitMessage: jest.fn().mockReturnValue(['Hello']),
      getMarkdownImage: jest.fn().mockReturnValue(null),
    }
    const controller = new CompanyController(
      companyService as any,
      contactService as any,
      formatter as any,
      companyAccess as any,
      {} as any,
      {} as any,
      {} as any,
    )
    return { controller, companyService, contactService }
  }

  it('does not send a dashboard message to a contact owned by another company', async () => {
    const { controller, contactService } = buildController()
    contactService.getContactById.mockResolvedValue({ id: 9, company_id: 99 })

    await expect(
      controller.sendMessageAuth(
        { user: { userId: 1 } },
        7,
        9,
        { message: 'Hello' },
      ),
    ).rejects.toThrow('contact not found')
    expect(contactService.sendMessage).not.toHaveBeenCalled()
  })

  it('does not send a service message to a contact owned by another company', async () => {
    const { controller, contactService } = buildController()
    contactService.getContactById.mockResolvedValue({ id: 9, company_id: 99 })

    await expect(
      controller.sendMessage(7, 9, { message: 'Hello' } as any),
    ).rejects.toThrow('contact not found')
    expect(contactService.sendMessage).not.toHaveBeenCalled()
  })

  it('omits internal integration credentials from company settings', async () => {
    const { controller, companyService } = buildController()

    const result = await controller.getCompanySettings(
      { user: { userId: 1 } },
      7,
    )

    expect(companyService.findById).toHaveBeenCalledWith(7)
    expect(result).toMatchObject({ id: 7, name: 'Example Agency' })
    expect(result).not.toHaveProperty('cal_api_key')
    expect(result).not.toHaveProperty('session_id')
  })

  it('does not leak integration credentials from company update responses', async () => {
    const { controller } = buildController()
    const req = { user: { userId: 1 } }

    const business = await controller.updateBusinessDetails(req, 7, {
      company_name: 'Updated',
    })
    const bot = await controller.updateBotSettings(req, 7, {
      is_bot_activated: true,
    })
    const settings = await controller.updateCompanySettings(req, 7, {
      email: 'new@example.com',
    })

    for (const result of [business, bot, settings]) {
      expect(result).not.toHaveProperty('cal_api_key')
      expect(result).not.toHaveProperty('session_id')
    }
  })

  it('allows only registered private PDF media keys for internal service requests', async () => {
    const { controller, companyService } = buildController()

    await expect(
      controller.internalMediaAccess('companies/7/asset-123.pdf'),
    ).resolves.toEqual({ allowed: true })
    expect(companyService.canAccessPrivateMedia).toHaveBeenCalledWith(
      'companies/7/asset-123.pdf',
    )
  })
})
