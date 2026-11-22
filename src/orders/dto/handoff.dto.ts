import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { ListOrdersQueryDto } from './list-orders.dto';

export class RejectReceiptDto {
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(5, 500)
  reason: string;
}

export class MarkNotDeliveredDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PendingHandoffQueryDto extends ListOrdersQueryDto {
  @ApiProperty({ enum: ['buyer', 'seller'] })
  @IsIn(['buyer', 'seller'])
  role: 'buyer' | 'seller';
}

class HandoffProductDto {
  @ApiProperty() id: string;
  @ApiProperty() title: string;
  @ApiProperty({ type: [String] }) imageUrls: string[];
  @ApiProperty() sellerId: string;
}

class HandoffCounterpartDto {
  @ApiProperty() id: string;
  @ApiPropertyOptional({ nullable: true }) displayName?: string | null;
  @ApiPropertyOptional() storeName?: string;
  @ApiPropertyOptional({ nullable: true }) logoUrl?: string | null;
}

class PendingHandoffItemDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: ['SELLER', 'BUYER', 'BOTH'] }) missing: string;
  @ApiProperty() canRequestReview: boolean;
  @ApiProperty({ type: String, nullable: true }) chatId: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) sellerDeliveredAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) buyerConfirmedAt: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) reviewRequestedAt: string | null;
  @ApiProperty({ type: HandoffProductDto }) product: HandoffProductDto;
  @ApiProperty({ type: HandoffCounterpartDto }) counterpart: HandoffCounterpartDto;
}

export class PendingHandoffResponseDto {
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() total: number;
  @ApiProperty({ type: [PendingHandoffItemDto] }) data: PendingHandoffItemDto[];
}

export class NotDeliveredResponseDto {
  @ApiProperty() orderId: string;
  @ApiProperty({ enum: ['REFUNDED'] }) paymentStatus: string;
  @ApiProperty({ example: '150.50' }) refundedAmount: string;
}

export class HandoffReviewResponseDto {
  @ApiProperty() orderId: string;
  @ApiProperty() ticketId: string;
  @ApiProperty({ type: String, format: 'date-time' }) reviewRequestedAt: string;
}
