import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import type { Job } from 'bull';
import axios from 'axios';
import { IdentityProcessor } from './identity.processor';
import { IdentityService, ciHashOf } from './identity.service';
import { decide, ageAt, HttpIdentityProvider } from './identity-provider';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { encryptDeterministic } from '../utils/encryption.util';
import { AdminIdentityController } from './identity.controller';

jest.mock('axios');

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
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    originalEnv = process.env;
    process.env = { ...originalEnv, IDENTITY_PROVIDER: 'MANUAL', DIDIT_API_KEY: 'test-key', DIDIT_WORKFLOW_ID: 'workflow', DIDIT_BASE_URL: '', DIDIT_CALLBACK_URL: '' };
    jest.resetAllMocks();
    prisma = {
      appSetting: { findUnique: jest.fn().mockResolvedValue({ value: true }) },
      identityVerification: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'v1', status: 'PENDING', ...data })),
        update: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'v1', status: 'PENDING', ...data })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sellerProfile: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    };
    prisma.$executeRaw = jest.fn();
    prisma.$transaction = jest.fn().mockImplementation(async (cb: any) => cb(prisma));
    queue = { add: jest.fn().mockResolvedValue({}) };
    storage = {
      uploadFile: jest.fn().mockResolvedValue('http://storage/identity/x.jpg'),
      deleteFile: jest.fn(),
      readFile: jest.fn(),
      signedUrl: jest.fn(),
      adminMediaUrl: jest.fn().mockImplementation(async (ref) => ref?.startsWith('private://') ? ref.replace('private://', 'https://signed.example/') : ref),
    };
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

  afterEach(() => { process.env = originalEnv; });

  it('omits media URLs from the user view and retains photo availability', async () => {
    prisma.identityVerification.findMany.mockResolvedValue([{
      purpose: 'RIDER', ciFrontUrl: 'private://identity/front.webp', ciBackUrl: null, selfieUrl: 'https://cdn.example/legacy.webp',
    }]);
    const [result] = await service.mine('u1');
    expect(result).toEqual({ purpose: 'RIDER', hasCiFront: true, hasCiBack: false, hasSelfie: true });
    expect(storage.adminMediaUrl).not.toHaveBeenCalled();
  });

  it('signs identity photos for admins and redacts them for support', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({
      id: 'v1', ciFrontUrl: 'private://identity/front.webp', ciBackUrl: 'https://cdn.example/legacy.webp', selfieUrl: 'private://identity/selfie.webp',
    });
    const controller = new AdminIdentityController(service);
    await expect(controller.get('v1', { roles: ['SUPPORT'] })).resolves.toMatchObject({
      ciFrontUrl: null, ciBackUrl: null, selfieUrl: null,
    });
    expect(storage.adminMediaUrl).not.toHaveBeenCalled();
    await expect(controller.get('v1', { roles: ['ADMIN'] })).resolves.toMatchObject({
      ciFrontUrl: 'https://signed.example/identity/front.webp',
      ciBackUrl: 'https://cdn.example/legacy.webp',
      selfieUrl: 'https://signed.example/identity/selfie.webp',
    });
    expect(storage.adminMediaUrl).toHaveBeenCalledWith('private://identity/front.webp');
    expect(storage.adminMediaUrl).toHaveBeenCalledWith('private://identity/selfie.webp');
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
    await expect(service.start('u1', 'RIDER', '1234567', true)).rejects.toThrow('Este carnet ya está registrado en otra cuenta de Jast. Inicia sesión con esa cuenta');
  });

  it('rechaza Didit antes de validar el carnet o consultar verificaciones si está desactivado', async () => {
    prisma.appSetting.findUnique.mockResolvedValue({ value: false });
    await expect(service.startDiditSession('u1', 'SELLER', 'x', true)).rejects.toMatchObject({
      status: 409, response: { code: 'IDENTITY_NOT_REQUIRED' },
    });
    await expect(service.start('u1', 'SELLER', '1234567', true)).rejects.toMatchObject({
      status: 409, response: { code: 'IDENTITY_NOT_REQUIRED' },
    });
    expect(prisma.identityVerification.findFirst).not.toHaveBeenCalled();
  });

  it('vendedor con KYC aprobado antes del módulo: no se le pide nada', async () => {
    prisma.sellerProfile.findUnique.mockResolvedValue({ kycStatus: 'APPROVED' });
    prisma.identityVerification.findFirst
      .mockResolvedValueOnce(null) // aún no migrado
      .mockResolvedValueOnce({ id: 'legacy', status: 'APPROVED', isLegacy: true, ciFrontUrl: null, ciBackUrl: null, selfieUrl: null });
    const res = await service.startDiditSession('u1', 'SELLER', '1234567', true);
    expect(res.message).toBe('Tu identidad ya está verificada');
    expect(res.sessionUrl).toBeNull();
    expect(prisma.identityVerification.create).not.toHaveBeenCalled();
  });

  it('devuelve 503 cuando falta la configuración de Didit', async () => {
    delete process.env.DIDIT_WORKFLOW_ID;
    const unconfigured = new IdentityService(prisma, storage, {} as NotificationsService, queue);
    await expect(unconfigured.startDiditSession('u1', 'SELLER', undefined, true)).rejects.toMatchObject({
      response: { statusCode: 503, code: 'DIDIT_NOT_CONFIGURED' },
    });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('crea una sesión con el CI base y guarda la referencia', async () => {
    jest.mocked(axios.post).mockResolvedValue({ data: { session_id: 's1', url: 'https://didit.test/s1' } });
    prisma.identityVerification.findUniqueOrThrow.mockResolvedValue({ id: 'v1', providerRef: 's1', status: 'PENDING' });
    prisma.identityVerification.count.mockResolvedValue(2);
    const response = await service.startDiditSession('u1', 'SELLER', '1234567-2B', true);
    expect(prisma.identityVerification.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      userId: 'u1', purpose: 'SELLER', provider: 'DIDIT', status: 'PENDING', ciHash: ciHashOf('1234567'),
      livenessChallenge: null, attempts: 2, consentAt: expect.any(Date), consentVersion: expect.any(String),
    }) });
    expect(axios.post).toHaveBeenCalledWith('https://verification.didit.me/v3/session/', {
      workflow_id: 'workflow', vendor_data: 'v1', callback: 'jast://open/identity/didit-return',
      callback_method: 'both', metadata: { userId: 'u1', purpose: 'SELLER' }, language: 'es',
      expected_details: { identification_number: '1234567', id_country: 'BOL' },
    }, expect.objectContaining({ headers: { 'x-api-key': 'test-key' } }));
    expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { providerRef: 's1' } }));
    expect(response).toMatchObject({ id: 'v1', sessionUrl: 'https://didit.test/s1', message: 'Continúa la verificación en Didit' });
  });

  it('reusa una verificación Didit pendiente con el mismo vendor_data', async () => {
    const open = { id: 'existing', providerRef: 's1', status: 'PENDING' };
    prisma.identityVerification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(open);
    prisma.identityVerification.findUniqueOrThrow.mockResolvedValue(open);
    jest.mocked(axios.post).mockResolvedValue({ data: { session_id: 's1', url: 'https://didit.test/s1' } });
    await expect(service.startDiditSession('u1', 'SELLER', undefined, true)).resolves.toMatchObject({ sessionUrl: 'https://didit.test/s1' });
    expect(prisma.identityVerification.create).not.toHaveBeenCalled();
    expect(jest.mocked(axios.post).mock.calls[0][1]).toMatchObject({ vendor_data: 'existing' });
    expect(jest.mocked(axios.post).mock.calls[0][1]).not.toHaveProperty('expected_details');
  });

  it('devuelve 502 sin exponer el error de axios', async () => {
    jest.mocked(axios.post).mockRejectedValue({ config: { headers: { 'x-api-key': 'test-key' } } });
    await expect(service.startDiditSession('u1', 'SELLER', undefined, true)).rejects.toMatchObject({
      response: { statusCode: 502, code: 'DIDIT_UNAVAILABLE', message: 'No pudimos conectar con el verificador. Intenta de nuevo en unos minutos.' },
    });
  });

  it.each([
    { diditStatus: 'aPpRoVeD', status: 'APPROVED', reason: null },
    { diditStatus: 'Declined', status: 'REJECTED', reason: 'La selfie no coincide con la foto del carnet. Vuelve a intentarlo (te quedan 2 de 3 intentos)' },
    { diditStatus: 'In Review', status: 'REJECTED', reason: 'No pudimos verificar tu identidad con claridad. Vuelve a intentarlo (te quedan 2 de 3 intentos)' },
    { diditStatus: 'Expired', status: 'REJECTED', reason: 'La verificación expiró o quedó sin terminar. Vuelve a intentarlo.' },
    { diditStatus: 'Kyc Expired', status: 'REJECTED', reason: 'Tu carnet está vencido' },
    { diditStatus: 'Resubmitted', status: 'PENDING', reason: null },
    { diditStatus: 'Approved', status: 'REJECTED', reason: 'El número del carnet no coincide con el declarado. Vuelve a intentarlo (te quedan 2 de 3 intentos)', declared: '7654321' },
    { diditStatus: 'Approved', status: 'REJECTED', reason: 'Este carnet ya está registrado en otra cuenta de Jast. Inicia sesión con esa cuenta', duplicate: true },
    { diditStatus: 'Approved', status: 'REJECTED', reason: 'El carnet está vencido. Vuelve a intentarlo (te quedan 2 de 3 intentos)', expiryDate: '2000-01-01' },
  ])('aplica $diditStatus → $status ($reason)', async ({ diditStatus, status, reason, declared, duplicate, expiryDate }) => {
    const v = { id: 'v1', userId: 'u1', purpose: 'SELLER', provider: 'DIDIT', providerRef: 's1', status: 'PENDING',
      attempts: 0, ciFrontUrl: null, ciNumberEnc: declared ? encryptDeterministic(declared) : null };
    prisma.identityVerification.findUnique.mockResolvedValue(v);
    prisma.identityVerification.findUniqueOrThrow.mockResolvedValue({ ...v, status });
    if (duplicate) prisma.identityVerification.findFirst.mockResolvedValueOnce({ id: 'other' });
    const risk = 'FACE_MISMATCH';
    jest.mocked(axios.get).mockResolvedValue({ data: {
      status: diditStatus, session_id: 's1', vendor_data: 'v1',
      id_verifications: [{ personal_number: '1234567-2C', expiration_date: expiryDate, portrait_image: 'https://private.test/photo' }],
      liveness_checks: null,
      face_matches: [{ score: 84, warnings: diditStatus === 'Declined' ? [{ log_type: 'Error', risk }] : [] }],
    } });

    await expect(service.syncDidit('u1', 'v1')).resolves.toMatchObject({ status });
    expect(axios.get).toHaveBeenCalledWith('https://verification.didit.me/v3/session/s1/decision/', expect.any(Object));
    expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status, rejectionReason: reason, faceMatchScore: 0.84, livenessScore: null, ocrMatched: declared ? false : null,
        ocrData: {
          ciNumber: '1234567-2C', fullName: null, birthDate: null, expiryDate: expiryDate ?? null,
          issuingState: null, documentType: null, diditStatus, warningRisks: diditStatus === 'Declined' ? [risk] : [],
        },
      }),
    }));
    if (status === 'APPROVED' || duplicate) {
      expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ ciNumberEnc: encryptDeterministic('1234567'), ciHash: ciHashOf('1234567') }),
      }));
    }
    if (status === 'APPROVED') {
      expect(prisma.sellerProfile.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u1' }, data: { kycStatus: 'APPROVED', kycCiNumber: encryptDeterministic('1234567'), kycPhotoUrl: null },
      });
    }
  });

  it('devuelve la revisión manual sin crear otra sesión', async () => {
    prisma.identityVerification.findFirst.mockImplementation(async ({ where }: any) =>
      where.status === 'MANUAL_REVIEW' && where.purpose === 'SELLER' ? { id: 'v1', status: 'MANUAL_REVIEW' } : null);
    await expect(service.startDiditSession('u1', 'SELLER', undefined, true)).resolves.toMatchObject({
      status: 'MANUAL_REVIEW', sessionUrl: null, message: 'Tu verificación está en revisión; te avisaremos por notificación',
    });
    expect(axios.post).not.toHaveBeenCalled();
    expect(prisma.identityVerification.create).not.toHaveBeenCalled();
  });

  it('bloquea nuevas sesiones después de tres rechazos de vendedor', async () => {
    prisma.identityVerification.count.mockResolvedValue(3);
    await expect(service.startDiditSession('u1', 'SELLER', undefined, true)).rejects.toMatchObject({
      status: 403, response: { code: 'IDENTITY_MAX_ATTEMPTS', message: 'Alcanzaste el máximo de 3 intentos de verificación. Escríbenos a soporte para revisarlo.' },
    });
    expect(prisma.identityVerification.count).toHaveBeenCalledWith({ where: { userId: 'u1', purpose: 'SELLER', status: 'REJECTED' } });
    expect(axios.post).not.toHaveBeenCalled();
    expect(prisma.identityVerification.create).not.toHaveBeenCalled();
  });

  it.each([
    { status: 'In Review', attempts: 2, duplicate: true },
    { status: 'Declined', attempts: 2, duplicate: true },
    { status: 'In Review', attempts: 0, duplicate: false },
    { status: 'In Review', attempts: 2, duplicate: false },
    { status: 'Declined', attempts: 2, duplicate: false },
    { status: 'Approved', attempts: 2, duplicate: false },
  ])('$status con $attempts rechazos previos y duplicado=$duplicate', async ({ status, attempts, duplicate }) => {
    const v = { id: 'v1', userId: 'u1', purpose: 'SELLER', provider: 'DIDIT', providerRef: 's1',
      status: 'PENDING', attempts, ciNumberEnc: encryptDeterministic('7654321') };
    prisma.identityVerification.findUnique.mockResolvedValue(v);
    prisma.identityVerification.findUniqueOrThrow.mockResolvedValue(v);
    if (duplicate) prisma.identityVerification.findFirst.mockResolvedValue({ id: 'other' });
    jest.mocked(axios.get).mockResolvedValue({ data: {
      status, session_id: 's1', id_verifications: [{ document_number: '1234567-2C', warnings: [
        { log_type: 'Information', risk: 'EXPIRED' },
        { log_type: 'Warning', risk: 'IDENTIFICATION_NUMBER_MISMATCH_WITH_PROVIDED' },
      ] }],
    } });
    jest.mocked(axios.patch).mockRejectedValue(new Error('timeout'));
    await service.syncDidit('u1', 'v1');
    const manual = !duplicate && attempts === 2;
    const motive = status === 'Approved' ? 'El número del carnet no coincide con el declarado'
      : 'El número de carnet que escribiste no coincide con el de tu carnet';
    const reason = duplicate ? 'Este carnet ya está registrado en otra cuenta de Jast. Inicia sesión con esa cuenta'
      : motive + (manual ? '. Usaste los 3 intentos; nuestro equipo revisará tu verificación y te avisaremos'
        : '. Vuelve a intentarlo (te quedan 2 de 3 intentos)');
    if (duplicate) expect(prisma.identityVerification.findFirst).toHaveBeenCalledWith({
      where: { ciHash: ciHashOf('1234567'), status: 'APPROVED', userId: { not: 'u1' } },
    });
    expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: manual ? 'MANUAL_REVIEW' : 'REJECTED', rejectionReason: reason,
        ocrData: expect.objectContaining({ ciNumber: '1234567-2C' }) }),
    }));
    expect(service['notifications'].createNotification).toHaveBeenCalledWith('u1', expect.any(String), `${reason}.`, 'SYSTEM', '/identity');
    if (!manual && status === 'In Review') {
      expect(axios.patch).toHaveBeenCalledWith('https://verification.didit.me/v3/session/s1/update-status/',
        { new_status: 'Declined', comment: reason }, expect.objectContaining({ headers: { 'x-api-key': 'test-key' }, timeout: 15000 }));
    } else expect(axios.patch).not.toHaveBeenCalled();
  });

  it('reconcilia un webhook conocido y omite sesiones desconocidas', async () => {
    prisma.identityVerification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await service.processDiditWebhook('unknown', 'v0');
    expect(axios.get).not.toHaveBeenCalled();
    prisma.identityVerification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'v1', attempts: 2, userId: 'u1' });
    jest.mocked(axios.get).mockResolvedValue({ data: { status: 'In Review', session_id: 's1', vendor_data: 'v1' } });
    await service.processDiditWebhook('s1', 'v1');
    expect(prisma.identityVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'MANUAL_REVIEW' }),
    }));
  });

  it('limita sync al dueño y omite una verificación resuelta', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({
      id: 'v1', userId: 'u1', purpose: 'SELLER', provider: 'DIDIT', providerRef: 's1', status: 'APPROVED',
    });
    await expect(service.syncDidit('other', 'v1')).rejects.toMatchObject({ status: 404 });
    await expect(service.syncDidit('u1', 'v1')).resolves.toMatchObject({ status: 'APPROVED' });
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('no cambia el KYC si otro proceso ya resolvió la verificación', async () => {
    const v = { id: 'v1', userId: 'u1', purpose: 'SELLER', provider: 'DIDIT', providerRef: 's1', status: 'PENDING' };
    prisma.identityVerification.findUnique.mockResolvedValue(v);
    prisma.identityVerification.findUniqueOrThrow.mockResolvedValue({ ...v, status: 'APPROVED' });
    prisma.identityVerification.updateMany.mockResolvedValue({ count: 0 });
    jest.mocked(axios.get).mockResolvedValue({ data: { status: 'Expired', session_id: 's1' } });
    await expect(service.syncDidit('u1', 'v1')).resolves.toMatchObject({ status: 'APPROVED' });
    expect(prisma.sellerProfile.updateMany).not.toHaveBeenCalled();
  });

  it('mantiene la subida de fotos para repartidores', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({
      id: 'v1', userId: 'u1', purpose: 'RIDER', status: 'PENDING', ciNumberEnc: encryptDeterministic('1234567'),
    });
    const file = { mimetype: 'image/jpeg', buffer: Buffer.from('photo') } as Express.Multer.File;
    await expect(service.upload('u1', 'v1', 'CI_FRONT', file)).resolves.toMatchObject({ hasCiFront: true });
    expect(storage.uploadFile).toHaveBeenCalledWith(file, 'identity');
    expect(queue.add).toHaveBeenCalledWith('ocr', { verificationId: 'v1', imageBase64: file.buffer.toString('base64') }, expect.any(Object));
  });

  it('bloquea iniciar, subir y enviar fotos de vendedor', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', userId: 'u1', purpose: 'SELLER', status: 'APPROVED' });
    const error = { response: { statusCode: 400, code: 'USE_DIDIT' } };
    await expect(service.start('u1', 'SELLER', '1234567', true)).rejects.toMatchObject(error);
    await expect(service.upload('u1', 'v1', 'CI_FRONT', undefined)).rejects.toMatchObject(error);
    await expect(service.submit('u1', 'v1')).rejects.toMatchObject(error);
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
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
    const ref = 'private://identity/front.webp';
    storage.readFile.mockResolvedValue({ buffer: Buffer.from('image') });
    const check = jest.fn(async ({ loadImage, ciFrontUrl }) => {
      expect(await loadImage(ciFrontUrl)).toEqual(Buffer.from('image'));
      return { decision: 'APPROVED', ocr: { ciNumber: '1234567-2C' }, raw: { document_type: 'ID_CARD' } };
    });
    Object.defineProperty(service, 'provider', { value: { name: 'DIDIT', check } });
    await service.start('u1', 'RIDER', '1234567-1B', true);
    const data = prisma.identityVerification.create.mock.calls[0][0].data;
    expect(data.livenessChallenge).toBeNull();
    prisma.identityVerification.findUnique.mockResolvedValue({ ...data, ciFrontUrl: ref, status: 'PROCESSING' });

    await service.runVerification('v1');
    expect(storage.readFile).toHaveBeenCalledWith(ref);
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

  it('resolves private image URLs for the configured HTTP provider', async () => {
    Object.defineProperty(service, 'provider', { value: new HttpIdentityProvider('https://identity.example/check', 'key') });
    const ref = 'private://identity/front.webp';
    const url = 'https://signed.example/front.webp?signature=abc';
    const legacy = 'https://cdn.example/selfie.webp';
    storage.signedUrl.mockResolvedValue({ url });
    jest.mocked(axios.post).mockResolvedValue({ data: {} });
    prisma.identityVerification.findUnique.mockResolvedValue({
      id: 'v1', status: 'PROCESSING', purpose: 'RIDER', ciFrontUrl: ref, ciBackUrl: null, selfieUrl: legacy,
    });

    await service.runVerification('v1');
    expect(storage.signedUrl).toHaveBeenCalledTimes(1);
    expect(storage.signedUrl).toHaveBeenCalledWith(ref);
    expect(axios.post).toHaveBeenCalledWith('https://identity.example/check', expect.objectContaining({
      documentFrontUrl: url, documentBackUrl: null, selfieUrl: legacy,
    }), expect.anything());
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

  it.each([
    ['Foto borrosa', 'Foto borrosa. Puedes volver a intentarlo.'],
    ['Foto borrosa.', 'Foto borrosa. Puedes volver a intentarlo.'],
    ['Último intento', 'Último intento.'],
  ])('puntúa la notificación de rechazo para "%s"', async (reason, message) => {
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', userId: 'u1', status: 'MANUAL_REVIEW', purpose: 'RIDER', user: {} });
    await service.adminDecide('admin', 'v1', 'REJECTED', reason);
    expect(service['notifications'].createNotification).toHaveBeenCalledWith('u1', expect.any(String), message, 'SYSTEM', '/identity?purpose=RIDER');
  });

  it('rechazar exige motivo; un CI duplicado al aprobar (índice único) da 409', async () => {
    prisma.identityVerification.findUnique.mockResolvedValue({ id: 'v1', userId: 'u1', status: 'MANUAL_REVIEW', purpose: 'RIDER', user: {} });
    await expect(service.adminDecide('admin', 'v1', 'REJECTED')).rejects.toThrow('Indica el motivo del rechazo');
    prisma.identityVerification.updateMany.mockRejectedValue({ code: 'P2002' });
    await expect(service.adminDecide('admin', 'v1', 'APPROVED')).rejects.toThrow('Este carnet ya está registrado en otra cuenta de Jast. Inicia sesión con esa cuenta');
  });
});
