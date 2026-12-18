import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: Partial<AuthService>;

  beforeEach(async () => {
    authService = {
      saveCiIfOptional: jest.fn().mockResolvedValue(false),
      login: jest.fn().mockResolvedValue({ accessToken: 'mockToken' }),
      forgotPassword: jest.fn().mockResolvedValue({ message: 'Sent' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: authService },
      ],
    })
    .overrideGuard(JwtAuthGuard)
    .useValue({ canActivate: () => true })
    .overrideGuard(RolesGuard)
    .useValue({ canActivate: () => true })
    .compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should call login on auth service', async () => {
    const loginDto = { phone: '123', password: 'pwd' };
    const res = await controller.login(loginDto);
    expect(authService.login).toHaveBeenCalledWith(loginDto);
    expect(res).toEqual({ accessToken: 'mockToken' });
  });

  it('should call forgotPassword on auth service', async () => {
    const res = await controller.forgotPassword({ email: 'test@test.com' });
    expect(authService.forgotPassword).toHaveBeenCalledWith('test@test.com');
    expect(res).toEqual({ message: 'Sent' });
  });

  it('stores the private KYC reference and queues OCR without returning the reference', async () => {
    const ref = 'private://kyc/one.webp';
    const file = { buffer: Buffer.from('image') } as Express.Multer.File;
    authService.uploadKycToStorage = jest.fn().mockResolvedValue(ref);
    authService.updateUserKyc = jest.fn();
    authService.enqueueKycVerify = jest.fn();

    await expect(controller.uploadKyc(file, '1234567', { userId: 'u1' })).resolves.toEqual({
      message: 'KYC en proceso de verificación (Pendiente)',
      userId: 'u1',
    });
    expect(authService.updateUserKyc).toHaveBeenCalledWith('u1', ref, '1234567');
    expect(authService.enqueueKycVerify).toHaveBeenCalledWith('u1', '1234567', file.buffer);
  });
});
