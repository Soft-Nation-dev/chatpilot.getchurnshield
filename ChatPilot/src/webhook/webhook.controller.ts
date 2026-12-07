import { Controller, Post, Body, HttpCode, HttpStatus, UseGuards, BadRequestException } from '@nestjs/common'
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
    const payload = createWebhookDto
    const digits = (value: unknown) => typeof value === 'string' && /^\d{1,24}$/.test(value)
    if (!payload || !digits(payload.companyPhone) ||
        (payload.isFromLid ? !digits(payload.userlid) : !digits(payload.userPhone)) ||
        typeof payload.fromMe !== 'boolean' ||
        (payload.sessionId !== undefined && (typeof payload.sessionId !== 'string' || payload.sessionId.length > 128)) ||
        (payload.id !== undefined && (typeof payload.id !== 'string' || payload.id.length > 200)) ||
        (payload.text != null && (typeof payload.text !== 'string' || payload.text.length > 100000))) {
      throw new BadRequestException('Invalid WhatsApp event')
    }
    return this.webhookIngress.accept(payload)
  }

  @ApiOperation({ summary: 'Webhook whats-bailey connection status update' })
  @ApiBody({
    type: WbConnectionUpdateDto,
    description: 'Connection status update from WhatsApp Bailey',
  })
  @Post('whats-bailey/status')
  whatsBaileyStatusWebhook(@Body() statusDto: WbConnectionUpdateDto) {
    if (!statusDto || typeof statusDto.sessionId !== 'string' || !statusDto.sessionId || statusDto.sessionId.length > 128 ||
        typeof statusDto.status !== 'boolean') throw new BadRequestException('Invalid connection status')
    return this.webhookService.updateConnectionStatus(statusDto)
  }

  @ApiOperation({ summary: 'Update WhatsApp outbound delivery status' })
  @Post('whats-bailey/message-update')
  updateMessageStatus(
    @Body()
    body: {
      sessionId?: string
      id?: string
      status?: string
      at?: string
      fromMe?: boolean
    },
  ) {
    if (!body || typeof body.sessionId !== 'string' || !body.sessionId.trim() || body.sessionId.length > 128 ||
        typeof body.id !== 'string' || !body.id || body.id.length > 200 ||
        typeof body.status !== 'string' || body.status.length > 64) throw new BadRequestException('Invalid message update')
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
    const segment = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)
    const bytes = body?.mediaBuffer
    if (!body || !segment(body.companyPhone) || !segment(body.contactPhone) ||
        typeof body.mimeType !== 'string' || body.mimeType.length > 150 ||
        !Array.isArray(bytes) || bytes.length === 0 || bytes.length > 10 * 1024 * 1024 ||
        bytes.some(value => !Number.isInteger(value) || value < 0 || value > 255)) {
      throw new BadRequestException('Invalid media upload')
    }
    return this.webhookService.uploadMedia(body)
  }
}
