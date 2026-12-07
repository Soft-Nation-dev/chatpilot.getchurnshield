import { Controller, Post, Body, HttpCode, HttpStatus, UseGuards } from '@nestjs/common'
import { WebhookService } from './webhook.service'
import { ApiBody, ApiOperation } from '@nestjs/swagger'
import { WhatsBaileyDto } from './dto/whats-bailey.dto'
import { WbConnectionUpdateDto } from './dto/wb-connection-update.dto'
import { WebhookIngressService } from './webhook-ingress.service'
import { InternalServiceAuthGuard } from 'src/auth/guards/internal-service-auth.guard'
import { ApiHeader } from '@nestjs/swagger'

@ApiHeader({
  name: 'chatPilot-api-key',
  description: 'Shared credential for the WhatsApp gateway',
  required: true,
})
@UseGuards(InternalServiceAuthGuard)
@Controller('webhook')
export class WebhookController {
  constructor(
    private readonly webhookService: WebhookService,
    private readonly webhookIngress: WebhookIngressService,
  ) {}

  @ApiOperation({ summary: 'Webhook whats-bailey' })
  @ApiBody({
    type: WhatsBaileyDto,
    description: 'The webhook data in JSON format',
  })
  @Post('whats-bailey')
  @HttpCode(HttpStatus.ACCEPTED)
  whatsBaileyWebhook(@Body() createWebhookDto: WhatsBaileyDto) {
    return this.webhookIngress.accept(createWebhookDto)
  }

  @ApiOperation({ summary: 'Webhook whats-bailey connection status update' })
  @ApiBody({
    type: WbConnectionUpdateDto,
    description: 'Connection status update from WhatsApp Bailey',
  })
  @Post('whats-bailey/status')
  whatsBaileyStatusWebhook(@Body() statusDto: WbConnectionUpdateDto) {
    return this.webhookService.updateConnectionStatus(statusDto)
  }

  @ApiOperation({ summary: 'Update WhatsApp outbound delivery status' })
  @Post('whats-bailey/message-update')
  updateMessageStatus(
    @Body()
    body: {
      id?: string
      status?: string
      at?: string
      fromMe?: boolean
    },
  ) {
    return this.webhookService.updateMessageStatus(body)
  }

  @ApiOperation({ summary: 'Upload media from WB to local storage' })
  @Post('upload-media')
  uploadMedia(
    @Body()
    body: {
      mediaBuffer: any
      mimeType: string
      companyPhone: string
      contactPhone: string
    },
  ) {
    return this.webhookService.uploadMedia(body)
  }
}
