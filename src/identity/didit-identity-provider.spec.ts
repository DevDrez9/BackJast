import { Logger } from '@nestjs/common';
import axios from 'axios';
import { DiditIdentityProvider } from './didit-identity-provider';
import { identityProviderFromEnv, ManualIdentityProvider } from './identity-provider';

jest.mock('axios');

const post = jest.mocked(axios.post);
const get = jest.mocked(axios.get);
const provider = new DiditIdentityProvider('test-key', {});
const input = {
  verificationId: 'v1',
  ciNumber: '1234567',
  ciFrontUrl: 'https://storage/front.webp',
  ciBackUrl: 'https://storage/back.webp',
  selfieUrl: 'https://storage/selfie.webp',
  livenessChallenge: null,
  loadImage: jest.fn(async () => Buffer.from('image')),
};

function document(overrides: Record<string, unknown> = {}) {
  post.mockResolvedValueOnce({
    data: {
      request_id: 'doc-1',
      id_verification: {
        status: 'Approved',
        document_number: '1234567-1B',
        first_name: 'Ana',
        last_name: 'Pérez',
        issuing_state: 'BOL',
        document_type: 'ID_CARD',
        ...overrides,
      },
    },
  });
}

function biometrics(face: Record<string, unknown> = {}, livenessScore = 97) {
  post.mockResolvedValueOnce({ data: { request_id: 'live-1', liveness: { status: 'APPROVED', score: livenessScore } } });
  post.mockResolvedValueOnce({ data: { request_id: 'face-1', face_match: { status: 'Approved', score: 91, ...face } } });
}

beforeEach(() => {
  jest.resetAllMocks();
  input.loadImage.mockResolvedValue(Buffer.from('image'));
});

it('aprueba los tres controles y usa el retrato del carnet como referencia', async () => {
  const portraitUrl = 'https://media.didit.me/portrait.jpg';
  document({ portrait_image: portraitUrl });
  biometrics();
  get.mockResolvedValueOnce({ data: Buffer.from('portrait'), headers: { 'content-type': 'image/jpeg' } });

  await expect(provider.check(input)).resolves.toMatchObject({
    decision: 'APPROVED',
    providerRef: 'doc-1',
    ocr: { ciNumber: '1234567-1B', fullName: 'Ana Pérez' },
    raw: { issuing_state: 'BOL', document_type: 'ID_CARD', faceMatch: { requestId: 'face-1' } },
  });
  expect(get).toHaveBeenCalledWith(portraitUrl, expect.not.objectContaining({ headers: expect.anything() }));
  expect(post.mock.calls.map(([url]) => url)).toEqual([
    'https://verification.didit.me/v3/id-verification/',
    'https://verification.didit.me/v3/passive-liveness/',
    'https://verification.didit.me/v3/face-match/',
  ]);
  expect(post.mock.calls[0][2]?.headers).toMatchObject({
    'content-type': expect.stringContaining('multipart/form-data; boundary='),
    'x-api-key': 'test-key',
  });
  expect(post.mock.calls[0][1].getBuffer().toString()).toContain('name="save_api_request"');
  expect(post.mock.calls[2][1].getBuffer().toString()).toContain('portrait');
});

it('rechaza un carnet vencido y conserva el riesgo para el administrador', async () => {
  document({ status: 'Declined', warnings: [{ risk: 'DOCUMENT_EXPIRED', log_type: 'error' }] });
  await expect(provider.check(input)).resolves.toMatchObject({
    decision: 'REJECTED',
    reason: 'El carnet está vencido',
    raw: { idVerification: { warningRisks: ['DOCUMENT_EXPIRED'] } },
  });
  expect(post).toHaveBeenCalledTimes(1);
});

it('rechaza un carnet ilegible con un mensaje para volver a tomar la foto', async () => {
  post.mockRejectedValueOnce({ response: { status: 400, data: { error: 'COULD_NOT_RECOGNIZE_DOCUMENT' } } });
  await expect(provider.check(input)).resolves.toMatchObject({
    decision: 'REJECTED',
    reason: 'No pudimos leer tu carnet. Toma la foto completa, enfocada y sin reflejos',
  });
});

it('rechaza una selfie que no coincide y usa el anverso en ausencia del retrato', async () => {
  document();
  biometrics({ status: 'declined', score: null, warnings: [{ risk: 'LOW_FACE_MATCH_SCORE', log_type: 'error' }] });
  await expect(provider.check(input)).resolves.toMatchObject({
    decision: 'REJECTED', reason: 'La selfie no coincide con la foto del carnet', faceMatchScore: null,
  });
  expect(get).not.toHaveBeenCalled();
  expect(post.mock.calls[2][1].getBuffer().toString()).toContain('filename="ref_image.webp"');
});

it('respeta In Review y un rechazo posterior tiene prioridad', async () => {
  document({ status: 'In Review' });
  biometrics();
  await expect(provider.check(input)).resolves.toMatchObject({ decision: 'MANUAL_REVIEW' });
  document({ status: 'In Review' });
  biometrics({ status: 'Declined' });
  await expect(provider.check(input)).resolves.toMatchObject({ decision: 'REJECTED' });
});

it('normaliza puntajes de 0 a 100 y conserva los que ya están en 0 a 1', async () => {
  document();
  biometrics({}, 0.97);
  await expect(provider.check(input)).resolves.toMatchObject({ faceMatchScore: 0.91, livenessScore: 0.97 });
});

it('requiere revisión manual si falta document_number y conserva personal_number en el OCR', async () => {
  document({ document_number: null, personal_number: '1234567' });
  biometrics();
  await expect(provider.check(input)).resolves.toMatchObject({
    decision: 'MANUAL_REVIEW',
    reason: 'No se pudo leer el número del carnet',
    ocr: { ciNumber: '1234567' },
  });
});

it.each([401, 403, 429, 503, undefined])('lanza un error sin credenciales si falla Didit (%s)', async (status) => {
  post.mockRejectedValueOnce({ response: status ? { status } : undefined, config: { headers: { 'x-api-key': 'test-key' } } });
  await expect(provider.check(input)).rejects.toThrow(`Didit id-verification: ${status ?? 'error de conexión'}`);
});

it('usa Manual y registra una advertencia si falta la clave', () => {
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  try {
    expect(identityProviderFromEnv({ IDENTITY_PROVIDER: 'DIDIT' })).toBeInstanceOf(ManualIdentityProvider);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Falta DIDIT_API_KEY'));
    expect(identityProviderFromEnv({ IDENTITY_PROVIDER: 'didit', DIDIT_API_KEY: 'test-key' })).toBeInstanceOf(DiditIdentityProvider);
  } finally {
    warn.mockRestore();
  }
});
