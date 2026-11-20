import { Test, TestingModule } from '@nestjs/testing';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

function makeSocket(overrides: Partial<any> = {}) {
  return {
    id: 'socket1',
    handshake: { auth: {}, headers: {}, address: '127.0.0.1' },
    data: {},
    join: jest.fn(),
    emit: jest.fn(),
    disconnect: jest.fn(),
    ...overrides,
  };
}

describe('ChatGateway', () => {
  let gateway: ChatGateway;
  let chatService: any;
  let jwtService: any;
  let prisma: any;
  let notifications: any;

  beforeEach(async () => {
    const chatServiceMock = { getSessionForUser: jest.fn(), saveMessage: jest.fn() };
    const jwtServiceMock = { verify: jest.fn() };
    const prismaMock = {
      user: { findUnique: jest.fn() },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      storeStaff: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const notificationsMock = { createNotification: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatGateway,
        { provide: ChatService, useValue: chatServiceMock },
        { provide: JwtService, useValue: jwtServiceMock },
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
      ],
    }).compile();

    gateway = module.get<ChatGateway>(ChatGateway);
    chatService = module.get<ChatService>(ChatService);
    jwtService = module.get<JwtService>(JwtService);
    prisma = module.get<PrismaService>(PrismaService);
    notifications = module.get<NotificationsService>(NotificationsService);

    (gateway as any).server = { to: jest.fn().mockReturnValue({ emit: jest.fn() }) };
  });

  afterEach(() => {
    clearInterval((gateway as any).cleanupTimer);
  });

  it('should be defined', () => {
    expect(gateway).toBeDefined();
  });

  describe('handleConnection', () => {
    it('desconecta si no se provee token', async () => {
      const client = makeSocket();

      await gateway.handleConnection(client as any);

      expect(client.disconnect).toHaveBeenCalled();
    });

    it('desconecta un token temporal de 2FA (no debe permitir operar el chat)', async () => {
      const client = makeSocket({ handshake: { auth: { token: 'temp-token' }, headers: {}, address: '1.1.1.1' } });
      jwtService.verify.mockReturnValue({ sub: 'user1', temp: true });

      await gateway.handleConnection(client as any);

      expect(client.disconnect).toHaveBeenCalled();
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('desconecta si la cuenta no está ACTIVE (p. ej. SUSPENDED)', async () => {
      const client = makeSocket({ handshake: { auth: { token: 'tok' }, headers: {}, address: '1.1.1.1' } });
      jwtService.verify.mockReturnValue({ sub: 'user1' });
      prisma.user.findUnique.mockResolvedValue({ id: 'user1', status: 'SUSPENDED' });

      await gateway.handleConnection(client as any);

      expect(client.disconnect).toHaveBeenCalled();
    });

    it('acepta la conexión de una cuenta ACTIVE con token válido', async () => {
      const client = makeSocket({ handshake: { auth: { token: 'tok' }, headers: {}, address: '1.1.1.1' } });
      jwtService.verify.mockReturnValue({ sub: 'user1' });
      prisma.user.findUnique.mockResolvedValue({ id: 'user1', status: 'ACTIVE' });

      await gateway.handleConnection(client as any);

      expect(client.disconnect).not.toHaveBeenCalled();
      expect((client.data as any).userId).toBe('user1');
    });

    it('rechaza tras superar el límite de conexiones por IP', async () => {
      jwtService.verify.mockReturnValue({ sub: 'user1' });
      prisma.user.findUnique.mockResolvedValue({ id: 'user1', status: 'ACTIVE' });

      const sameIpClients = Array.from({ length: 31 }, (_, i) =>
        makeSocket({ id: `s${i}`, handshake: { auth: { token: 'tok' }, headers: {}, address: '9.9.9.9' } }),
      );

      for (const client of sameIpClients) {
        await gateway.handleConnection(client as any);
      }

      expect(sameIpClients[sameIpClients.length - 1].disconnect).toHaveBeenCalled();
    });
  });

  describe('protección contra eventos antes de que termine la autenticación', () => {
    it('handleJoinChat no revienta ni sigue si client.data.user aún no está seteado', async () => {
      const client = makeSocket({ data: {} }); // handleConnection todavía no terminó

      await expect(
        gateway.handleJoinChat(client as any, { chatSessionId: 'session1' } as any),
      ).resolves.not.toThrow();

      expect(client.emit).toHaveBeenCalledWith('error', expect.any(String));
      expect(client.disconnect).toHaveBeenCalled();
      expect(chatService.getSessionForUser).not.toHaveBeenCalled();
    });

    it('handleSendMessage no revienta ni sigue si client.data.user aún no está seteado', async () => {
      const client = makeSocket({ data: {} });

      await expect(
        gateway.handleSendMessage(client as any, { chatSessionId: 'session1', content: 'hola' } as any),
      ).resolves.not.toThrow();

      expect(client.emit).toHaveBeenCalledWith('error', expect.any(String));
      expect(client.disconnect).toHaveBeenCalled();
      expect(chatService.saveMessage).not.toHaveBeenCalled();
    });
  });

  describe('getClientIp (rate limit de conexiones detrás de proxy)', () => {
    const originalTrustProxy = process.env.TRUST_PROXY;

    afterEach(() => {
      process.env.TRUST_PROXY = originalTrustProxy;
    });

    it('usa la IP directa del socket cuando TRUST_PROXY no está activado', () => {
      delete process.env.TRUST_PROXY;
      const client = makeSocket({
        handshake: { auth: {}, headers: { 'x-forwarded-for': '5.5.5.5' }, address: '10.0.0.1' },
      });

      expect((gateway as any).getClientIp(client)).toBe('10.0.0.1');
    });

    it('usa X-Forwarded-For cuando TRUST_PROXY=true (la IP que agregó nuestro proxy)', () => {
      process.env.TRUST_PROXY = 'true';
      const client = makeSocket({
        handshake: { auth: {}, headers: { 'x-forwarded-for': '5.5.5.5' }, address: '10.0.0.1' },
      });

      expect((gateway as any).getClientIp(client)).toBe('5.5.5.5');
    });

    it('un cliente no puede falsear su IP anteponiendo valores a X-Forwarded-For', () => {
      process.env.TRUST_PROXY = 'true';
      const client = makeSocket({
        // "1.1.1.1" lo inventó el cliente; "5.5.5.5" lo agregó nuestro proxy
        handshake: { auth: {}, headers: { 'x-forwarded-for': '1.1.1.1, 5.5.5.5' }, address: '10.0.0.1' },
      });

      expect((gateway as any).getClientIp(client)).toBe('5.5.5.5');
    });
  });

  describe('handleJoinChat', () => {
    it('une al room si el usuario tiene acceso a la sesión', async () => {
      const client = makeSocket({ data: { user: { sub: 'user1' } } });
      prisma.user.findUnique.mockResolvedValue({ id: 'user1', status: 'ACTIVE' });
      chatService.getSessionForUser.mockResolvedValue({ id: 'session1' });

      await gateway.handleJoinChat(client as any, { chatSessionId: 'session1' } as any);

      expect(client.join).toHaveBeenCalledWith('session1');
      expect(client.emit).not.toHaveBeenCalledWith('error', expect.anything());
    });

    it('emite error y no une al room si el usuario no tiene acceso', async () => {
      const client = makeSocket({ data: { user: { sub: 'user1' } } });
      chatService.getSessionForUser.mockRejectedValue(new Error('sin acceso'));
      prisma.user.findUnique.mockResolvedValue({ id: 'user1', status: 'ACTIVE' });

      await gateway.handleJoinChat(client as any, { chatSessionId: 'session1' } as any);

      expect(client.join).not.toHaveBeenCalled();
      expect(client.emit).toHaveBeenCalledWith('error', expect.any(String));
    });
  });

  describe('handleSendMessage', () => {
    it('emite el mensaje a la room y notifica si el destinatario no está conectado', async () => {
      const client = makeSocket({ data: { user: { sub: 'buyer-user' } } });
      prisma.user.findUnique.mockResolvedValue({ id: 'buyer-user', status: 'ACTIVE' });
      chatService.saveMessage.mockResolvedValue({
        message: { id: 'msg1', content: 'hola', flaggedByFilter: false },
        recipientUserId: 'seller-user',
        senderWasBanned: false,
      });

      await gateway.handleSendMessage(client as any, { chatSessionId: 'session1', content: 'hola' } as any);

      expect((gateway as any).server.to).toHaveBeenCalledWith('session1');
      expect(notifications.createNotification).toHaveBeenCalledWith(
        'seller-user', expect.any(String), expect.any(String), 'CHAT', expect.any(String),
      );
      expect(client.disconnect).not.toHaveBeenCalled();
    });

    it('no notifica si el destinatario ya está conectado', async () => {
      // Conectamos primero al destinatario para marcarlo "online"
      const recipientSocket = makeSocket({ id: 'recipient-socket', handshake: { auth: { token: 'tok2' }, headers: {}, address: '2.2.2.2' } });
      jwtService.verify.mockReturnValue({ sub: 'seller-user' });
      prisma.user.findUnique.mockResolvedValue({ id: 'seller-user', status: 'ACTIVE' });
      await gateway.handleConnection(recipientSocket as any);

      const senderClient = makeSocket({ data: { user: { sub: 'buyer-user' } } });
      prisma.user.findUnique.mockResolvedValue({ id: 'buyer-user', status: 'ACTIVE' });
      chatService.saveMessage.mockResolvedValue({
        message: { id: 'msg1', content: 'hola', flaggedByFilter: false },
        recipientUserId: 'seller-user',
        senderWasBanned: false,
      });

      await gateway.handleSendMessage(senderClient as any, { chatSessionId: 'session1', content: 'hola' } as any);

      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('desconecta al remitente si el envío disparó un baneo por 3 strikes', async () => {
      const client = makeSocket({ data: { user: { sub: 'buyer-user' } } });
      prisma.user.findUnique.mockResolvedValue({ id: 'buyer-user', status: 'ACTIVE' });
      chatService.saveMessage.mockResolvedValue({
        message: { id: 'msg1', content: '[MENSAJE OCULTO]', flaggedByFilter: true },
        recipientUserId: 'seller-user',
        senderWasBanned: true,
      });

      await gateway.handleSendMessage(client as any, { chatSessionId: 'session1', content: 'contenido malo' } as any);

      expect(client.disconnect).toHaveBeenCalled();
    });

    it('rechaza tras superar el límite de mensajes por usuario', async () => {
      const client = makeSocket({ data: { user: { sub: 'buyer-user' } } });
      prisma.user.findUnique.mockResolvedValue({ id: 'buyer-user', status: 'ACTIVE' });
      chatService.saveMessage.mockResolvedValue({
        message: { id: 'msg1', content: 'hola', flaggedByFilter: false },
        recipientUserId: 'seller-user',
        senderWasBanned: false,
      });

      for (let i = 0; i < 21; i++) {
        await gateway.handleSendMessage(client as any, { chatSessionId: 'session1', content: `msg ${i}` } as any);
      }

      expect(client.emit).toHaveBeenCalledWith('error', expect.stringContaining('rápido'));
      expect(chatService.saveMessage).toHaveBeenCalledTimes(20);
    });
  });
});
