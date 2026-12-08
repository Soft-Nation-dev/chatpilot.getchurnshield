import 'dotenv/config'

import express from 'express'
import { bullBoardAuthMiddleware } from '../src/utils/Middlewares/bull-board-auth.middleware'
import { ConnectionOptions, Queue } from 'bullmq'
import { createBullBoard } from '@bull-board/api'
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter'
import { ExpressAdapter } from '@bull-board/express'

const port = 3001

const connection = {
  url: process.env.REDIS_URL,
} as ConnectionOptions

const repliesQueue = new Queue('replies', { connection })
const remindersQueue = new Queue('reminders', { connection })

const serverAdapter = new ExpressAdapter()
serverAdapter.setBasePath('/admin/queues')

createBullBoard({
  queues: [new BullMQAdapter(repliesQueue), new BullMQAdapter(remindersQueue)],
  serverAdapter: serverAdapter,
})

const app = express()

app.use(bullBoardAuthMiddleware(
  process.env.BULL_BOARD_USER || '',
  process.env.BULL_BOARD_PASSWORD || '',
))

app.use('/admin/queues', serverAdapter.getRouter())

app.listen(port, () => {
  console.log(`Dashboard http://localhost:${port}/admin/queues`)
})
