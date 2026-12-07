import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { SupportEntityType, SupportTicketStatus } from '@prisma/client';

export class ListTicketsQueryDto {
  @ApiPropertyOptional({ enum: SupportTicketStatus })
  @IsOptional()
  @IsEnum(SupportTicketStatus)
  status?: SupportTicketStatus;

  @ApiPropertyOptional({
    enum: SupportEntityType,
    description: 'PAYMENT = reportes de pago de un QR vencido (se resuelven con /admin/payment-intents/:id/verify). GENERAL = consultas sin pedido ni reseña',
  })
  @IsOptional()
  @IsEnum(SupportEntityType)
  entityType?: SupportEntityType;

  @ApiPropertyOptional({ example: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
