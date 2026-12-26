import { BadRequestException, ConflictException, HttpException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { ContactChangeService, MSG } from './contact-change.service';
import { hashVerificationCode } from '../../common/utils/verification-code.util';

jest.mock('bcrypt', () => ({ compare: jest.fn() }));

describe('ContactChangeService (cambio de celular)', () => {
  let prisma: any;
  let users: any;
  let auth: any;
  let notifications: any;
  let cache: any;
  let realtime: any;
  let service: ContactChangeService;
  const user = { id: 'u1', email: 'viejo@mail.com', phone: '+59170000001', passwordHash: 'h', roles: ['BUYER'], deletedAt: null };

  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user), findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
      contactChangeRequest: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn(),
      },
    };
    prisma.$transaction = jest.fn((arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma)));
    users = { getMe: jest.fn().mockResolvedValue({ id: 'u1', email: 'nuevo@mail.com' }) };
    auth = { issueSession: jest.fn().mockReturnValue({ accessToken: 'nuevo-token' }) };
    notifications = { enqueueEmail: jest.fn().mockResolvedValue(undefined) };
    cache = { del: jest.fn() };
    realtime = { disconnectUser: jest.fn() };
    service = new ContactChangeService(prisma, users, auth, notifications, cache, realtime);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
  });

  it('cancela solo solicitudes pendientes propias',async()=>{
    expect(await service.cancel('u1')).toEqual({cancelled:true});
    expect(prisma.contactChangeRequest.updateMany).toHaveBeenCalledWith({where:{userId:'u1',confirmedAt:null,cancelledAt:null},data:{cancelledAt:expect.any(Date)}});
  });
  describe('request', () => {
    it('el correo no se puede cambiar', async () => {
      await expect(service.request('u1', { email: 'nuevo@mail.com', currentPassword: 'x' })).rejects.toThrow(MSG.emailLocked);
      await expect(service.request('u1', { email: 'a@b.com', phone: '+59171111111', currentPassword: 'x' })).rejects.toThrow(MSG.emailLocked);
      expect(prisma.contactChangeRequest.create).not.toHaveBeenCalled();
      expect(notifications.enqueueEmail).not.toHaveBeenCalled();
    });

    it('exige el celular', async () => {
      await expect(service.request('u1', { currentPassword: 'x' } as any)).rejects.toThrow(MSG.oneField);
    });

    it('401 si la contraseña actual no es correcta', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      await expect(service.request('u1', { phone: '+59171111111', currentPassword: 'mala' })).rejects.toThrow(UnauthorizedException);
      expect(prisma.contactChangeRequest.create).not.toHaveBeenCalled();
    });

    it('409 si el celular ya está en uso', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'otro' });
      await expect(service.request('u1', { phone: '+59171111111', currentPassword: 'x' })).rejects.toThrow(MSG.phoneTaken);
    });

    it('400 si es igual al actual', async () => {
      await expect(service.request('u1', { phone: '+59170000001', currentPassword: 'x' })).rejects.toThrow(MSG.samePhone);
    });

    it('429 con 3 solicitudes en la última hora', async () => {
      prisma.contactChangeRequest.count.mockResolvedValue(3);
      await expect(service.request('u1', { phone: '+59171111111', currentPassword: 'x' })).rejects.toThrow(HttpException);
    });

    it('anula la anterior, guarda solo el hash y envía el código al correo de la cuenta', async () => {
      const res = await service.request('u1', { phone: '+59171111111', currentPassword: 'x' });
      expect(res.channel).toBe('EMAIL');
      expect(res.sentTo).toBe('vi***@mail.com');
      expect(prisma.contactChangeRequest.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1', confirmedAt: null, cancelledAt: null },
        data: { cancelledAt: expect.any(Date) },
      });
      const data = prisma.contactChangeRequest.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ id: res.changeId, userId: 'u1', newPhone: '+59171111111' });
      expect(data.codeHash).toMatch(/^[0-9a-f]{64}$/);
      const [to, , text] = notifications.enqueueEmail.mock.calls[0];
      expect(to).toBe('viejo@mail.com');
      const code = text.match(/es: (\d{6})/)[1];
      expect(data.codeHash).toBe(hashVerificationCode('contact-change', res.changeId, code));
      expect(res.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
    });
  });

  describe('confirm', () => {
    const pending = (over: any = {}) => ({
      id: 'r1',
      userId: 'u1',
      newEmail: null,
      newPhone: '+59171111111',
      codeHash: hashVerificationCode('contact-change', 'r1', '123456'),
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      confirmedAt: null,
      cancelledAt: null,
      ...over,
    });

    it('404 si la solicitud es de otro usuario', async () => {
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending({ userId: 'otro' }));
      await expect(service.confirm('u1', 'r1', '123456')).rejects.toThrow(NotFoundException);
    });

    it('una solicitud de correo pendiente de antes ya no se aplica', async () => {
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending({ newEmail: 'nuevo@mail.com', newPhone: null }));
      await expect(service.confirm('u1', 'r1', '123456')).rejects.toThrow(MSG.emailLocked);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('código incorrecto suma un intento (atómico) y no cambia nada', async () => {
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending());
      await expect(service.confirm('u1', 'r1', '000000')).rejects.toThrow(MSG.wrongCode);
      expect(prisma.contactChangeRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'r1', attempts: { lt: 5 } },
        data: { attempts: { increment: 1 } },
      });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('vencido, sin intentos o ya usado: 400', async () => {
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending({ expiresAt: new Date(Date.now() - 1) }));
      await expect(service.confirm('u1', 'r1', '123456')).rejects.toThrow(MSG.expired);
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending({ attempts: 5 }));
      await expect(service.confirm('u1', 'r1', '123456')).rejects.toThrow(MSG.maxAttempts);
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending({ confirmedAt: new Date() }));
      await expect(service.confirm('u1', 'r1', '123456')).rejects.toThrow(BadRequestException);
    });

    it('código correcto: cambia el celular, revoca sesiones y devuelve el perfil con token nuevo', async () => {
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending());
      prisma.user.update.mockResolvedValue({ ...user, phone: '+59171111111' });
      const res = await service.confirm('u1', 'r1', '123456');
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { phone: '+59171111111', tokensValidAfter: expect.any(Date) },
      });
      expect(cache.del).toHaveBeenCalledWith('user_session_u1');
      expect(realtime.disconnectUser).toHaveBeenCalledWith('u1');
      expect(auth.issueSession).toHaveBeenCalled();
      expect(res).toMatchObject({ id: 'u1', accessToken: 'nuevo-token' });
      // Aviso de seguridad al correo de la cuenta
      expect(notifications.enqueueEmail.mock.calls[0][0]).toBe('viejo@mail.com');
    });

    it('si otro usuario tomó el celular entre medio: 409', async () => {
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending());
      prisma.user.update.mockRejectedValue({ code: 'P2002' });
      await expect(service.confirm('u1', 'r1', '123456')).rejects.toThrow(ConflictException);
    });

    it('dos confirmaciones simultáneas: solo una aplica', async () => {
      prisma.contactChangeRequest.findUnique.mockResolvedValue(pending());
      prisma.contactChangeRequest.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.confirm('u1', 'r1', '123456')).rejects.toThrow(MSG.notPending);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
});
