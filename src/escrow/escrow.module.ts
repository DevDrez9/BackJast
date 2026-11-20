import { Module } from '@nestjs/common';
import { EscrowService } from './escrow.service';
import { BullModule } from '@nestjs/bull';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'escrow',
    }),
  ],
  providers: [EscrowService],
  exports: [EscrowService]
})
export class EscrowModule {}
