import { ApiProperty } from '@nestjs/swagger';
import { SaleOfferStatus } from '@prisma/client';
import { IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class CreateSaleOfferDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  quantity: number;

  @ApiProperty({ required: false, format: 'uuid' })
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiProperty({ required: false, type: String })
  @IsOptional()
  @IsString()
  size?: string;
}

class SaleOfferProductDto {
  @ApiProperty() id: string;
  @ApiProperty() title: string;
  @ApiProperty({ nullable: true, type: String }) imageUrl: string | null;
}

class SaleOfferVariantDto {
  @ApiProperty() id: string;
  @ApiProperty() label: string;
}

export class SaleOfferDto {
  @ApiProperty() id: string;
  @ApiProperty() chatSessionId: string;
  @ApiProperty() productId: string;
  @ApiProperty({ type: SaleOfferProductDto }) product: SaleOfferProductDto;
  @ApiProperty({ nullable: true, type: String }) variantId: string | null;
  @ApiProperty({ nullable: true, type: SaleOfferVariantDto }) variant: SaleOfferVariantDto | null;
  @ApiProperty({ nullable: true, type: String }) size: string | null;
  @ApiProperty() quantity: number;
  @ApiProperty({ example: '250.00' }) unitPrice: string;
  @ApiProperty({ example: '250.00' }) subtotal: string;
  @ApiProperty({ example: '2.00' }) serviceFeeAmount: string;
  @ApiProperty({ example: '252.00' }) totalAmount: string;
  @ApiProperty({ enum: SaleOfferStatus }) status: SaleOfferStatus;
  @ApiProperty() expiresAt: Date;
  @ApiProperty({ nullable: true, type: String }) orderId: string | null;
  @ApiProperty() createdAt: Date;
}
