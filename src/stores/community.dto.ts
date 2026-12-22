import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  ArrayUnique,
  ArrayMaxSize,
  IsUUID,
  IsIn,
  IsString,
  Length,
  MaxLength,
  IsOptional,
  IsUrl,
  IsBoolean,
  IsNumber,
  Min,
  Max,
  IsInt,
} from 'class-validator';
const colors = ['berry', 'pink', 'purple', 'brown', 'teal', 'blue', 'orange'];
const icons = ['shirt', 'sparkles', 'bag', 'shoe', 'home', 'phone', 'food', 'toy', 'tools', 'store'];
export class BusinessDto {
  @ApiProperty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(2, 40)
  name!: string;
  @ApiProperty({ enum: colors }) @IsIn(colors) color!: string;
  @ApiProperty({ enum: icons }) @IsIn(icons) icon!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsUrl() logoUrl?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(200) description?:
    string | null;
}
export class EditBusinessDto extends PartialType(BusinessDto, { skipNullProperties: false }) {}
export class BusinessOrderDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayUnique() @ArrayMaxSize(5) @IsUUID('all', { each: true }) ids!: string[];
}
export class FollowPreferenceDto {
  @ApiProperty() @IsBoolean() notifyLives!: boolean;
}
export class WallDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) cursor?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
export class BoundsDto {
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) north!: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-90) @Max(90) south!: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) east!: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(-180) @Max(180) west!: number;
}
export class BusinessRecordDto extends BusinessDto {
  @ApiProperty() id: string;
  @ApiProperty() sellerId: string;
  @ApiProperty() sortOrder: number;
  @ApiProperty() createdAt: Date;
  @ApiProperty() updatedAt: Date;
  @ApiProperty({ type: Date, nullable: true }) deletedAt: Date | null;
}
class StoreLocationDto {
  @ApiProperty() id: string;
  @ApiProperty() storeName: string;
  @ApiProperty({ type: String, nullable: true }) logoUrl: string | null;
  @ApiProperty({ type: String, nullable: true }) city: string | null;
  @ApiProperty({ type: String, nullable: true }) department: string | null;
}
class PinDto extends StoreLocationDto {
  @ApiProperty() publicLat: number;
  @ApiProperty() publicLng: number;
  @ApiProperty({ type: String, nullable: true }) publicAddress: string | null;
}
class CityCountDto {
  @ApiProperty() city: string;
  @ApiProperty({ type: String, nullable: true }) department: string | null;
  @ApiProperty() count: number;
}
export class MapResponseDto {
  @ApiProperty({ type: [PinDto] }) pins: PinDto[];
  @ApiProperty({ type: [CityCountDto] }) cities: CityCountDto[];
}
class WallStoreDto extends StoreLocationDto {
  @ApiProperty({ type: String, nullable: true }) bannerUrl: string | null;
  @ApiProperty() followersCount: number;
  @ApiProperty() isVerified: boolean;
  @ApiProperty() isLive: boolean;
  @ApiProperty({ type: [String], maxItems: 3 }) previewImages: string[];
  @ApiProperty() score: number;
}
export class WallResponseDto {
  @ApiProperty({ type: [WallStoreDto] }) items: WallStoreDto[];
  @ApiProperty({ type: Number, nullable: true }) nextCursor: number | null;
}
