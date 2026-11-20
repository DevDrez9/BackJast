import { IsDateString, IsIn, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class EarningsQueryDto {
  @ApiPropertyOptional({
    example: '2026-10-01',
    description: 'Desde (fecha de pago). `YYYY-MM-DD` = desde las 00:00 de ese día en hora de Bolivia. Por defecto: hace 30 días.',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({
    example: '2026-10-31',
    description: 'Hasta (fecha de pago). `YYYY-MM-DD` = hasta las 23:59 de ese día en hora de Bolivia. Por defecto: ahora. Rango máximo: 366 días.',
  })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['day', 'month'], default: 'day', description: 'Agrupación de la serie (`series`), en hora de Bolivia' })
  @IsOptional()
  @IsIn(['day', 'month'])
  groupBy?: 'day' | 'month';
}
