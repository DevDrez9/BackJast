import { isExpiredSuspension } from './jwt.strategy';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class Jwt2faStrategy extends PassportStrategy(Strategy, 'jwt-2fa') {
  constructor(private configService: ConfigService, private prisma: PrismaService) {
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
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub }
    });
    
    if (!user || (user.status !== 'ACTIVE' && !isExpiredSuspension(user))) {
      throw new UnauthorizedException('Usuario bloqueado o inexistente');
    }

    if (!payload.temp) {
      throw new UnauthorizedException('Se esperaba un token temporal de 2FA');
    }

    return { userId: payload.sub, email: payload.email, roles: [], isTemp: true };
  }
}
