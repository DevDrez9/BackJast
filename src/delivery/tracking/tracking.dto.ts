import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsUUID, Max, Min, ValidateNested } from 'class-validator';

export class LocationPointDto {
  @ApiProperty({ example: -16.5003 }) @Type(() => Number) @IsLatitude() lat: number;
  @ApiProperty({ example: -68.1301 }) @Type(() => Number) @IsLongitude() lng: number;
  @ApiPropertyOptional({ example: 8, description: 'Precisión en metros' }) @IsOptional() @IsNumber() @Min(0) @Max(10_000) accuracy?: number;
  @ApiPropertyOptional({ example: 90, description: 'Rumbo en grados' }) @IsOptional() @IsNumber() @Min(0) @Max(360) heading?: number;
  @ApiPropertyOptional({ example: 6.2, description: 'Velocidad en m/s' }) @IsOptional() @IsNumber() @Min(0) @Max(100) speed?: number;
  @ApiPropertyOptional({ example: 1791915699373, description: 'epoch ms en que se tomó la posición' }) @IsOptional() @IsInt() ts?: number;
}

export class LocationBatchDto {
  @ApiProperty({ type: [LocationPointDto], description: 'Hasta 100 puntos (lo acumulado sin señal)' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LocationPointDto)
  points: LocationPointDto[];
}

export class TrackShipmentDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() shipmentId: string;
}

export class AdminMapQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() warehouseId?: string;
  @ApiPropertyOptional({ example: 'LA_PAZ:la paz el alto' }) @IsOptional() zone?: string;
}
