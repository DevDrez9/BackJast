import { ValidationPipe } from '@nestjs/common';
import { RegisterDto } from './dto/register.dto';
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
      createUser: jest.fn().mockResolvedValue({ id: 'u1', email: 'test@test.com', roles: ['BUYER'] }),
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

  describe('register: consentimientos', () => {
    const registration = { email: 'test@test.com', phone: '+59170000002', password: 'Password123!' };
    const explicit = { acceptTerms: true, acceptPrivacy: true };

    it('normaliza y acepta un celular boliviano que empieza con 5 en el registro', async () => {
      const pipe = new ValidationPipe({ transform: true });
      const dto = await pipe.transform(
        { ...registration, ...explicit, phone: '51234567' },
        { type: 'body', metatype: RegisterDto },
      );
      expect(dto.phone).toBe('+59151234567');
    });

    it.each([{}, { imageUseConsent: true }])('registra solo los documentos para el cliente legacy con %j', async (options) => {
      await service.register({ ...registration, ...options });
      expect(usersService.createUser).toHaveBeenCalledWith(
        expect.objectContaining({
          consents: { createMany: { data: [
            { type: 'TERMS', version: '1.1', granted: true, source: 'register_legacy' },
            { type: 'PRIVACY', version: '1.0', granted: true, source: 'register_legacy' },
          ] } },
        }),
        undefined,
      );
    });

    it.each([
      [{ acceptTerms: false }, 'Debes aceptar los términos y condiciones'],
      [{ acceptPrivacy: false }, 'Debes aceptar la política de privacidad'],
    ] as const)('rechaza el registro con %j', async (options, message) => {
      await expect(service.register({ ...registration, ...options })).rejects.toMatchObject({
        status: 400,
        message,
      });
      expect(usersService.createUser).not.toHaveBeenCalled();
    });

    it.each([{}, { imageUseConsent: false }])('registra la cláusula 7 junto con ambos documentos para %j', async (options) => {
      const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
      const dto = await pipe.transform({ ...registration, ...explicit, ...options }, { type: 'body', metatype: RegisterDto });
      const ip = '192.0.2.1';
      await service.register(dto, { ip, userAgent: 'a'.repeat(301) });

      const [{ consents }] = (usersService.createUser as jest.Mock).mock.calls[0];
      const metadata = { granted: true, source: 'register', ip, userAgent: 'a'.repeat(300) };
      expect(consents.createMany.data).toEqual([
        { ...metadata, type: 'TERMS', version: '1.1' },
        { ...metadata, type: 'PRIVACY', version: '1.0' },
        { ...metadata, type: 'IMAGE_USE', version: '1.1' },
      ]);
    });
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
    it('solo envía al correo registrado si coincide el celular normalizado', async()=>{
      (usersService.findByEmail as jest.Mock).mockResolvedValue({id:'u1',email:'cuenta@mail.com',phone:'70000001'});
      const wrong=await service.forgotPassword('cuenta@mail.com','70000002');
      expect(notificationsService.enqueueEmail).not.toHaveBeenCalled();
      expect(await service.forgotPassword('cuenta@mail.com','+591 70000001')).toEqual(wrong);
      expect(notificationsService.enqueueEmail).toHaveBeenCalledWith('cuenta@mail.com',expect.any(String),expect.any(String),expect.any(String));
    });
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
