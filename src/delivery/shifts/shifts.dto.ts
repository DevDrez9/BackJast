import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BolivianDepartment, ShiftType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CanonicalCity } from '../../common/decorators/canonical-city.decorator';

const UUID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;

// ------------------------------------------------------------------ entrada

export class CreateShiftDto {
  @ApiProperty({ enum: ShiftType, description: 'PICKUP = recojo en tiendas → depósito; DELIVERY = depósito → compradores; PRIORITY = motos de delivery prioritario en espera' })
  @IsEnum(ShiftType)
  type: ShiftType;

  @ApiProperty({ enum: BolivianDepartment, example: 'LA_PAZ' })
  @IsEnum(BolivianDepartment)
  department: BolivianDepartment;

  @ApiProperty({ example: 'La Paz' })
  @IsString()
  @IsNotEmpty()
  @CanonicalCity()
  city: string;

  @ApiPropertyOptional({ example: UUID, nullable: true, description: 'Zona del admin (GET /admin/delivery-zones). Vacío / null = todas las zonas de la ciudad' })
  @IsOptional()
  @IsUUID()
  zoneId?: string | null;

  @ApiPropertyOptional({ example: 'Recojo mañana Sopocachi', description: 'Nombre para el panel (opcional)' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @ApiProperty({ type: [Number], example: [1, 2, 3, 4, 5], description: 'Días de la semana: 1 = lunes … 7 = domingo' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays: number[];

  @ApiProperty({ example: '09:00', description: 'Inicio, hora de Bolivia (HH:mm)' })
  @Matches(HHMM, { message: 'startTime debe tener el formato HH:mm' })
  startTime: string;

  @ApiProperty({ example: '11:00', description: 'Fin, hora de Bolivia (HH:mm). Mayor que el inicio' })
  @Matches(HHMM, { message: 'endTime debe tener el formato HH:mm' })
  endTime: string;

  @ApiPropertyOptional({ example: 60, nullable: true, minimum: 15, maximum: 480, description: 'Solo PICKUP / DELIVERY. Vuelve a generar rutas cada N minutos mientras dura el turno (recojo «todo el día»: 1 vehículo pasando por las tiendas). null = una sola vez al inicio' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(480)
  repeatEveryMinutes?: number | null;

  @ApiPropertyOptional({ type: [String], example: [UUID], description: 'Repartidores del turno (DeliveryProfile.id). PRIORITY: motos (riderType PRIORITY); PICKUP / DELIVERY: riderType STANDARD' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  riderIds?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateShiftDto {
  @ApiPropertyOptional({ example: UUID, nullable: true, description: 'null = todas las zonas de la ciudad' })
  @IsOptional()
  @IsUUID()
  zoneId?: string | null;

  @ApiPropertyOptional({ example: 'Recojo mañana Sopocachi' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ type: [Number], example: [1, 2, 3, 4, 5, 6] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays?: number[];

  @ApiPropertyOptional({ example: '09:00' })
  @IsOptional()
  @Matches(HHMM, { message: 'startTime debe tener el formato HH:mm' })
  startTime?: string;

  @ApiPropertyOptional({ example: '11:30' })
  @IsOptional()
  @Matches(HHMM, { message: 'endTime debe tener el formato HH:mm' })
  endTime?: string;

  @ApiPropertyOptional({ example: 60, nullable: true, minimum: 15, maximum: 480, description: 'Solo PICKUP / DELIVERY. Vuelve a generar rutas cada N minutos mientras dura el turno (recojo «todo el día»: 1 vehículo pasando por las tiendas). null = una sola vez al inicio' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(480)
  repeatEveryMinutes?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class SetShiftRidersDto {
  @ApiProperty({ type: [String], example: [UUID], description: 'Lista COMPLETA de repartidores del turno (reemplaza la anterior). [] = sin repartidores' })
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  riderIds: string[];
}

export class ListShiftsQueryDto {
  @ApiPropertyOptional({ enum: ShiftType })
  @IsOptional()
  @IsEnum(ShiftType)
  type?: ShiftType;

  @ApiPropertyOptional({ enum: BolivianDepartment })
  @IsOptional()
  @IsEnum(BolivianDepartment)
  department?: BolivianDepartment;

  @ApiPropertyOptional({ example: 'La Paz' })
  @IsOptional()
  @IsString()
  @CanonicalCity()
  city?: string;

  @ApiPropertyOptional({ example: UUID })
  @IsOptional()
  @IsUUID()
  zoneId?: string;

  @ApiPropertyOptional({ example: UUID, description: 'Solo los turnos de este repartidor (DeliveryProfile.id)' })
  @IsOptional()
  @IsUUID()
  riderId?: string;

  @ApiPropertyOptional({ type: Boolean, description: 'true = incluye los desactivados' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeInactive?: boolean;
}

// ------------------------------------------------------------------ salida (Swagger)

class ShiftZoneDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ example: 'Sopocachi' }) name: string;
  @ApiProperty({ example: 'SOP' }) code: string;
  @ApiProperty({ example: '#1E88E5' }) color: string;
  @ApiProperty({ example: 'La Paz' }) city: string;
  @ApiProperty({ enum: BolivianDepartment }) department: BolivianDepartment;
}

export class ShiftRiderDto {
  @ApiProperty({ example: UUID, description: 'DeliveryProfile.id' }) id: string;
  @ApiProperty({ example: 'Carlos Mamani' }) displayName: string;
  @ApiProperty({ type: String, nullable: true, example: '+59170000006' }) phone: string | null;
  @ApiProperty({ enum: ['PRIORITY', 'STANDARD'] }) riderType: string;
  @ApiProperty({ enum: ['STAFF', 'ASSOCIATE'], description: 'Personal propio o asociado' }) employmentType: string;
  @ApiProperty({ type: String, nullable: true, example: 'Moto' }) vehicleType: string | null;
  @ApiProperty({ type: String, nullable: true, example: '1234ABC' }) licensePlate: string | null;
  @ApiProperty({ example: true, description: 'Activo y verificado: si es false no recibe trabajo aunque esté en el turno' }) available: boolean;
}

class ShiftOccurrenceDto {
  @ApiProperty({ example: '2026-11-06' }) date: string;
  @ApiProperty({ example: '2026-11-06T13:00:00.000Z' }) startAt: Date;
  @ApiProperty({ example: '2026-11-06T15:00:00.000Z' }) endAt: Date;
}

export class DeliveryShiftDto {
  @ApiProperty({ example: UUID }) id: string;
  @ApiProperty({ enum: ShiftType }) type: ShiftType;
  @ApiProperty({ type: String, nullable: true, example: 'Recojo mañana Sopocachi' }) name: string | null;
  @ApiProperty({ enum: BolivianDepartment }) department: BolivianDepartment;
  @ApiProperty({ example: 'La Paz' }) city: string;
  @ApiProperty({ example: 'LA_PAZ:la paz el alto' }) area: string;
  @ApiProperty({ type: String, nullable: true, example: UUID }) zoneId: string | null;
  @ApiProperty({ type: () => ShiftZoneDto, nullable: true, description: 'null = todas las zonas de la ciudad' }) zone: ShiftZoneDto | null;
  @ApiProperty({ type: [Number], example: [1, 2, 3, 4, 5] }) weekdays: number[];
  @ApiProperty({ example: '09:00' }) startTime: string;
  @ApiProperty({ example: '11:00' }) endTime: string;
  @ApiProperty({ example: true }) isActive: boolean;
  @ApiProperty({ example: false, description: 'El turno está en curso ahora' }) onNow: boolean;
  @ApiProperty({ type: String, nullable: true, example: '2026-11-05', description: 'Último día en que se generaron sus rutas (PICKUP / DELIVERY)' }) lastGeneratedOn: string | null;
  @ApiProperty({ type: Number, nullable: true, example: 60, description: 'Cada cuántos minutos vuelve a generar rutas durante el turno (null = una vez)' }) repeatEveryMinutes: number | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'Última vuelta de generación' }) lastGeneratedAt: string | null;
  @ApiProperty({ type: String, nullable: true, example: '08:45', description: 'Hora en que se arman las rutas del turno (inicio − SHIFT_GENERATION_LEAD_MINUTES). null en PRIORITY' }) generatesAt: string | null;
  @ApiProperty({
    enum: ['DONE', 'PENDING', 'MISSED'],
    nullable: true,
    example: 'PENDING',
    description: 'Generación de HOY: DONE (ya se generó, también con «Generar ahora» después de la hora), PENDING (todavía no), MISSED (el turno terminó sin generarse, p. ej. el servidor estaba apagado). null = prioritario, inactivo o no le toca hoy',
  })
  generationToday: 'DONE' | 'PENDING' | 'MISSED' | null;
  @ApiProperty({ type: () => [ShiftRiderDto] }) riders: ShiftRiderDto[];
  @ApiProperty({ type: () => [ShiftOccurrenceDto], description: 'Próximas fechas (7 días)' }) next: ShiftOccurrenceDto[];
  @ApiProperty() createdAt: Date;
  @ApiProperty() updatedAt: Date;
}

export class ShiftGenerationDto {
  @ApiProperty({ example: 'Se generaron 2 ruta(s) de recojo y 0 de entrega en 1 zona(s)' }) message: string;
  @ApiProperty({ example: 2 }) runs: number;
  @ApiProperty({ example: 2, description: 'Rutas asignadas a repartidores del turno' }) assigned: number;
  @ApiProperty({ type: [String], example: [UUID] }) runIds: string[];
}

export class RiderShiftsResponseDto {
  @ApiProperty({ example: true, description: 'Estoy dentro de un turno ahora' }) onDuty: boolean;
  @ApiProperty({ type: () => DeliveryShiftDto, nullable: true, description: 'El turno en curso' }) current: DeliveryShiftDto | null;
  @ApiProperty({ type: () => [DeliveryShiftDto], description: 'Todos mis turnos activos' }) shifts: DeliveryShiftDto[];
}
