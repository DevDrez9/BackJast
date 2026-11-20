import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * JWT opcional: si viene un token válido llena `req.user`; si no, sigue como
 * invitado (req.user = null). Lo usan los endpoints de lives que se pueden ver
 * sin sesión pero personalizan con sesión (recomendados, unirse a un live).
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      await super.canActivate(context);
    } catch {
      // token ausente o inválido: invitado
    }
    return true;
  }

  handleRequest<TUser = any>(_err: unknown, user: TUser): TUser {
    return (user || null) as TUser;
  }
}
