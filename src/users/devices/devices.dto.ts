import { ApiProperty } from '@nestjs/swagger';
import { DevicePlatform } from '@prisma/client';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RegisterDeviceDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ:APA91bH...', description: 'Token de Firebase Cloud Messaging del dispositivo' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token: string;

  @ApiProperty({ enum: DevicePlatform, example: 'ANDROID' })
  @IsEnum(DevicePlatform)
  platform: DevicePlatform;
}
