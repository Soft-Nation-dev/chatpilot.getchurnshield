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

  it('should be defined', () => {
    expect(controller).toBeDefined()
  })
})
