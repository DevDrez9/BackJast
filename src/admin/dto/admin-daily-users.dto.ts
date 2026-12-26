import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export class AdminDailyUsersQueryDto {
  @ApiPropertyOptional({ enum: ['7', '30', '90'], default: '30' })
  @IsOptional()
  @IsIn(['7', '30', '90'], { message: 'days debe ser 7, 30 o 90' })
  days?: '7' | '30' | '90';
}
