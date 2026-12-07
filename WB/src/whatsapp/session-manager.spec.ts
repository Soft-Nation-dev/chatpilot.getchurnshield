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
