import { BuyerFinderProcessor } from './buyer-finder.processor'
import { BuyerFinderJobKind } from '../buyer-finder.constants'

describe('BuyerFinderProcessor manual feedback', () => {
  const before = process.env.BUYER_FINDER_ENABLED
  beforeEach(() => { process.env.BUYER_FINDER_ENABLED = 'true' })
  afterAll(() => {
    if (before === undefined) delete process.env.BUYER_FINDER_ENABLED
    else process.env.BUYER_FINDER_ENABLED = before
  })
  const setup = (manual = true) => {
    const ingestion = {
      startRun: jest.fn().mockResolvedValue({ id: 1 }),
      completeRun: jest.fn(), failRun: jest.fn(), discover: jest.fn(),
      scan: jest.fn().mockResolvedValue({ commentIds: [11], failedAccounts: 0 }),
    }
    const classifier = { classify: jest.fn().mockResolvedValue({ id: 1 }) }
    const queue = { add: jest.fn() }
    const job = {
      name: BuyerFinderJobKind.SCAN, id: manual ? 'buyer-finder-manual-123' : 'scheduled-123',
      data: {}, opts: { attempts: 3 }, attemptsMade: 0,
      updateProgress: jest.fn(), updateData: jest.fn(),
    }
    return { ingestion, classifier, queue, job,
      processor: new BuyerFinderProcessor(ingestion as any, classifier as any, queue as any) }
  }
  it('does not complete manual scans until qualification finishes', async () => {
    const s = setup()
    await s.processor.process(s.job as any)
    expect(s.job.updateProgress.mock.calls.map(call => call[0].stage)).toEqual(['discovering', 'scanning', 'qualifying'])
    expect(s.classifier.classify).toHaveBeenCalledWith(11)
    expect(s.ingestion.completeRun).toHaveBeenCalled()
    expect(s.queue.add).not.toHaveBeenCalled()
  })
  it('retains qualification IDs and retries failures instead of reporting success', async () => {
    const s = setup()
    s.classifier.classify.mockRejectedValue(new Error('private error'))
    await expect(s.processor.process(s.job as any)).rejects.toThrow('scan incomplete')
    expect(s.job.updateData).toHaveBeenCalledWith({ commentIds: [11] })
    expect(s.ingestion.completeRun).not.toHaveBeenCalled()
    expect(s.ingestion.failRun).toHaveBeenCalled()
  })
  it('keeps scheduled qualification on the existing queue', async () => {
    const s = setup(false)
    await s.processor.process(s.job as any)
    expect(s.classifier.classify).not.toHaveBeenCalled()
    expect(s.queue.add).toHaveBeenCalledWith(BuyerFinderJobKind.QUALIFY, { commentId: 11 }, expect.any(Object))
  })
})
