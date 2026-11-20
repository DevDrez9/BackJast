import { ApiProperty } from '@nestjs/swagger';
import { ViewTarget } from '@prisma/client';
import { IsEnum, IsUUID } from 'class-validator';

export class RecordViewDto {
  @ApiProperty({ enum: ViewTarget, example: 'PRODUCT' })
  @IsEnum(ViewTarget)
  type: ViewTarget;

  @ApiProperty({ description: 'Product.id o SellerProfile.id' })
  @IsUUID()
  id: string;
}
