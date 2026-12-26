import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { UsersModule } from '../users/users.module';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';
import { Jwt2faStrategy } from './jwt-2fa.strategy';
import { KycProcessor } from './kyc.processor';
import { BullModule } from '@nestjs/bull';
import { ContactChangeController } from './contact-change/contact-change.controller';
import { ContactChangeService } from './contact-change/contact-change.service';
import { AccessStatsModule } from '../analytics/access-stats.module';

@Module({
  imports: [
    UsersModule,
    AccessStatsModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('JWT_SECRET');
        if (!secret) {
          throw new Error('JWT_SECRET environment variable is missing.');
        }
        return {
          secret,
          signOptions: { expiresIn: (config.get<string>('JWT_EXPIRATION') || '7d') as any },
        };
      },
    }),
    BullModule.registerQueue({
      name: 'kyc',
    }),
  ],
  controllers: [AuthController, ContactChangeController],
  providers: [AuthService, JwtStrategy, Jwt2faStrategy, KycProcessor, ContactChangeService],
})
export class AuthModule {}
