import {
  Injectable,
  UnauthorizedException,
  Inject,
  forwardRef,
  Logger,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcrypt'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { PrismaService } from 'src/prisma/prisma.service'
import { ConfigsService } from 'src/config/config.service'
import { SignupDto } from './dto/signup.dto'
import { LoginDto } from './dto/login.dto'
import { ForgotPasswordDto } from './dto/forgot-password.dto'
import { VerifyOtpDto } from './dto/verify-otp.dto'
import { ResetPasswordDto } from './dto/reset-password.dto'
import { AcceptInviteDto } from './dto/accept-invite.dto'
import { CompanyService } from 'src/company/company.service'
import { WhatsBaileyService } from 'src/utils/services/whats-bailey.service'
import { createOtpCode, hashOtp, verifyOtpHash } from 'src/common/otp'

import { digestInvitation, inviteDigestPrefix } from '../common/invitation'

const OTP_TTL_MS = 5 * 60 * 1000
const OTP_RESEND_COOLDOWN_MS = 60 * 1000
const OTP_MAX_ATTEMPTS = 5
const PASSWORD_RESET_PURPOSE = 'password_reset'

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configsService: ConfigsService,
    @Inject(forwardRef(() => CompanyService))
    private readonly companyService: CompanyService,
    private readonly whatsBaileyService: WhatsBaileyService,
  ) {}

  async signup(dto: SignupDto) {
    const hashedPassword = await bcrypt.hash(dto.password, 10)

    const result = await this.prisma.$transaction(async tx => {
      const instructions = await tx.assistant_instructions.create({
        data: {
          system_prompt: 'You are a helpful WhatsApp business assistant.',
        },
      })

      const company = await tx.companies.create({
        data: {
          name: dto.company_name,
          phone: BigInt(dto.phone),
          assistant_id: instructions.id,
        },
      })

      const user = await tx.users.create({
        data: {
          phone: dto.phone,
          password: hashedPassword,
          company_name: dto.company_name,
          company_id: company.id,
        },
        select: {
          id: true,
          phone: true,
          company_id: true,
          role: true,
          token_version: true,
        },
      })

      return { user, company }
    })

    return this.issueTokens(result.user)
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.users.findUnique({
      where: { phone: dto.phone },
      select: {
        id: true,
        phone: true,
        password: true,
        company_id: true,
        role: true,
        status: true,
        token_version: true,
        company: {
          select: {
            account_status: true,
            subscription_status: true,
            subscription_expires_at: true,
          },
        },
      },
    })

    if (!user) {
      throw new UnauthorizedException('Phone number or password is incorrect')
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.password)
    if (!isPasswordValid) {
      throw new UnauthorizedException('Phone number or password is incorrect')
    }

    if (user.status !== 'active') {
      throw new UnauthorizedException('This account is no longer active')
    }

    this.assertCompanyAccess(user.company)

    await this.prisma.users.update({
      where: { id: user.id },
      data: { last_login_at: new Date() },
      select: { id: true },
    })

    return this.issueTokens(user)
  }

  async refresh(refreshToken: string) {
    try {
      const payload = this.jwtService.verify(refreshToken, {
        secret: this.configsService.jwtRefreshSecret,
      })

      const user = await this.prisma.users.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          phone: true,
          company_id: true,
          role: true,
          status: true,
          token_version: true,
          refresh_token_hash: true,
          company: {
            select: {
              account_status: true,
              subscription_status: true,
              subscription_expires_at: true,
            },
          },
        },
      })

      if (!user || user.status !== 'active') {
        throw new UnauthorizedException('Invalid refresh token')
      }
      if (payload.tv !== undefined && payload.tv !== user.token_version) {
        throw new UnauthorizedException('Invalid refresh token')
      }
      this.assertCompanyAccess(user.company)

      const incomingHash = this.refreshTokenDigest(refreshToken)
      const tokens = this.generateTokens(user)
      const nextHash = this.refreshTokenDigest(tokens.refresh_token)

      if (user.refresh_token_hash) {
        if (!this.matchesRefreshHash(user.refresh_token_hash, incomingHash)) {
          // A signed token that no longer matches the stored hash is a replay.
          // Revoke the current token family so a stolen old token cannot keep
          // rotating alongside the legitimate session.
          await this.prisma.users.updateMany({
            where: {
              id: user.id,
              token_version: user.token_version,
              refresh_token_hash: user.refresh_token_hash,
            },
            data: {
              token_version: { increment: 1 },
              refresh_token_hash: null,
              revoked_at: new Date(),
            },
          })
          throw new UnauthorizedException('Refresh token reuse detected')
        }
        const rotated = await this.prisma.users.updateMany({
          where: {
            id: user.id,
            status: 'active',
            token_version: user.token_version,
            refresh_token_hash: user.refresh_token_hash,
          },
          data: { refresh_token_hash: nextHash },
        })
        if (rotated.count !== 1) {
          throw new UnauthorizedException('Refresh token has already been used')
        }
      } else {
        // One-time migration path for refresh tokens issued before hash storage
        // was introduced. The first successful refresh binds the token family.
        const upgraded = await this.prisma.users.updateMany({
          where: {
            id: user.id,
            status: 'active',
            token_version: user.token_version,
            refresh_token_hash: null,
          },
          data: { refresh_token_hash: nextHash },
        })
        if (upgraded.count !== 1) {
          throw new UnauthorizedException('Refresh token has already been used')
        }
      }

      return tokens
    } catch {
      throw new UnauthorizedException('Invalid refresh token')
    }
  }

  async getMe(userId: number) {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: {
        id: true,
        phone: true,
        full_name: true,
        company_id: true,
        company_name: true,
        role: true,
        status: true,
        can_view_contact_phone: true,
        created_at: true,
        updated_at: true,
        company: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            monthly_lead_quota: true,
            daily_lead_limit: true,
            is_bot_activated: true,
            whatsapp_connection_status: true,
            business_details: true,
            account_status: true,
            subscription_plan: true,
            subscription_cycle: true,
            subscription_status: true,
            subscription_started_at: true,
            subscription_expires_at: true,
            suspended_at: true,
            suspension_reason: true,
          },
        },
      },
    })

    if (!user) {
      throw new UnauthorizedException('User not found')
    }

    return user
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    // Keep the response identical for known and unknown phone numbers.
    const genericResponse = {
      success: true,
      message:
        'If an account exists for this phone number, a verification code will be sent.',
    }
    let otpSecret: string
    try {
      otpSecret = this.configsService.otpHashSecret
    } catch {
      this.logger.warn('Password recovery is unavailable because OTP hashing is not configured')
      return genericResponse
    }
    const user = await this.prisma.users.findUnique({
      where: { phone: dto.phone },
      select: { id: true, phone: true },
    })
    if (!user) return genericResponse

    const now = new Date()
    const otp = createOtpCode()
    // Serialize issuance per user so concurrent requests cannot bypass cooldown.
    const challenge = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${user.id} FOR UPDATE`
      const recentChallenge = await tx.auth_challenges.findFirst({
        where: {
          user_id: user.id,
          purpose: PASSWORD_RESET_PURPOSE,
          consumed_at: null,
          created_at: { gte: new Date(now.getTime() - OTP_RESEND_COOLDOWN_MS) },
        },
        orderBy: { created_at: 'desc' },
        select: { id: true },
      })
      if (recentChallenge) return null

      await tx.auth_challenges.updateMany({
        where: {
          user_id: user.id,
          purpose: PASSWORD_RESET_PURPOSE,
          consumed_at: null,
        },
        data: { consumed_at: now },
      })

      return tx.auth_challenges.create({
        data: {
          user_id: user.id,
          purpose: PASSWORD_RESET_PURPOSE,
          code_hash: hashOtp(otp, otpSecret),
          expires_at: new Date(now.getTime() + OTP_TTL_MS),
          max_attempts: OTP_MAX_ATTEMPTS,
        },
        select: { id: true },
      })
    })
    if (!challenge) return genericResponse

    try {
      const deliveryCompany = await this.companyService.findById(
        this.configsService.otpDeliveryCompanyId,
      )
      if (!deliveryCompany) throw new Error('OTP delivery is not configured')
      await this.whatsBaileyService.sendMessage(
        deliveryCompany,
        Number(dto.phone),
        `Your ChatPilot password reset code is: *${otp}*\n\nThis code expires in 5 minutes. Do not share it with anyone.`,
      )
    } catch {
      await this.prisma.auth_challenges.updateMany({
        where: { id: challenge.id, consumed_at: null },
        data: { consumed_at: new Date() },
      })
      // Never log delivery exceptions: provider errors can contain destination data.
      this.logger.warn('Password recovery code delivery failed')
    }

    return genericResponse
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const user = await this.prisma.users.findUnique({
      where: { phone: dto.phone },
      select: { id: true },
    })
    if (!user) throw new UnauthorizedException('Invalid or expired OTP')

    const now = new Date()
    const challenge = await this.prisma.auth_challenges.findFirst({
      where: {
        user_id: user.id,
        purpose: PASSWORD_RESET_PURPOSE,
        consumed_at: null,
        expires_at: { gt: now },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      orderBy: { created_at: 'desc' },
    })
    if (!challenge) throw new UnauthorizedException('Invalid or expired OTP')

    if (
      !verifyOtpHash(dto.otp, challenge.code_hash, this.configsService.otpHashSecret)
    ) {
      await this.prisma.auth_challenges.updateMany({
        where: {
          id: challenge.id,
          consumed_at: null,
          attempts: { lt: OTP_MAX_ATTEMPTS },
        },
        data: { attempts: { increment: 1 } },
      })
      throw new UnauthorizedException('Invalid or expired OTP')
    }

    const verified = await this.prisma.auth_challenges.updateMany({
      where: {
        id: challenge.id,
        consumed_at: null,
        expires_at: { gt: now },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      data: { verified_at: now },
    })
    if (verified.count !== 1) {
      throw new UnauthorizedException('Invalid or expired OTP')
    }

    return { success: true, message: 'OTP verified' }
  }

  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.prisma.users.findUnique({
      where: { phone: dto.phone },
      select: { id: true },
    })
    if (!user) throw new UnauthorizedException('Invalid or expired OTP')

    const now = new Date()
    const challenge = await this.prisma.auth_challenges.findFirst({
      where: {
        user_id: user.id,
        purpose: PASSWORD_RESET_PURPOSE,
        verified_at: { not: null },
        consumed_at: null,
        expires_at: { gt: now },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      orderBy: { created_at: 'desc' },
    })
    if (!challenge) throw new UnauthorizedException('Invalid or expired OTP')

    if (
      !verifyOtpHash(dto.otp, challenge.code_hash, this.configsService.otpHashSecret)
    ) {
      await this.prisma.auth_challenges.updateMany({
        where: {
          id: challenge.id,
          consumed_at: null,
          attempts: { lt: OTP_MAX_ATTEMPTS },
        },
        data: { attempts: { increment: 1 } },
      })
      throw new UnauthorizedException('Invalid or expired OTP')
    }

    const hashedPassword = await bcrypt.hash(dto.new_password, 10)
    await this.prisma.$transaction(async tx => {
      // Conditional consumption makes concurrent reset/replay attempts single-use.
      const consumed = await tx.auth_challenges.updateMany({
        where: {
          id: challenge.id,
          user_id: user.id,
          purpose: PASSWORD_RESET_PURPOSE,
          code_hash: challenge.code_hash,
          verified_at: { not: null },
          consumed_at: null,
          expires_at: { gt: now },
          attempts: { lt: OTP_MAX_ATTEMPTS },
        },
        data: { consumed_at: now },
      })
      if (consumed.count !== 1) {
        throw new UnauthorizedException('Invalid or expired OTP')
      }

      await tx.users.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          token_version: { increment: 1 },
          refresh_token_hash: null,
        },
        select: { id: true },
      })
    })

    return { success: true, message: 'Password reset successfully' }
  }

  async acceptInvite(dto: AcceptInviteDto) {
    if (dto.token.startsWith(inviteDigestPrefix)) {
      throw new UnauthorizedException('Invalid or already used invitation')
    }
    const user = await this.prisma.users.findFirst({
      where: { invite_token: { in: [digestInvitation(dto.token), dto.token] } },
      select: {
        id: true,
        phone: true,
        company_id: true,
        role: true,
        status: true,
        token_version: true,
        invite_expires_at: true,
        invite_token: true,
      },
    })

    if (!user || user.status !== 'invited') {
      throw new UnauthorizedException('Invalid or already used invitation')
    }

    if (!user.invite_expires_at || user.invite_expires_at < new Date()) {
      throw new UnauthorizedException('This invitation has expired')
    }

    const hashedPassword = await bcrypt.hash(dto.password, 10)

    return this.prisma.$transaction(async tx => {
      const accepted = await tx.users.updateMany({
        where: {
          id: user.id,
          status: 'invited',
          invite_token: user.invite_token,
          invite_expires_at: { gt: new Date() },
          token_version: user.token_version,
        },
        data: {
          password: hashedPassword,
          status: 'active',
          invite_token: null,
          invite_expires_at: null,
        },
      })
      if (accepted.count !== 1) {
        throw new UnauthorizedException('Invalid or already used invitation')
      }
      return this.startTokenFamily(tx, user.id, user.token_version)
    })
  }

  private generateTokens(user: {
    id: number
    phone: string
    company_id: number
    role: string
    token_version: number
  }) {
    const payload = {
      sub: user.id,
      phone: user.phone,
      cid: user.company_id,
      role: user.role,
      tv: user.token_version,
    }

    const access_token = this.jwtService.sign(payload, {
      secret: this.configsService.jwtSecret,
      expiresIn: '15m',
    })

    const refresh_token = this.jwtService.sign(
      { ...payload, jti: randomUUID() },
      {
        secret: this.configsService.jwtRefreshSecret,
        expiresIn: '7d',
      },
    )

    return { access_token, refresh_token }
  }

  private async issueTokens(user: {
    id: number
    phone: string
    company_id: number
    role: string
    token_version: number
  }) {
    // A fresh login starts a new single-device refresh-token family. Increment
    // the token version first so an older device's token is rejected as stale,
    // rather than being mistaken for a replay of the new session.
    return this.prisma.$transaction(tx =>
      this.startTokenFamily(tx, user.id, user.token_version),
    )
  }

  private async startTokenFamily(tx: Prisma.TransactionClient, id: number, version: number) {
    const claimed = await tx.users.updateMany({
      where: { id, status: 'active', token_version: version },
      data: { token_version: { increment: 1 }, refresh_token_hash: null },
    })
    if (claimed.count !== 1) throw new UnauthorizedException('Please sign in again')

    const current = await tx.users.findUniqueOrThrow({
      where: { id },
      select: { id: true, phone: true, company_id: true, role: true, token_version: true },
    })
    const tokens = this.generateTokens(current)
    await tx.users.update({
      where: { id },
      data: { refresh_token_hash: this.refreshTokenDigest(tokens.refresh_token) },
      select: { id: true },
    })
    return tokens
  }

  private refreshTokenDigest(token: string): string {
    return createHash('sha256').update(token).digest('hex')
  }

  private matchesRefreshHash(stored: string, incoming: string): boolean {
    const storedBytes = Buffer.from(stored, 'hex')
    const incomingBytes = Buffer.from(incoming, 'hex')
    return (
      storedBytes.length === 32 &&
      incomingBytes.length === 32 &&
      timingSafeEqual(storedBytes, incomingBytes)
    )
  }

  private assertCompanyAccess(company: {
    account_status: string
    subscription_status: string
    subscription_expires_at: Date | null
  }) {
    if (company.account_status === 'suspended') {
      throw new UnauthorizedException(
        'This workspace has been suspended. Please contact support.',
      )
    }
    if (
      ['active', 'trialing'].includes(company.subscription_status) &&
      company.subscription_expires_at &&
      company.subscription_expires_at < new Date()
    ) {
      throw new UnauthorizedException(
        'This workspace subscription has expired. Please renew to continue.',
      )
    }
  }
}
