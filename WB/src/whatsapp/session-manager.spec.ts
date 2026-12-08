import { isDirectWhatsAppChat, SessionManager } from './session-manager';

describe('isDirectWhatsAppChat', () => {
  it.each([
    '2348012345678@s.whatsapp.net',
    '123456789@lid',
  ])('accepts direct chats: %s', (jid) => {
    expect(isDirectWhatsAppChat(jid)).toBe(true);
  });

  it.each([
    '120363407444858383@g.us',
    'status@broadcast',
    'newsletter@newsletter',
    null,
    undefined,
  ])('rejects non-direct chats: %s', (jid) => {
    expect(isDirectWhatsAppChat(jid)).toBe(false);
  });
});

describe('SessionManager lifecycle safety', () => {
  it('deduplicates concurrent session creation for the same company', async () => {
    const manager = new SessionManager({} as any, {} as any)
    const session: any = { id: 'company-1', sock: {}, connectionStatus: 'open' }
    let resolveCreation: (value: any) => void
    const pending = new Promise(resolve => {
      resolveCreation = resolve
    })
    const createInternal = jest
      .spyOn(manager as any, 'createSessionInternal')
      .mockReturnValue(pending as any)

    const first = manager.createSession('company-1')
    const second = manager.createSession('company-1')
    expect(createInternal).toHaveBeenCalledTimes(1)

    resolveCreation!(session)
    await expect(Promise.all([first, second])).resolves.toEqual([session, session])
  })

  it('reuses an already active session', async () => {
    const manager = new SessionManager({} as any, {} as any)
    const session: any = { id: 'company-2', sock: {}, connectionStatus: 'open' }
    ;(manager as any).sessions.set('company-2', session)
    const createInternal = jest.spyOn(manager as any, 'createSessionInternal')

    await expect(manager.createSession('company-2')).resolves.toBe(session)
    expect(createInternal).not.toHaveBeenCalled()
  })

  it('flushes credentials and closes sockets without logging out on shutdown', async () => {
    const manager = new SessionManager({} as any, {} as any)
    const sock: any = { end: jest.fn() }
    const flushAuthState = jest.fn().mockResolvedValue(undefined)
    ;(manager as any).sessions.set('company-3', {
      id: 'company-3',
      sock,
      flushAuthState,
    })

    await manager.onModuleDestroy()

    expect(sock.end).toHaveBeenCalledWith(undefined)
    expect(flushAuthState).toHaveBeenCalledTimes(1)
    expect((manager as any).sessions.size).toBe(0)
  })
})

describe('SessionManager stale socket protection', () => {
  it('recognizes only the socket currently registered for a session', () => {
    const manager = new SessionManager({} as any, {} as any);
    const activeSocket = {};
    const staleSocket = {};
    (manager as any).sessions.set('company-stale', {
      id: 'company-stale',
      sock: activeSocket,
      connectionStatus: 'open',
    });

    expect((manager as any).isCurrentSocket('company-stale', activeSocket)).toBe(true);
    expect((manager as any).isCurrentSocket('company-stale', staleSocket)).toBe(false);
    expect((manager as any).isCurrentSocket('missing-session', activeSocket)).toBe(false);
  });
});

describe('SessionManager delivery receipts', () => {
  it('processes every supported outbound receipt and skips invalid updates', async () => {
    const manager = new SessionManager({} as any, {} as any);
    const hook = jest.spyOn(manager as any, 'sendUpdateMessageHookWithRetry').mockResolvedValue(true);
    await (manager as any).handleDeliveryReceipts('session-7', [
      { key: { id: 'one', fromMe: true }, update: { status: 3 } },
      { key: { id: 'two', fromMe: true }, update: { status: 4 } },
      { key: { id: 'incoming', fromMe: false }, update: { status: 4 } },
      { key: { fromMe: true }, update: { status: 3 } },
      { key: { id: 'unknown', fromMe: true }, update: { status: 99 } },
    ]);
    expect(hook).toHaveBeenCalledTimes(2);
    expect(hook).toHaveBeenNthCalledWith(1, expect.objectContaining({ sessionId: 'session-7', id: 'one', status: 'delivered' }));
    expect(hook).toHaveBeenNthCalledWith(2, expect.objectContaining({ sessionId: 'session-7', id: 'two', status: 'read' }));
    await (manager as any).handleDeliveryReceipts('session-7', []);
    expect(hook).toHaveBeenCalledTimes(2);
  });

  it('ignores connection updates from a superseded socket', async () => {
    const manager = new SessionManager({} as any, {} as any);
    const session = { id: 'company-4', sock: {}, connectionStatus: 'open' };
    (manager as any).sessions.set(session.id, session);
    const oldSocket = { end: jest.fn() };
    await (manager as any).handleConnectionUpdate(session.id, { connection: 'close' }, oldSocket);
    expect(session.connectionStatus).toBe('open');
    expect(oldSocket.end).not.toHaveBeenCalled();
    expect((manager as any).reconnectTimers.size).toBe(0);
  });
});

describe('SessionManager recovery safeguards', () => {
  it('preserves credentials when transient reconnect attempts are exhausted', async () => {
    const manager = new SessionManager({} as any, {} as any);
    const sock = { end: jest.fn() };
    const session = { id: 'recover', sock, connectionStatus: 'open' };
    (manager as any).sessions.set(session.id, session);
    (manager as any).reconnectionAttempts.set(session.id, 5);
    jest.spyOn(manager as any, 'notifyApiOfStatusChange').mockResolvedValue(undefined);
    const remove = jest.spyOn(manager, 'removeSessionById');
    await (manager as any).handleConnectionUpdate(session.id, { connection: 'close' }, sock);
    expect(remove).not.toHaveBeenCalled();
    expect((manager as any).sessions.get(session.id)).toBe(session);
    expect((manager as any).reconnectTimers.size).toBe(0);
  });

  it('ignores events and rejects new sessions during shutdown', async () => {
    const manager = new SessionManager({} as any, {} as any);
    const sock = { end: jest.fn() };
    (manager as any).sessions.set('shutdown', { id: 'shutdown', sock });
    await manager.onModuleDestroy();
    await (manager as any).handleConnectionUpdate('shutdown', { connection: 'close' }, sock);
    expect((manager as any).reconnectTimers.size).toBe(0);
    await expect(manager.createSession('new')).rejects.toThrow('shutting down');
  });
});
