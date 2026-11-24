import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';
import { IsIn, IsNotEmpty, IsString, IsArray, IsOptional, IsUrl, ValidateIf, ArrayMaxSize, MaxLength } from 'class-validator';
import { SupportEntityType } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';

export const SUPPORT_TOPICS = ['ACCOUNT', 'PAYOUT', 'RIDER', 'OTHER'] as const;
export type SupportTopicValue = (typeof SUPPORT_TOPICS)[number];

export class CreateTicketDto {
  @ApiProperty({
    enum: ['ORDER', 'REVIEW', 'GENERAL'],
    example: 'ORDER',
    description: 'ORDER (disputa de una orden), REVIEW (reportar una reseña) o GENERAL (consulta sin pedido ni reseña: cuenta, cobros, repartidor, otro)',
  })
  @IsIn(['ORDER', 'REVIEW', 'GENERAL'])
  @IsNotEmpty()
  entityType: SupportEntityType;

  @ApiProperty({
    required: false,
    example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70',
    description: 'Id de la orden o de la reseña. Obligatorio en ORDER y REVIEW; en GENERAL se ignora',
  })
  @ValidateIf((o: CreateTicketDto) => o.entityType !== 'GENERAL')
  @IsString()
  @IsNotEmpty()
  relatedEntityId?: string;

  @ApiProperty({
    required: false,
    enum: SUPPORT_TOPICS,
    example: 'ACCOUNT',
    description: 'Solo GENERAL (obligatorio): ACCOUNT (cuenta), PAYOUT (cobros de la tienda / pago que no aparece), RIDER (solicitud de repartidor), OTHER',
  })
  @ValidateIf((o: CreateTicketDto) => o.entityType === 'GENERAL')
  @IsIn(SUPPORT_TOPICS as unknown as string[], { message: 'topic debe ser ACCOUNT, PAYOUT, RIDER u OTHER' })
  topic?: SupportTopicValue;

  @ApiProperty({ example: 'El producto llegó dañado', description: 'Se le quitan etiquetas HTML y se recorta a 1000 caracteres' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  reason: string;

  @ApiProperty({ required: false, type: [String], example: ['http://localhost:3003/uploads/documents/uuid.webp'], description: 'URLs de evidencia subidas antes con /storage/upload (máx. 10)' })
  @IsArray()
  @ArrayMaxSize(10)
  @IsUrl(UPLOAD_URL_OPTIONS, { each: true, message: 'Cada imagen debe ser una URL válida' })
  @IsOptional()
  imageUrls?: string[];
}
