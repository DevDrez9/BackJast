import { IsNotEmpty, IsNumber, IsString, Max, Min, IsOptional, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateReviewDto {
  @ApiProperty({ example: 5, description: 'Calificación de 1 a 5 estrellas' })
  @IsNumber()
  @Min(1)
  @Max(5)
  @IsNotEmpty()
  rating: number;

  @ApiProperty({ example: 'Excelente producto y atención', required: false, maxLength: 1000 })
  @IsString()
  @IsOptional()
  @MaxLength(1000, { message: 'El comentario no puede superar los 1000 caracteres' })
  comment?: string;
}
