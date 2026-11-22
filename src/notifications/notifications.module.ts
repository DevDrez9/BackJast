import { Module, Global } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { EmailService } from './providers/email.service';
import { EmailProcessor } from './email.processor';
import { FcmService } from './providers/fcm.service';
import { PushProcessor } from './push.processor';

@Global()
@Module({
  imports: [
    BullModule.registerQueue({
      name: 'email-queue',
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
      },
    }),
    BullModule.registerQueue({ name: 'push-queue' }),
    BullModule.registerQueue({ name: 'live-notifications' }),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, EmailService, EmailProcessor, FcmService, PushProcessor],
  exports: [BullModule, NotificationsService, EmailService, FcmService]
})
export class NotificationsModule {}
