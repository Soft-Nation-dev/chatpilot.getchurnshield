import { Controller, Post, Body, UseGuards } from '@nestjs/common'
import { ReplyService } from './services/reply.service'
import { ApiBody, ApiHeader } from '@nestjs/swagger'
import { AdminSecretGuard } from 'src/admin/admin-secret.guard'

@ApiHeader({
  name: 'x-admin-secret',
  description: 'Administrative credential required for maintenance operations',
  required: true,
})
@UseGuards(AdminSecretGuard)
@Controller('background-tasks')
export class BackgroundTasksController {
  constructor(private readonly replyService: ReplyService) {}

  @Post('reply')
  @ApiBody({
    description: 'The webhook data in JSON format',
    schema: {
      type: 'object',
      properties: { clientId: { type: 'number', default: 2 } },
    },
  })
  async createTask(@Body() taskData: { clientId: number }) {
    await this.replyService.addReplyTask(taskData)
    return { message: 'Task queued successfully!' }
  }

  // This operation removes active jobs, so it must never be triggered by GET.
  @Post('remove-stale-jobs')
  async removeStaleJobs() {
    return await this.replyService.findStuckJobs()
  }
}
