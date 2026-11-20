import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UploadContextDto {
  @ApiProperty({ description: 'Contexto de la subida', enum: ['products', 'profiles', 'chat', 'documents', 'categories'] })
  @IsString()
  @IsNotEmpty()
  @IsIn(['products', 'profiles', 'chat', 'documents', 'categories'])
  context: string;
}
