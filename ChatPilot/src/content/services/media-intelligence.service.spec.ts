import { MediaIntelligenceService } from './media-intelligence.service'

describe('MediaIntelligenceService document extraction', () => {
  it('creates a deduplicatable Property Vault record from a PDF', async () => {
    const prisma = {
      company_assets: {
        findFirst: jest.fn().mockResolvedValue({
          id: 12,
          company_id: 6,
          file_name: 'lekki-brochure.pdf',
          file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/lekki-brochure.pdf',
          mime_type: 'application/pdf',
          description: 'Lekki listings',
          property_extracted_at: null,
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/duplex.jpg',
            file_name: 'duplex.jpg',
            description: 'Image extracted from brochure',
            ai_summary: null,
            ai_tags: null,
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
      properties: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ id: 91, created_at: new Date(), ...data }),
          ),
        update: jest.fn(),
      },
    } as any
    const aiRouting = {
      generate: jest.fn().mockResolvedValue({
        text: JSON.stringify({
          properties: [
            {
              title: '4-Bedroom Fully Detached Duplex',
              description: 'A fully detached duplex in Lekki Phase 1.',
              property_type: 'Duplex',
              location: 'Lekki Phase 1',
              state: 'Lagos',
              price: 200000000,
              currency: 'NGN',
              bedrooms: 4,
              image_indices: [1],
              status: 'available',
            },
          ],
        }),
      }),
    } as any
    const notifications = { create: jest.fn() } as any
    const service = new MediaIntelligenceService(
      prisma,
      aiRouting,
      notifications,
      { chatPilotApiKey: 'unit-test-media-key' } as any,
    )
    jest
      .spyOn(service as any, 'extractPdfText')
      .mockResolvedValue('4-bedroom duplex in Lekki Phase 1 for NGN 200m')

    const count = await service.indexDocument(12)

    expect(count).toBe(1)
    expect(prisma.properties.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        company_id: 6,
        title: '4-Bedroom Fully Detached Duplex',
        image_urls: 'https://chatpilot.trygetchurnshield.com/media/companies/6/duplex.jpg',
        source_asset_id: 12,
        source_fingerprint: expect.any(String),
      }),
    })
    expect(prisma.company_assets.update).toHaveBeenCalledWith({
      where: { id: 12 },
      data: expect.objectContaining({
        property_extracted_at: expect.any(Date),
        extracted_property_count: 1,
        property_extraction_status: 'completed',
        property_extraction_error: null,
      }),
    })
  })

  it('records extraction failure when a PDF yields neither text nor page images', async () => {
    const prisma = {
      company_assets: {
        findFirst: jest.fn().mockResolvedValue({
          id: 52,
          company_id: 6,
          file_name: 'unreadable.pdf',
          file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/unreadable.pdf',
          property_extracted_at: null,
          extracted_property_count: 0,
        }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any
    const service = new MediaIntelligenceService(
      prisma,
      {} as any,
      { create: jest.fn() } as any,
      { chatPilotApiKey: 'unit-test-media-key' } as any,
    )
    jest.spyOn(service as any, 'extractPdfText').mockResolvedValue(null)

    await expect(service.indexDocument(52)).rejects.toThrow(
      'PDF extraction produced no usable text or page images',
    )
    expect(prisma.company_assets.update).toHaveBeenNthCalledWith(1, {
      where: { id: 52 },
      data: { property_extraction_status: 'processing', property_extraction_error: null },
    })
    expect(prisma.company_assets.update).toHaveBeenNthCalledWith(2, {
      where: { id: 52 },
      data: {
        property_extraction_status: 'failed',
        property_extraction_error: 'PDF extraction produced no usable text or page images',
      },
    })
  })

  it('uses extracted images for a scanned PDF instead of sending the raw PDF', async () => {
    const extractedImage = {
      file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/scanned-page.jpg',
      file_name: 'scanned-page.jpg',
      mime_type: 'image/jpeg',
      description: 'Page extracted from brochure',
      ai_summary: null,
      ai_tags: null,
    }
    const prisma = {
      company_assets: {
        findFirst: jest.fn().mockResolvedValue({
          id: 19,
          company_id: 6,
          file_name: 'scanned-brochure.pdf',
          file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/scanned-brochure.pdf',
          mime_type: 'application/pdf',
          description: null,
          property_extracted_at: null,
        }),
        findMany: jest.fn().mockResolvedValue([extractedImage]),
        update: jest.fn().mockResolvedValue({}),
      },
      properties: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn(),
      },
    } as any
    const aiRouting = {
      generate: jest.fn().mockResolvedValue({ text: '{"properties":[]}' }),
    } as any
    const notifications = { create: jest.fn() } as any
    const service = new MediaIntelligenceService(
      prisma,
      aiRouting,
      notifications,
      { chatPilotApiKey: 'unit-test-media-key' } as any,
    )
    jest.spyOn(service as any, 'extractPdfText').mockResolvedValue(null)

    await service.indexDocument(19)

    const request = aiRouting.generate.mock.calls[0][0]
    const content = request.messages[0].content
    expect(content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'file',
          data: expect.any(URL),
          mediaType: 'image/jpeg',
        }),
      ]),
    )
    expect(content).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ mediaType: 'application/pdf' }),
      ]),
    )
  })

  it('uses page OCR text without claiming unverified image associations', async () => {
    const page = {
      file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/page-1.jpg',
      file_name: 'brochure-page-1.jpg',
      mime_type: 'image/jpeg',
      description:
        'Rendered page 1 from PDF\nPage text:\n4-bedroom duplex in Lekki for NGN 200,000,000',
      ai_summary: null,
      ai_tags: null,
    }
    const prisma = {
      company_assets: {
        findFirst: jest.fn().mockResolvedValue({
          id: 31,
          company_id: 6,
          file_name: 'brochure.pdf',
          file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/brochure.pdf',
          description: null,
          property_extracted_at: null,
        }),
        findMany: jest.fn().mockResolvedValue([page]),
        update: jest.fn().mockResolvedValue({}),
      },
      properties: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn(),
      },
    } as any
    const aiRouting = {
      generate: jest.fn().mockResolvedValue({
        text: JSON.stringify({
          properties: [
            {
              title: '4-bedroom duplex',
              location: 'Lekki',
              price: 200000000,
              image_indices: [1],
            },
          ],
        }),
      }),
    } as any
    const service = new MediaIntelligenceService(prisma, aiRouting, {
      create: jest.fn(),
    } as any, { chatPilotApiKey: 'unit-test-media-key' } as any)
    jest.spyOn(service as any, 'extractPdfText').mockResolvedValue(null)

    await service.indexDocument(31)

    const request = aiRouting.generate.mock.calls[0][0]
    expect(request.workload).toBe('content')
    expect(request.prompt).toContain('4-bedroom duplex in Lekki')
    expect(request.messages).toBeUndefined()
    expect(prisma.properties.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ image_urls: null }),
    })
  })

  it('samples long PDF text across the document within the model budget', () => {
    const service = new MediaIntelligenceService(
      {} as any,
      {} as any,
      {} as any,
    )
    const text = `${'A'.repeat(10_000)}${'B'.repeat(10_000)}${'C'.repeat(10_000)}`

    const sampled = (service as any).samplePdfText(text, 12_000)

    expect(sampled.length).toBeLessThan(12_200)
    expect(sampled).toContain('A')
    expect(sampled).toContain('B')
    expect(sampled).toContain('C')
  })

  it('maps each listing only to the explicit PDF image selected by the model', () => {
    const service = new MediaIntelligenceService(
      {} as any,
      {} as any,
      {} as any,
    )
    const children = [
      { file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/one.jpg', file_name: 'one.jpg' },
      { file_url: 'https://chatpilot.trygetchurnshield.com/media/companies/6/two.jpg', file_name: 'two.jpg' },
    ].map(item => ({
      ...item,
      description: null,
      ai_summary: null,
      ai_tags: null,
    }))

    const selected = (service as any).imagesForExtractedProperty(
      { title: 'Second Duplex', image_indices: [2] },
      children,
    )

    expect(selected).toEqual(['https://chatpilot.trygetchurnshield.com/media/companies/6/two.jpg'])
  })

  it.each([{ source_asset_id: null }, { source_asset_id: 12, manually_edited_at: new Date() }])(
    'preserves a curated listing when extraction recognizes it again', async provenance => {
      const row = { id: 4, title: 'Lekki Duplex', location: 'Lekki', price: 200000, ...provenance }
      const properties = { findMany: jest.fn().mockResolvedValue([row]), update: jest.fn(), create: jest.fn() }
      const service = new MediaIntelligenceService({ properties } as any, {} as any, {} as any)
      await expect((service as any).saveDocumentProperties(
        { id: 12, company_id: 6 }, [{ ...row, description: 'Extracted text' }], [],
      )).resolves.toBe(1)
      expect(properties.update).not.toHaveBeenCalled()
      expect(properties.create).not.toHaveBeenCalled()
    },
  )

  it('does not deduplicate generic titles without corroborating facts', () => {
    const service = new MediaIntelligenceService(
      {} as any,
      {} as any,
      {} as any,
    )

    expect(
      (service as any).isDuplicateProperty(
        { title: 'Duplex', property_type: 'Duplex' },
        { title: 'Duplex', property_type: 'Duplex' },
      ),
    ).toBe(false)
    expect(
      (service as any).isDuplicateProperty(
        { title: 'Duplex', location: 'Lekki', price: 200_000_000 },
        { title: 'Duplex', location: 'Lekki', price: 200_000_000 },
      ),
    ).toBe(true)
  })

  it('extracts balanced property JSON after provider reasoning and markdown', () => {
    const service = new MediaIntelligenceService(
      {} as any,
      {} as any,
      {} as any,
    )
    const response = [
      '<think>I considered {several} possibilities.</think>',
      '```json',
      '{"properties":[{"title":"Lekki Duplex","description":"Has a {private} garden"}]}',
      '```',
    ].join('\n')

    expect((service as any).parseDocumentProperties(response)).toEqual([
      {
        title: 'Lekki Duplex',
        description: 'Has a {private} garden',
      },
    ])
  })

  it('rejects truncated property JSON instead of guessing missing data', () => {
    const service = new MediaIntelligenceService(
      {} as any,
      {} as any,
      {} as any,
    )

    expect(
      (service as any).parseDocumentProperties(
        '{"properties":[{"title":"Incomplete listing"}',
      ),
    ).toBeNull()
  })

  it('normalizes model list fields before saving them as property text', () => {
    const service = new MediaIntelligenceService(
      {} as any,
      {} as any,
      {} as any,
    )

    expect((service as any).cleanText(['Swimming pool', 'Gym'], 3000)).toBe(
      'Swimming pool, Gym',
    )
  })
  it('preserves missing numeric facts and rejects invalid image indices', () => {
    const service = new MediaIntelligenceService({} as any, {} as any, {} as any)
    expect((service as any).integer(null)).toBeNull()
    expect((service as any).bigInt(null)).toBeNull()
    expect((service as any).integer(0)).toBe(0)
    expect((service as any).imagesForExtractedProperty(
      { title: 'Listing', image_indices: [0, 1.5, 3] },
      [{ file_url: 'first' }, { file_url: 'second' }],
    )).toEqual([])
  })
})
