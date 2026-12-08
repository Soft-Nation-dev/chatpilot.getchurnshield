import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { SessionManager } from './session-manager';
import { WhatsappService } from './whatsapp.service';

describe('WhatsappService', () => {
  let service: WhatsappService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WhatsappService,
        { provide: PrismaService, useValue: {} },
        { provide: SessionManager, useValue: {} },
      ],
    }).compile();

    service = module.get<WhatsappService>(WhatsappService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
  it('reconnects without logging out or deleting persisted auth state', async () => {
    const session = { id: 'test-session' };
    const manager = {
      getSession: jest.fn().mockReturnValue({}),
      getSessionStatus: jest.fn().mockReturnValue({ isActive: false }),
      removeSessionById: jest.fn(),
      createSession: jest.fn().mockResolvedValue(session),
    };
    const gateway = new WhatsappService({} as any, manager as any);
    await expect(gateway.connect('test-session')).resolves.toBe(session);
    expect(manager.createSession).toHaveBeenCalledWith('test-session', undefined, undefined);
    expect(manager.removeSessionById).not.toHaveBeenCalled();
  });
});
