import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, Length } from 'class-validator';

export class LiveWordsDto {
  @ApiProperty({ type: [String], maxItems: 100 })
  @Transform(({ value }) => Array.isArray(value)
    ? value.map(word => typeof word === 'string' ? word.trim().toLowerCase() : word)
    : value)
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  words: string[];
}
