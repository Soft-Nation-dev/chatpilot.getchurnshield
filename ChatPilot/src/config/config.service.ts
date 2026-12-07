import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'

@Injectable()
export class ConfigsService {
  constructor(private configService: ConfigService) {}
  get app_port(): number {
    const port = this.configService.get<string>('App.port')
    if (port === undefined) {
      throw new Error('App.port is not defined')
    }
    return parseInt(port)
  }

  get app_env(): any {
    const env = this.configService.get<string>('App.env')
    if (env === undefined) {
      throw new Error('App.env is not defined')
    }
    return env
  }

  get chatPilotApiKey(): string {
    const key = this.configService.get<string>('App.chatPilotApiKey')
    if (key === undefined) {
      throw new Error('App.chatPilotApiKey is not defined')
    }
    return key
  }
  getRedisUrl(): string {
    const redisUrl = this.configService.get<string>('App.redisUrl')
    if (redisUrl === undefined) {
      throw new Error('App.redisUrl  is not defined')
    }
    return redisUrl
  }
  getRedisPort(): number {
    const redisPort = Number(this.configService.get<string>('App.redisPort'))
    if (redisPort === undefined) {
      throw new Error('App.redisPort  is not defined')
    }
    return redisPort
  }

  get geminiApiKey(): string {
    const geminiApiKey = this.configService.get<string>('App.geminiApiKey')
    if (geminiApiKey === undefined) {
      throw new Error('App.geminiApiKey  is not defined')
    }
    return geminiApiKey
  }
  get sentryUrl(): string {
    const sentryUrl = this.configService.get<string>('App.sentry')
    if (sentryUrl === undefined) {
      throw new Error('App.sentry is not defined')
    }
    return sentryUrl
  }
  get Db_url(): string {
    const dbUrl = this.configService.get<string>('Db.url')
    if (dbUrl === undefined) {
      throw new Error('Db.url is not defined')
    }
    return dbUrl
  }

  get jwtSecret(): string {
    const secret = this.configService.get<string>('App.jwtSecret')
    if (secret === undefined) {
      throw new Error('App.jwtSecret is not defined')
    }
    return secret
  }

  get jwtRefreshSecret(): string {
    const secret = this.configService.get<string>('App.jwtRefreshSecret')
    if (secret === undefined) {
      throw new Error('App.jwtRefreshSecret is not defined')
    }
    return secret
  }

  get otpHashSecret(): string {
    const secret = this.configService.get<string>('App.otpHashSecret')
    if (!secret || secret.length < 32) {
      throw new Error('OTP_HASH_SECRET must contain at least 32 characters')
    }
    return secret
  }

  get otpDeliveryCompanyId(): number {
    const id = Number(this.configService.get<number>('App.otpDeliveryCompanyId'))
    return Number.isSafeInteger(id) && id > 0 ? id : 1
  }

  get wbBaseUrl(): string {
    const url = this.configService.get<string>('App.wbBaseUrl')
    if (url === undefined) {
      throw new Error('App.wbBaseUrl (WB_BASE_URL) is not defined')
    }
    return url
  }
}
