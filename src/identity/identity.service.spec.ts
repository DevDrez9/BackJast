import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import type { Job } from 'bull';
import { IdentityProcessor } from './identity.processor';
import { IdentityService, ciHashOf } from './identity.service';
import { decide, ageAt } from './identity-provider';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { encryptDeterministic } from '../utils/encryption.util';

process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || 'test-secret';

describe('decisión por umbrales', () => {
  it('aprueba con rostro y prueba de vida altos, revisión manual en la zona gris, rechaza lo bajo', () => {
    expect(decide(0.95, 0.97)).toBe('APPROVED');
    expect(decide(0.85, 0.95)).toBe('MANUAL_REVIEW');
    expect(decide(0.5, 0.95)).toBe('REJECTED');
    expect(decide(null, 0.99)).toBe('MANUAL_REVIEW');
  });
  it('edad', () => {
    expect(ageAt(new Date('2009-10-14'), new Date('2027-10-13'))).toBe(17);
    expect(ageAt(new Date('2009-10-13'), new Date('2027-10-13'))).toBe(18);
  });
});

describe('IdentityService', () => {
  let service: IdentityService;
  let prisma: any;
  let queue: any;
  let storage: any;

  beforeEach(async () => {
    prisma = {
      identityVerification: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'v1', status: 'PENDING', ...data })),
        update: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'v1', status: 'PENDING', ...data })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    };
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    queue = { add: jest.fn().mockResolvedValue({}) };
    storage = { uploadFile: jest.fn().mockResolvedValue('http://storage/identity/x.jpg'), deleteFile: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        IdentityService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: storage },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: getQueueToken('identity'), useValue: queue },
      ],
    }).compile();
    service = module.get(IdentityService);
  });

  it('exige consentimiento y guarda el CI cifrado + su HMAC (no el número en claro)', async () => {
    await expect(service.start('u1', 'RIDER', '1234567', false)).rejects.toThrow('Debes aceptar');
    const res: any = await service.start('u1', 'RIDER', '1234567', true);
    const data = prisma.identityVerification.create.mock.calls[0][0].data;
    expect(data.ciNumberEnc).not.toContain('1234567');
    expect(data.ciHash).toBe(ciHashOf('1234567'));
    expect(data.livenessChallenge).toMatch(/código \d{4}/);
    expect(res.ciNumberEnc).toBeUndefined();
    expect(res.ciHash).toBeUndefined();
  });

  it('un CI ya verificado en otra cuenta: 409', async () => {
    prisma.identityVerification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'otra', userId: 'u2' });
    await expect(service.start('u1', 'RIDER', '1234567', true)).rejects.toThrow('Este carnet ya está verificado en otra cuenta');
  });

  it('vendedor con KYC aprobado antes del módulo: no se le pide nada', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue({ kycStatus: 'APPROVED' });
    prisma.identityVerification.findFirst
      .mockResolvedValueOnce(null) // aún no migrado
      .mockResolvedValueOnce({ id: 'legacy', status: 'APPROVED', isLegacy: true, ciFrontUrl: null, ciBackUrl: null, selfieUrl: null });
    const res: any = await service.start('u1', 'SELLER', '1234567', true);
    expect(res.message).toBe('Tu identidad ya está verificada');
    expect(prisma.identityVerification.create).not.toHaveBeenCalled();
  });

  it('migra como LEGACY aprobados a los vendedores con KYC aprobado', async () => {
    prisma.sellerProfile.findMany.mockResolvedValueOnce([{ userId: 'u9', kycCiNumber: encryptDeterministic('7654321'), kycPhotoUrl: 'http://x' }]).mockResolvedValue([]);
    await service.backfillLegacySellers(1);
    expect(prisma.identityVerification.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ userId: 'u9', status: 'APPROVED', isLegacy: true, ciHash: ciHashOf('7654321') }),
    );
  });

  it('enviar exige las tres fotos', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', userId: 'u1', status: 'PENDING', ciFrontUrl: 'a', ciBackUrl: null, selfieUrl: 'c' });
    await expect(service.submit('u1', 'v1')).rejects.toThrow('Faltan fotos');
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', userId: 'u1', status: 'PENDING', ciFrontUrl: 'a', ciBackUrl: 'b', selfieUrl: 'c' });
    await service.submit('u1', 'v1');
    expect(queue.add).toHaveBeenCalledWith('verify', { verificationId: 'v1' }, expect.any(Object));
  });

  it('proveedor MANUAL: queda en revisión del admin', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', status: 'PROCESSING', purpose: 'RIDER', attempts: 1, ciNumberEnc: encryptDeterministic('1234567'), ciFrontUrl: 'a', ciBackUrl: 'b', selfieUrl: 'c' });
    await service.runVerification('v1');
    expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith({ where: { id: 'v1', status: 'PROCESSING' }, data: expect.objectContaining({ status: 'MANUAL_REVIEW' }) });
  });

  it('DIDIT omite el gesto y compara el número base del carnet', async () => {
    const check = jest.fn().mockResolvedValue({
      decision: 'APPROVED', ocr: { ciNumber: '1234567-2C' }, raw: { document_type: 'ID_CARD' },
    });
    Object.defineProperty(service, 'provider', { value: { name: 'DIDIT', check } });
    await service.start('u1', 'RIDER', '1234567-1B', true);
    const data = prisma.identityVerification.create.mock.calls[0][0].data;
    expect(data.livenessChallenge).toBeNull();
    prisma.identityVerification.findUnique.mockResolvedValue({ ...data, status: 'PROCESSING' });

    await service.runVerification('v1');
    expect(prisma.identityVerification.update).toHaveBeenCalledWith({
      where: { id: 'v1' },
      data: expect.objectContaining({
        ocrMatched: true,
        ocrData: { ciNumber: '1234567-2C', document_type: 'ID_CARD' },
      }),
    });
    expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'APPROVED' }),
    }));
  });

  it('pasa a revisión manual únicamente cuando falla el último intento del job', async () => {
    const processor = new IdentityProcessor(service);
    jest.spyOn(service, 'runVerification').mockRejectedValue(new Error('Didit no respondió'));
    const job = { data: { verificationId: 'v1' }, opts: { attempts: 3 }, attemptsMade: 1 } as Job<{ verificationId: string }>;
    await expect(processor.verify(job)).rejects.toThrow('Didit no respondió');
    expect(prisma.identityVerification.updateMany).not.toHaveBeenCalled();

    job.attemptsMade = 2;
    await expect(processor.verify(job)).rejects.toThrow('Didit no respondió');
    expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith({
      where: { id: 'v1', status: 'PROCESSING' },
      data: { status: 'MANUAL_REVIEW', rejectionReason: 'El verificador automático no respondió; lo revisa un admin' },
    });
  });

  it('aprobar un vendedor sincroniza su KYC (puede publicar)', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', userId: 'u1', status: 'MANUAL_REVIEW', purpose: 'SELLER', ciNumberEnc: 'enc', ciFrontUrl: 'f', ciHash: 'h', user: {} });
    await service.adminDecide('admin', 'v1', 'APPROVED');
    expect(prisma.sellerProfile.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, data: { kycStatus: 'APPROVED', kycCiNumber: 'enc', kycPhotoUrl: 'f' } });
  });

  it('rechazar exige motivo; un CI duplicado al aprobar (índice único) da 409', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', userId: 'u1', status: 'MANUAL_REVIEW', purpose: 'RIDER', user: {} });
    await expect(service.adminDecide('admin', 'v1', 'REJECTED')).rejects.toThrow('Indica el motivo del rechazo');
    prisma.identityVerification.updateMany.mockRejectedValue({ code: 'P2002' });
    await expect(service.adminDecide('admin', 'v1', 'APPROVED')).rejects.toThrow('Este carnet ya está verificado en otra cuenta');
  });
});
