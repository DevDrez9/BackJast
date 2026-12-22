import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';
import { IsIn, IsNotEmpty, IsString, IsArray, IsOptional, IsUrl, ValidateIf, ArrayMaxSize, MaxLength } from 'class-validator';
import { SupportEntityType } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';

export const REPORT_REASONS = ['SPAM', 'CONTENIDO_INAPROPIADO', 'FRAUDE', 'ACOSO', 'OTRO'] as const;
const CREATE_TICKET_TYPES = ['ORDER', 'REVIEW', 'GENERAL', 'USER', 'PRODUCT', 'LIVE', 'VIDEO'];

export const SUPPORT_TOPICS = ['ACCOUNT', 'PAYOUT', 'RIDER', 'OTHER'] as const;
export type SupportTopicValue = (typeof SUPPORT_TOPICS)[number];

export class CreateTicketDto {
  @ApiProperty({
    enum: CREATE_TICKET_TYPES,
    example: 'ORDER',
    description: 'Tipo de consulta, disputa o entidad reportada',
  })
  @IsIn(CREATE_TICKET_TYPES)
  @IsNotEmpty()
  entityType: SupportEntityType;

  @ApiProperty({
    required: false,
    example: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70',
    description: 'Id de la entidad reportada. Obligatorio salvo en GENERAL',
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

  @ApiProperty({ example: 'SPAM: Publica enlaces engañosos', description: 'Para USER, PRODUCT, LIVE y VIDEO, usa SPAM, CONTENIDO_INAPROPIADO, FRAUDE, ACOSO u OTRO. Puedes añadir texto después de dos puntos.' })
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
