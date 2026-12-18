import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ValidateIf, IsUUID, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { TopRatedStoreDto } from '../../swagger/responses';

export class SearchStoresQueryDto {
  @ValidateIf((query, value) => !query.categoryId || value !== undefined)
  @ApiProperty({ required: false, example: 'Casa Azul', minLength: 1, maxLength: 60 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(1, 60)
  q?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ minimum: 0, description: 'Desplazamiento devuelto en nextCursor' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  cursor?: number;
}

export class SearchStoresResponseDto {
  @ApiProperty({ type: [TopRatedStoreDto] })
  data: TopRatedStoreDto[];

  @ApiProperty({ type: Number, nullable: true, example: 20 })
  nextCursor: number | null;
}
