import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { timingSafeEqual } from 'node:crypto'
import { ConfigsService } from 'src/config/config.service'

@Injectable()
export class InternalServiceAuthGuard implements CanActivate {
  constructor(private readonly configsService: ConfigsService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest()
    const supplied = String(request.headers?.['chatpilot-api-key'] || '')
    let configured: string | undefined
    try { configured = this.configsService.chatPilotApiKey } catch {
      throw new UnauthorizedException('Invalid internal service credentials')
    }
    const suppliedBuffer = Buffer.from(supplied)
    const configuredBuffer = Buffer.from(configured || '')
    const valid =
      configuredBuffer.length > 0 &&
      suppliedBuffer.length === configuredBuffer.length &&
      timingSafeEqual(suppliedBuffer, configuredBuffer)

    if (!valid) {
      throw new UnauthorizedException('Invalid internal service credentials')
    }

    return true
  }
}
