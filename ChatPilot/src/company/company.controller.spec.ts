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
      canAccessMedia: jest.fn().mockResolvedValue({ allowed: true, is_public: false }),
      createPreviewUrls: jest.fn().mockResolvedValue({ preview_urls: {}, public_urls: [] }),
      unregisterExternalMedia: jest.fn().mockResolvedValue({ deleted: 1 }),
      deleteAsset: jest.fn().mockResolvedValue({ success: true }),
    }
    const contactService = {
      getContactById: jest.fn(),
      sendMessage: jest.fn(),
      updateContact: jest.fn().mockResolvedValue({ phone: '2348012345678', companies: { cal_api_key: 'must-not-leak' } }),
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
    return { controller, companyService, contactService, companyAccess }
  }

  it('returns only an acknowledgement from contact bot controls, not the contact or company record', async () => {
    const { controller, contactService } = buildController()
    contactService.getContactById.mockResolvedValue({ id: 9, company_id: 7 })
    await expect(controller.toggleContactBot({ user: { userId: 1, role: 'agent' } }, 7, 9, { is_bot_activated: false }))
      .resolves.toEqual({ success: true, is_bot_activated: false })
    expect(contactService.updateContact).toHaveBeenCalledWith(9, { is_bot_activated: false })
  })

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
    const req = { user: { userId: 1, role: 'owner' } }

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
  it('checks signed preview access through the media authorization service', async () => {
    const { controller, companyService } = buildController()
    await expect(controller.mediaAccess('companies/7/asset-123.jpg', '1234567890', 'signature'))
      .resolves.toEqual({ allowed: true, is_public: false })
    expect(companyService.canAccessMedia).toHaveBeenCalledWith(
      'companies/7/asset-123.jpg',
      '1234567890',
      'signature',
    )
  })

  it('creates preview URLs only after verifying company ownership', async () => {
    const { controller, companyService } = buildController()
    const url = 'https://cdn.example.test/media/companies/7/house.jpg'
    await controller.createAssetPreviewUrls({ user: { userId: 1 } }, 7, { urls: [url] })
    expect(companyService.createPreviewUrls).toHaveBeenCalledWith(7, [url])
  })
  it('denies an agent access to sensitive company management operations', async () => {
    const { controller, companyService } = buildController()
    const req = { user: { userId: 1, role: 'agent' } }
    await expect(controller.updateCompanySettings(req, 7, { email: 'x@example.test' })).rejects.toThrow('Insufficient role')
    await expect(controller.removeSession(req, 7)).rejects.toThrow('Insufficient role')
    await expect(controller.deleteCompany(req, 7, { otp: 'test' })).rejects.toThrow('Insufficient role')
    expect(companyService.updateCompany).not.toHaveBeenCalled()
  })

  it('denies agents destructive media-library and asset deletion actions', async () => {
    const { controller, companyService } = buildController()
    const req = { user: { userId: 1, role: 'agent' } }

    await expect(controller.unregisterMedia(req, 7, { url: 'https://cdn.example.test/media/companies/7/a.jpg' }))
      .rejects.toThrow('Insufficient role')
    await expect(controller.deleteAsset(req, 7, 10))
      .rejects.toThrow('Insufficient role')

    expect(companyService.unregisterExternalMedia).not.toHaveBeenCalled()
    expect(companyService.deleteAsset).not.toHaveBeenCalled()
  })

  it('allows workspace managers to remove company media', async () => {
    const { controller, companyService } = buildController()
    const req = { user: { userId: 2, role: 'manager' } }

    await expect(controller.unregisterMedia(req, 7, { url: 'https://cdn.example.test/media/companies/7/a.jpg' }))
      .resolves.toEqual({ deleted: 1 })
    await expect(controller.deleteAsset(req, 7, 10))
      .resolves.toEqual({ success: true })

    expect(companyService.unregisterExternalMedia).toHaveBeenCalledWith(7, 'https://cdn.example.test/media/companies/7/a.jpg')
    expect(companyService.deleteAsset).toHaveBeenCalledWith(7, 10)
  })

  it('does not let tenant owners change platform quotas', async () => {
    const { controller, companyService } = buildController()
    await controller.updateCompanySettings({ user: { userId: 1, role: 'owner' } }, 7, {
      email: 'owner@example.test', monthly_lead_quota: 999999, daily_lead_limit: 999999,
    })
    expect(companyService.updateCompany).toHaveBeenCalledWith(7, { email: 'owner@example.test' })
  })
})
