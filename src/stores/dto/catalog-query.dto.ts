import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CatalogQueryDto {
  @ApiPropertyOptional({ description: '`nextCursor` de la página anterior (scroll infinito)' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ enum: ['day'], description: '`day` = agrupa los productos por día de publicación (hora de Bolivia)' })
  @IsOptional()
  @IsIn(['day'])
  groupBy?: 'day';
}
