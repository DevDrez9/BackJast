import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { getQueueToken } from '@nestjs/bull';
import * as bcrypt from 'bcrypt';
import * as speakeasy from 'speakeasy';

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn(),
  genSalt: jest.fn(),
}));

describe('AuthService', () => {
  let service: AuthService;
  let usersService: Partial<UsersService>;
  let jwtService: Partial<JwtService>;
  let notificationsService: Partial<NotificationsService>;

  beforeEach(async () => {
    usersService = {
      findByPhone: jest.fn(),
      findById: jest.fn(),
      findByEmail: jest.fn(),
      incrementFailedLogin: jest.fn(),
      resetFailedLogin: jest.fn(),
      updatePassword: jest.fn(),
    };

    jwtService = {
      sign: jest.fn().mockReturnValue('mockJwtToken'),
      verify: jest.fn(),
    };

    notificationsService = {
      enqueueEmail: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: StorageService, useValue: {} },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: getQueueToken('kyc'), useValue: { add: jest.fn() } },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('login', () => {
    it('should throw if user not found', async () => {
      (usersService.findByPhone as jest.Mock).mockResolvedValue(null);
      await expect(service.login({ phone: '123', password: 'pwd' })).rejects.toThrow('Credenciales inválidas');
    });

    it('should throw if account is locked', async () => {
      const lockedDate = new Date();
      lockedDate.setMinutes(lockedDate.getMinutes() + 10);
      (usersService.findByPhone as jest.Mock).mockResolvedValue({ lockedUntil: lockedDate });
      await expect(service.login({ phone: '123', password: 'pwd' })).rejects.toThrow('Cuenta bloqueada');
    });

    it('should increment failed logins on wrong password', async () => {
      const user = { id: 'u1', passwordHash: 'hash', failedLoginAttempts: 0 };
      (usersService.findByPhone as jest.Mock).mockResolvedValue(user);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      
      await expect(service.login({ phone: '123', password: 'wrong' })).rejects.toThrow('Credenciales inválidas');
      expect(usersService.incrementFailedLogin).toHaveBeenCalledWith('u1');
    });

    it('should return temp token if 2FA is enabled', async () => {
      const user = { id: 'u1', passwordHash: 'hash', failedLoginAttempts: 0, isTwoFactorEnabled: true, status: 'ACTIVE', deletedAt: null };
      (usersService.findByPhone as jest.Mock).mockResolvedValue(user);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const res: any = await service.login({ phone: '123', password: 'pwd' });
      expect(res.message).toBe('2FA required');
      expect(res.tempToken).toBe('mockJwtToken');
      expect(jwtService.sign).toHaveBeenCalledWith({ sub: 'u1', temp: true }, { expiresIn: '5m' });
    });
  });

  describe('login: cuentas no activas', () => {
    it.each(['BANNED', 'SUSPENDED'])('no emite token a una cuenta %s aunque la contraseña sea correcta', async (status) => {
      (usersService.findByPhone as jest.Mock).mockResolvedValue({ id: 'u1', passwordHash: 'hash', failedLoginAttempts: 0, status, deletedAt: null });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(service.login({ phone: '123', password: 'pwd' })).rejects.toThrow('Tu cuenta está suspendida o fue eliminada');
      expect(jwtService.sign).not.toHaveBeenCalled();
    });

    it('con contraseña incorrecta responde "Credenciales inválidas" (no revela el estado de la cuenta)', async () => {
      (usersService.findByPhone as jest.Mock).mockResolvedValue({ id: 'u1', passwordHash: 'hash', failedLoginAttempts: 0, status: 'BANNED' });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.login({ phone: '123', password: 'mala' })).rejects.toThrow('Credenciales inválidas');
    });
  });

  describe('2FA', () => {
    it('no regenera el secreto si el 2FA ya está activo', async () => {
      (usersService.findById as jest.Mock).mockResolvedValue({ id: 'u1', isTwoFactorEnabled: true });
      await expect(service.generate2faSecret('u1', 'a@b.com')).rejects.toThrow('El 2FA ya está activo');
    });

    it('disable2fa exige que el 2FA esté activo', async () => {
      (usersService.findById as jest.Mock).mockResolvedValue({ id: 'u1', isTwoFactorEnabled: false });
      await expect(service.disable2fa('u1', '123456')).rejects.toThrow('El 2FA no está activo');
    });
  });

  describe('forgotPassword', () => {
    it('should enqueue email and return success message', async () => {
      (usersService.findByEmail as jest.Mock).mockResolvedValue({ id: 'u1', email: 'test@test.com' });
      const res = await service.forgotPassword('test@test.com');
      
      expect(res.message).toContain('enlace de recuperación');
      expect(notificationsService.enqueueEmail).toHaveBeenCalledWith(
        'test@test.com',
        expect.any(String),
        expect.any(String),
        expect.any(String)
      );
    });
  });
});
