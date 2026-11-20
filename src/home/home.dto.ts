import { ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { CanonicalCity } from '../common/decorators/canonical-city.decorator';

export class HomeFeaturedQueryDto {
  @ApiPropertyOptional({ enum: ['products', 'stores'], default: 'products' })
  @IsOptional()
  @IsIn(['products', 'stores'])
  type?: 'products' | 'stores';

  @ApiPropertyOptional({ enum: BolivianDepartment, description: 'Filtra por departamento (y aplica tarifas de destacado departamentales)' })
  @IsOptional()
  @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiPropertyOptional({ example: 'La Paz' })
  @IsOptional()
  @IsString()
  @CanonicalCity()
  city?: string;

  @ApiPropertyOptional({ default: 12, maximum: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  limit?: number;
}
