import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { IdentityService } from './identity.service';
import { IdentityProcessor } from './identity.processor';
import { AdminIdentityController, IdentityController } from './identity.controller';
import { DiditWebhookController } from './didit-webhook.controller';

@Module({
  imports: [BullModule.registerQueue({ name: 'identity' })],
  // La postulación de repartidores se quitó el 05-11: solo el admin crea repartidores (POST /admin/delivery/riders)
  controllers: [IdentityController, AdminIdentityController, DiditWebhookController],
  providers: [IdentityService, IdentityProcessor],
  exports: [IdentityService],
})
export class IdentityModule {}
