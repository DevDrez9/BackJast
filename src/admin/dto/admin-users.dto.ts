import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccountStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class AdminUsersQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;

  @IsOptional() @IsString()
  q?: string;

  @ApiPropertyOptional({ enum: AccountStatus })
  @IsOptional() @IsEnum(AccountStatus)
  status?: AccountStatus;

  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional() @IsIn(['true', 'false'])
  sanctioned?: string;
}

export class UserStatusDto {
  @ApiProperty({ enum: AccountStatus })
  @IsEnum(AccountStatus)
  status: AccountStatus;

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined) @IsBoolean()
  resetStrikes?: boolean;
}

export class SuspendUserDto {
  @ApiProperty({ type: Number, minimum: 1, maximum: 365, nullable: true })
  @ValidateIf((_, value) => value !== null) @IsInt() @Min(1) @Max(365)
  days: number | null;

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;
}
