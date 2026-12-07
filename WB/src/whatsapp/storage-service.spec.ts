import { StorageService } from './storage-service'

describe('StorageService ChatPilot webhook authentication', () => {
  it('exposes the shared credential header for internal webhook calls', () => {
    const config = {
      get: jest.fn((key: string) => ({
        WEBHOOK_URL: 'http://chatpilot:3000/api/v1/webhook/whats-bailey',
        chatPilot_API_KEY: 'unit-test-shared-key',
      })[key]),
    }
    const service = new StorageService(config as any)

    expect(service.getWebhookAuthHeaders()).toEqual({
      'chatPilot-api-key': 'unit-test-shared-key',
    })
  })

  it('fails closed when the shared credential is missing', () => {
    const config = {
      get: jest.fn((key: string) =>
        key === 'WEBHOOK_URL'
          ? 'http://chatpilot:3000/api/v1/webhook/whats-bailey'
          : undefined,
      ),
    }

    expect(() => new StorageService(config as any)).toThrow(
      'Missing chatPilot_API_KEY configuration',
    )
  })
})
