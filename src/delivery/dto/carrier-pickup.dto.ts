import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Llegó a la ciudad destino. En una ciudad sin delivery: dónde lo recoge el comprador. */
export class CarrierArrivedDto {
  @ApiPropertyOptional({ example: 'Trans Copacabana, Terminal de Buses de Oruro, oficina 12', description: 'Oficina de la transportadora donde se recoge (carrierPickup)' })
  @IsOptional() @IsString() @MaxLength(200)
  carrierOffice?: string;
}

export class CarrierCollectedDto {
  @ApiPropertyOptional({ example: 'Comprobante de entrega de la transportadora N° 4521' })
  @IsOptional() @IsString() @MaxLength(200)
  note?: string;
}
