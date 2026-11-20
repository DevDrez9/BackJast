import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { LivesClientService } from './lives-client.service';
import { LivesService } from './lives.service';
import { CoinsService } from './coins.service';
import { GiftsService } from './gifts.service';
import { GiftPayoutsService } from './gift-payouts.service';
import { CoinsController, LivesAdminController, LivesController, LivesInternalController } from './lives.controller';

/**
 * Módulo de lives del back (19-11-2026): catálogo del live, monedas, regalos,
 * pagos de regalos y el puente con el microservicio de lives (video, chat,
 * likes, espectadores). Especificación del microservicio: docs/lives-microservicio.md.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [LivesController, CoinsController, LivesAdminController, LivesInternalController],
  providers: [LivesClientService, LivesService, CoinsService, GiftsService, GiftPayoutsService],
  exports: [LivesService, CoinsService, GiftPayoutsService, LivesClientService],
})
export class LivesModule {}
