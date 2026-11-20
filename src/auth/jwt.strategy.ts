import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { isTokenRevoked } from './token-revocation.util';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService, 
    private prisma: PrismaService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache
  ) {
    const secret = configService.get<string>('JWT_SECRET');
    if (!secret) {
      throw new Error('JWT_SECRET environment variable is missing.');
    }
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  async validate(payload: any) {
    // El temp token NO es válido como sesión
    if (payload.temp) {
      throw new UnauthorizedException('Token temporal de 2FA no es válido para esta acción');
    }

    // Usar caché para aliviar la carga en la base de datos
    const cacheKey = `user_session_${payload.sub}`;
    let user = await this.cacheManager.get<any>(cacheKey);

    if (!user) {
      // Validar en la base de datos si el usuario existe y está activo
      user = await this.prisma.user.findUnique({
        where: { id: payload.sub }
      });
      if (user) {
        // Cachear solo datos necesarios por 60 segundos (permite revocación rápida y alivia DB)
        const cacheData = {
          id: user.id,
          email: user.email,
          roles: user.roles,
          status: user.status,
          tokensValidAfter: user.tokensValidAfter ? user.tokensValidAfter.getTime() : null,
        };
        await this.cacheManager.set(cacheKey, cacheData, 60000);
        user = cacheData;
      }
    }
    
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Usuario bloqueado o inexistente');
    }
    // Sesión revocada (cambio de correo/celular o contraseña restablecida)
    if (isTokenRevoked(payload.iat, user.tokensValidAfter)) {
      throw new UnauthorizedException('Tu sesión expiró. Inicia sesión de nuevo.');
    }
    // Retornamos el usuario extraído de la base de datos (más seguro para roles)
    return { userId: user.id, email: user.email, roles: user.roles };
  }
}
