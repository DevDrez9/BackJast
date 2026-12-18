import { NormalizeEmail } from '../../common/decorators/email.decorator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { IsAccountPhone, NormalizePhone } from '../../common/decorators/phone.decorator';

export class CreateStaffDto {
  @ApiProperty({ example: 'encargado@tienda.com', description: 'Si ya existe una cuenta con este correo, se vincula como encargado' })
  @NormalizeEmail()
  @IsEmail()
  email: string;

  @ApiPropertyOptional({ example: '70000002', description: 'Obligatorio si la cuenta es nueva. Es el usuario del login: se guarda como +591XXXXXXXX' })
  @IsOptional()
  @NormalizePhone()
  @IsAccountPhone()
  phone?: string;

  @ApiPropertyOptional({ example: 'ClaveInicial123', description: 'Contraseña inicial (obligatoria si la cuenta es nueva). El encargado debería cambiarla' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;

  @ApiPropertyOptional({ example: 'Lucía Quispe', description: 'Nombre visible si la cuenta es nueva (por defecto, derivado del correo)' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  displayName?: string;

  @ApiPropertyOptional({ default: false, description: 'Puede marcar pedidos como listos para el repartidor' })
  @IsOptional()
  @IsBoolean()
  canPrepareOrders?: boolean;
}

export class UpdateStaffDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() canPrepareOrders?: boolean;
}

export class StaffMetricsQueryDto {
  @ApiPropertyOptional({ example: '2026-10-01T00:00:00-04:00', description: 'Por defecto: últimas 24 h' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-10-02T00:00:00-04:00', description: 'Por defecto: ahora' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['hour', 'day'], default: 'hour' })
  @IsOptional()
  @IsIn(['hour', 'day'])
  granularity?: 'hour' | 'day';

  @ApiPropertyOptional({ description: 'Filtrar por un encargado (User.id)' })
  @IsOptional()
  @IsUUID()
  staffUserId?: string;
}
