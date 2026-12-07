import { Controller, Get, UseGuards } from '@nestjs/common'
import { AppService } from './app.service'
import { AdminSecretGuard } from './admin/admin-secret.guard'

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  async getHello(): Promise<any> {
    return await this.appService.getHello()
  }

  // Keep the diagnostic endpoint available to operators without exposing a
  // public route that can be used to generate arbitrary production errors.
  @UseGuards(AdminSecretGuard)
  @Get('/debug-sentry')
  getError() {
    throw new Error('Sentry diagnostic requested by administrator')
  }
}
