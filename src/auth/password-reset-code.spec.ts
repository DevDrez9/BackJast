import { plainToInstance } from 'class-transformer';
import { RegisterDto } from './dto/register.dto';
import { ForgotPasswordDto, ResetPasswordDto } from './dto/password-recovery.dto';
import { UsersService } from '../users/users.service';
import { UnauthorizedException, BadRequestException } from '@nestjs/common';
import { AuthService, RESET_CODE_INVALID, RESET_CODE_TOO_MANY } from './auth.service';
import { hashVerificationCode } from '../common/utils/verification-code.util';

describe('AuthService — restablecer contraseña con código de 6 dígitos', () => {
  let users: any;
  let jwt: any;
  let notifications: any;
  let prisma: any;
  let cache: any;
  let service: AuthService;

  beforeEach(() => {
    users = { findByEmail: jest.fn().mockResolvedValue({ id: 'u1', email: 'a@b.com', deletedAt: null }), updatePassword: jest.fn() };
    jwt = { sign: jest.fn().mockReturnValue('jwt-reset'), verify: jest.fn() };
    notifications = { enqueueEmail: jest.fn() };
    prisma = {
      passwordResetCode: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn(),
      },
      user: { update: jest.fn() },
      $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
    };
    cache = { del: jest.fn() };
    service = new AuthService(users, jwt, {} as any, notifications, { add: jest.fn() } as any, prisma, cache);
  });

  it('normaliza el correo en registro y recuperacion', () => {
    const input = { email: ' Andres@Gmail.COM ' };
    expect(plainToInstance(RegisterDto, input).email).toBe('andres@gmail.com');
    expect(plainToInstance(ForgotPasswordDto, input).email).toBe('andres@gmail.com');
    expect(plainToInstance(ResetPasswordDto, input).email).toBe('andres@gmail.com');
  });

  it('encola el correo de recuperacion para la direccion guardada con mayusculas', async () => {
    prisma.user.findUnique = jest.fn().mockResolvedValue(null);
    prisma.user.findFirst = jest.fn().mockResolvedValue({ id: 'u1', email: 'Andres@gmail.com' });
    const realUsers = new UsersService(prisma, {} as any);
    users.findByEmail = realUsers.findByEmail.bind(realUsers);
    await service.forgotPassword(' ANDRES@gmail.com ');
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'andres@gmail.com' } });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'andres@gmail.com', mode: 'insensitive' }, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    expect(notifications.enqueueEmail.mock.calls[0][0]).toBe('Andres@gmail.com');
  });

  const record = (over: any = {}) => ({
    id: 'c1',
    userId: 'u1',
    codeHash: hashVerificationCode('password-reset', 'c1', '654321'),
    attempts: 0,
    expiresAt: new Date(Date.now() + 60_000),
    usedAt: null,
    ...over,
  });

  it('forgot-password manda en el mismo correo el código y el enlace, y anula códigos anteriores', async () => {
    await service.forgotPassword('a@b.com');
    expect(prisma.passwordResetCode.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', usedAt: null }, data: { usedAt: expect.any(Date) } });
    const { id, codeHash } = prisma.passwordResetCode.create.mock.calls[0][0].data;
    const text: string = notifications.enqueueEmail.mock.calls[0][2];
    const code = text.match(/: (\d{6})/)![1];
    expect(codeHash).toBe(hashVerificationCode('password-reset', id, code));
    expect(text).toContain('/reset-password?token=jwt-reset');
  });

  it('código correcto: cambia la contraseña, lo marca usado y cierra las sesiones', async () => {
    prisma.passwordResetCode.findFirst.mockResolvedValue(record());
    const res = await service.resetPassword(undefined, 'Nueva123!', 'a@b.com', '654321');
    expect(res.message).toBe('Contraseña actualizada exitosamente');
    expect(users.updatePassword).toHaveBeenCalledWith('u1', 'Nueva123!');
    expect(prisma.passwordResetCode.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', usedAt: null }, data: { usedAt: expect.any(Date) } });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { tokensValidAfter: expect.any(Date) } });
    expect(cache.del).toHaveBeenCalledWith('user_session_u1');
  });

  it('código incorrecto: suma intento y no cambia la contraseña', async () => {
    prisma.passwordResetCode.findFirst.mockResolvedValue(record());
    await expect(service.resetPassword(undefined, 'Nueva123!', 'a@b.com', '111111')).rejects.toThrow(RESET_CODE_INVALID);
    expect(prisma.passwordResetCode.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', attempts: { lt: 5 } }, data: { attempts: { increment: 1 } } });
    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('vencido, sin código o con 5 intentos: 401', async () => {
    prisma.passwordResetCode.findFirst.mockResolvedValue(record({ expiresAt: new Date(Date.now() - 1) }));
    await expect(service.resetPassword(undefined, 'Nueva123!', 'a@b.com', '654321')).rejects.toThrow(UnauthorizedException);
    prisma.passwordResetCode.findFirst.mockResolvedValue(null);
    await expect(service.resetPassword(undefined, 'Nueva123!', 'a@b.com', '654321')).rejects.toThrow(RESET_CODE_INVALID);
    prisma.passwordResetCode.findFirst.mockResolvedValue(record({ attempts: 5 }));
    await expect(service.resetPassword(undefined, 'Nueva123!', 'a@b.com', '654321')).rejects.toThrow(RESET_CODE_TOO_MANY);
  });

  it('correo inexistente: mismo 401 (sin enumerar usuarios)', async () => {
    users.findByEmail.mockResolvedValue(null);
    await expect(service.resetPassword(undefined, 'Nueva123!', 'x@y.com', '654321')).rejects.toThrow(RESET_CODE_INVALID);
  });

  it('el enlace (token) sigue funcionando igual y también cierra sesiones', async () => {
    jwt.verify.mockReturnValue({ sub: 'u1', reset: true });
    await service.resetPassword('tok', 'Nueva123!');
    expect(users.updatePassword).toHaveBeenCalledWith('u1', 'Nueva123!');
    expect(prisma.user.update).toHaveBeenCalled();
    jwt.verify.mockReturnValue({ sub: 'u1' });
    await expect(service.resetPassword('tok', 'Nueva123!')).rejects.toThrow('Token inválido o expirado');
  });

  it('sin token ni correo/código: 400', async () => {
    await expect(service.resetPassword(undefined, 'Nueva123!')).rejects.toThrow(BadRequestException);
  });
});
