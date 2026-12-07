import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

@Injectable()
export class InternalServiceGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const configured = process.env.chatPilot_API_KEY;
    const supplied = context.switchToHttp().getRequest().headers?.['chatpilot-api-key'];
    if (typeof supplied !== 'string' || !configured) throw new UnauthorizedException('Invalid internal service credentials');
    const expected = Buffer.from(configured);
    const actual = Buffer.from(supplied);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new UnauthorizedException('Invalid internal service credentials');
    }
    return true;
  }
}
