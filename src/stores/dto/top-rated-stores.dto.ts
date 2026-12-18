import { IsUUID, IsString, IsNotEmpty, IsEnum, IsOptional, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { BolivianDepartment } from '@prisma/client';

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';

export class TopRatedStoresDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Ciudad donde buscar las tiendas. Sin ciudad: ranking nacional (o del departamento si se envía)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @CanonicalCity()
  city?: string;

  @ApiPropertyOptional({ enum: BolivianDepartment, description: 'Departamento opcional' })
  @IsEnum(BolivianDepartment)
  @IsOptional()
  department?: BolivianDepartment;

  @ApiPropertyOptional({ description: 'Límite de resultados', default: 20, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  @IsOptional()
  limit?: number = 20;
}
