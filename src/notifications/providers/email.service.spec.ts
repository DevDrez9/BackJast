const send = jest.fn();
jest.mock('resend', () => ({ Resend: jest.fn().mockImplementation(() => ({ emails: { send } })) }));

import { EmailService, PermanentEmailError, isUndeliverableAddress } from './email.service';

describe('EmailService', () => {
  const config = (vals: Record<string, string | undefined>) => ({ get: (k: string) => vals[k] }) as any;
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
    send.mockReset();
  });

  it('si Resend responde { error } (dominio sin verificar) falla en vez de darlo por enviado', async () => {
    send.mockResolvedValue({ data: null, error: { name: 'validation_error', message: 'The market.local domain is not verified' } });
    const svc = new EmailService(config({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'noreply@market.local' }));
    await expect(svc.sendEmail('a@b.com', 'Hola', 'texto')).rejects.toThrow('not verified');
  });

  it('envío correcto', async () => {
    send.mockResolvedValue({ data: { id: '1' }, error: null });
    const svc = new EmailService(config({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'no@jota.bo' }));
    await expect(svc.sendEmail('a@b.com', 'Hola', 'texto')).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ from: 'no@jota.bo', to: 'a@b.com' }));
  });

  it('EMAIL_LOG_CONTENT solo escribe el contenido fuera de producción', async () => {
    const svc = new EmailService(config({}));
    const warn = jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    process.env.EMAIL_LOG_CONTENT = 'true';
    process.env.NODE_ENV = 'staging';
    await svc.sendEmail('a@b.com', 'Código', 'Tu código es 123456');
    expect(warn.mock.calls.some((c) => String(c[0]).includes('123456'))).toBe(true);
    warn.mockClear();
    process.env.NODE_ENV = 'production';
    await svc.sendEmail('a@b.com', 'Código', 'Tu código es 123456');
    expect(warn.mock.calls.some((c) => String(c[0]).includes('123456'))).toBe(false);
  });

  it('403 de Resend (remitente sin verificar) es definitivo: PermanentEmailError, la cola no reintenta', async () => {
    send.mockResolvedValue({ data: null, error: { name: 'validation_error', statusCode: 403, message: 'The market.local domain is not verified' } });
    const svc = new EmailService(config({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'noreply@market.local' }));
    await expect(svc.sendEmail('a@b.com', 'Hola', 'texto')).rejects.toBeInstanceOf(PermanentEmailError);
  });

  it('429 de Resend sí se reintenta (error común)', async () => {
    send.mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests' } });
    const svc = new EmailService(config({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'no@jast.bo' }));
    const err = await svc.sendEmail('a@b.com', 'Hola', 'texto').catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PermanentEmailError);
  });

  it('no manda correo a dominios de prueba (cuentas del seed)', async () => {
    const svc = new EmailService(config({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'no@jast.bo' }));
    await svc.sendEmail('comprador@jota.test', 'Hola', 'texto');
    await svc.sendEmail('tienda038@carga.jota.test', 'Hola', 'texto');
    expect(send).not.toHaveBeenCalled();
    expect(isUndeliverableAddress('ana@gmail.com')).toBe(false);
    expect(isUndeliverableAddress('x@example.com')).toBe(true);
  });
});
