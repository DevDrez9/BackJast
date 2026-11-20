import { IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ListMessagesQueryDto {
  @ApiPropertyOptional({ example: 50, minimum: 1, maximum: 100, description: 'Por defecto 50' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ example: '2026-09-30T14:00:00.000Z', description: 'Trae mensajes anteriores a esta fecha (createdAt del mensaje más viejo cargado)' })
  @IsOptional()
  @IsDateString({}, { message: 'before debe ser una fecha ISO-8601 válida' })
  before?: string;
}
