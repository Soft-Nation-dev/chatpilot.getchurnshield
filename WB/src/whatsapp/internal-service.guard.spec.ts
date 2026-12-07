import { InternalServiceGuard } from './internal-service.guard';

describe('WB internal authentication', () => {
  const guard = new InternalServiceGuard();
  const previous = process.env.chatPilot_API_KEY;
  const context = (key?: string) => ({
    switchToHttp: () => ({ getRequest: () => ({ headers: { 'chatpilot-api-key': key } }) }),
  }) as any;
  beforeEach(() => { process.env.chatPilot_API_KEY = 'unit-test-key'; });
  afterEach(() => {
    if (previous === undefined) delete process.env.chatPilot_API_KEY;
    else process.env.chatPilot_API_KEY = previous;
  });
  it('accepts the configured key', () => {
    expect(guard.canActivate(context('unit-test-key'))).toBe(true);
  });
  it.each([undefined, '', 'incorrect-key'])('rejects an invalid credential', key => {
    expect(() => guard.canActivate(context(key))).toThrow('Invalid internal service credentials');
  });
  it('fails closed when no key is configured', () => {
    delete process.env.chatPilot_API_KEY;
    expect(() => guard.canActivate(context())).toThrow('Invalid internal service credentials');
  });
});
