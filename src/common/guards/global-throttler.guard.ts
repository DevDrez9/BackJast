import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

export const THROTTLE_AFTER_AUTH = 'throttleAfterAuth';

@Injectable()
export class GlobalThrottlerGuard extends ThrottlerGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Estas rutas ejecutan ThrottlerGuard después de que JWT identifica al usuario.
    if (this.reflector.get<boolean>(THROTTLE_AFTER_AUTH, context.getHandler())) return true;
    return super.canActivate(context);
  }
}
