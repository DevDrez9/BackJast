import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

const PUBLIC_UPLOAD_CONTEXTS = ['products', 'profiles', 'chat', 'categories'];

export class UploadContextDto {
  @ApiProperty({ description: 'Contexto de la subida', enum: PUBLIC_UPLOAD_CONTEXTS })
  @IsString()
  @IsNotEmpty()
  @IsIn(PUBLIC_UPLOAD_CONTEXTS)
  context: string;
}
