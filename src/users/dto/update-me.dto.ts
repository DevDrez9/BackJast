import { IsEnum, IsOptional, IsString, IsUrl, MaxLength, MinLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment } from '@prisma/client';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';

export class UpdateMeDto {
  @ApiPropertyOptional({ example: 'Daniela Rojas', minLength: 2, maxLength: 60, description: 'Nombre visible (chat, reseñas, órdenes)' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  displayName?: string;

  @ApiPropertyOptional({ example: 'http://localhost:3003/uploads/profiles/uuid.webp', description: 'Subir antes con POST /storage/upload (context=profiles)' })
  @IsOptional()
  @IsUrl()
  profilePictureUrl?: string;

  @ApiPropertyOptional({ enum: BolivianDepartment, example: 'LA_PAZ', description: 'Departamento preferido del comprador' })
  @IsOptional()
  @IsEnum(BolivianDepartment)
  preferredDepartment?: BolivianDepartment;

  @ApiPropertyOptional({ example: 'La Paz' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @CanonicalCity()
  preferredCity?: string;
}
