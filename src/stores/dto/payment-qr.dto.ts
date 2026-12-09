import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, IsUrl } from 'class-validator';
import { UPLOAD_URL_OPTIONS } from '../../common/validation/url-options';

export class UpdatePaymentQrDto {
  @ApiProperty({ format: 'uri', description: 'URL devuelta por POST /storage/upload con context=profiles' })
  @IsUrl(UPLOAD_URL_OPTIONS, { message: 'La imagen debe ser una URL válida' })
  imageUrl: string;

  @ApiProperty({ format: 'date-time', description: 'Fecha futura, con un máximo de dos años' })
  @IsISO8601({ strict: true, strictSeparator: true })
  expiresAt: string;
}

export class PaymentQrDto {
  @ApiProperty({ type: String, format: 'uri', nullable: true })
  imageUrl: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt: string | null;

  @ApiProperty()
  expired: boolean;
}
