import { Test, TestingModule } from '@nestjs/testing'
import { WebhookController } from './webhook.controller'
import { WebhookService } from './webhook.service'
import { WebhookIngressService } from './webhook-ingress.service'
import { InternalServiceAuthGuard } from 'src/auth/guards/internal-service-auth.guard'

describe('WebhookController', () => {
  let controller: WebhookController

  beforeEach(async () => {
    const moduleBuilder = Test.createTestingModule({
      controllers: [WebhookController],
      providers: [
        { provide: WebhookService, useValue: {} },
        { provide: WebhookIngressService, useValue: {} },
      ],
    }).overrideGuard(InternalServiceAuthGuard).useValue({
      canActivate: () => true,
    })
    const module: TestingModule = await moduleBuilder.compile()

    controller = module.get<WebhookController>(WebhookController)
  })

  it('rejects malformed inbound events and media path traversal before side effects', () => {
    expect(() => controller.whatsBaileyWebhook({ companyPhone: 'invalid' } as any)).toThrow('Invalid WhatsApp event')
    expect(() => controller.whatsBaileyStatusWebhook({ sessionId: '7', status: 'yes' } as any)).toThrow('Invalid connection status')
    expect(() => controller.updateMessageStatus({ id: '', status: 'read' })).toThrow('Invalid message update')
    expect(() => controller.uploadMedia({ companyPhone: '..', contactPhone: '2348012345678', mimeType: 'image/jpeg', mediaBuffer: [1] })).toThrow('Invalid media upload')
    expect(() => controller.uploadMedia({ companyPhone: '7', contactPhone: '8', mimeType: 'image/jpeg', mediaBuffer: [300] })).toThrow('Invalid media upload')
  })

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })
})
