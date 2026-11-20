import { ArgumentsHost, BadRequestException, HttpException, Logger, UnauthorizedException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { HttpErrorLoggingFilter } from './http-error-logging.filter';
import { PaymentProviderException } from '../../payments/payment-provider.exception';

function host(req: any, type = 'http'): ArgumentsHost {
  return { getType: () => type, switchToHttp: () => ({ getRequest: () => req }) } as any;
}

describe('HttpErrorLoggingFilter', () => {
  let filter: HttpErrorLoggingFilter;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    filter = new HttpErrorLoggingFilter();
  });
  afterEach(() => jest.restoreAllMocks());

  it('registra un 401 con método, ruta sin query y mensaje, y delega la respuesta', () => {
    const ex = new UnauthorizedException('Credenciales inválidas');
    const h = host({ method: 'POST', originalUrl: '/auth/login?x=1' });
    filter.catch(ex, h);
    expect(warn).toHaveBeenCalledWith('POST /auth/login → 401 Credenciales inválidas (user anónimo)');
    expect(BaseExceptionFilter.prototype.catch).toHaveBeenCalledWith(ex, h);
  });

  it('une los mensajes de validación y muestra el usuario', () => {
    filter.catch(new BadRequestException(['Teléfono inválido', 'zoneId must be a UUID']), host({ method: 'POST', originalUrl: '/users/me/addresses', user: { userId: 'e083d260-1bf7-4505' } }));
    expect(warn).toHaveBeenCalledWith('POST /users/me/addresses → 400 Teléfono inválido; zoneId must be a UUID (user e083d260)');
  });

  it('un 502 de la pasarela va como error con su código', () => {
    filter.catch(new PaymentProviderException('QR', 'API Key invalida'), host({ method: 'POST', originalUrl: '/cart/checkout' }));
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^POST \/cart\/checkout → 502 .*\[PAYMENT_PROVIDER_ERROR\]/));
    expect(warn).not.toHaveBeenCalled();
  });

  it('no registra errores que no son HttpException (ya los registra Nest) ni contextos que no son HTTP', () => {
    filter.catch(new Error('boom'), host({ method: 'GET', originalUrl: '/x' }));
    filter.catch(new HttpException('x', 400), host({}, 'ws'));
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});
