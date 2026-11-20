import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateProductStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'PAUSED'], example: 'PAUSED', description: 'ACTIVE = publicar/reactivar · PAUSED = ocultar temporalmente' })
  @IsIn(['ACTIVE', 'PAUSED'], { message: 'status debe ser ACTIVE o PAUSED' })
  status: 'ACTIVE' | 'PAUSED';
}
