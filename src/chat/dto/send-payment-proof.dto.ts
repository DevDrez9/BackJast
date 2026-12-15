import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUrl, MaxLength } from 'class-validator';

export class SendPaymentProofDto {
  @ApiProperty({ description: 'URL devuelta por POST /storage/upload con contexto chat', format: 'uri', maxLength: 2048 })
  @IsString()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  imageUrl: string;
}
