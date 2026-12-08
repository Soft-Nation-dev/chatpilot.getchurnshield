import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Request,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard'
import { BillingService } from './billing.service'
import { BillingCycle, PaymentProvider, PaymentType, PlanCode } from './plans'

@ApiTags('Billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  @ApiOperation({ summary: 'List real-estate subscription plans and prices' })
  plans() {
    return this.billing.listPlans()
  }

  @Get('current')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  current(@Request() req: any) {
    if (req.user.role !== 'owner') {
      throw new ForbiddenException('Only the workspace owner can view billing details')
    }
    return this.billing.current(req.user.companyId)
  }

  @Post('checkout')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Create a hosted subscription or setup payment checkout' })
  checkout(
    @Request() req: any,
    @Body() body: {
      plan?: PlanCode
      cycle?: BillingCycle
      paymentType?: PaymentType
      provider?: PaymentProvider
      email?: string
      name?: string
    },
  ) {
    if (req.user.role !== 'owner') throw new ForbiddenException('Only the workspace owner can manage billing')
    if (!body?.plan || !body?.cycle || !body?.paymentType || !body?.provider || !body?.email) {
      throw new BadRequestException('plan, cycle, paymentType, provider and email are required')
    }
    return this.billing.createCheckout({
      companyId: req.user.companyId,
      plan: body.plan,
      cycle: body.cycle,
      paymentType: body.paymentType,
      provider: body.provider,
      email: body.email,
      name: body.name,
    })
  }

  @Post('webhooks/paystack')
  @HttpCode(HttpStatus.OK)
  paystackWebhook(
    @Headers('x-paystack-signature') signature: string,
    @Req() req: any,
    @Body() body: any,
  ) {
    return this.billing.handlePaystackWebhook(signature, req.rawBody, body)
  }

  @Post('webhooks/flutterwave')
  @HttpCode(HttpStatus.OK)
  flutterwaveWebhook(
    @Headers('verif-hash') signature: string,
    @Body() body: any,
  ) {
    return this.billing.handleFlutterwaveWebhook(signature, body)
  }
}
