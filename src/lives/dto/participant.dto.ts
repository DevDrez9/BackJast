import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
class ParticipantStoreDto {
  @ApiProperty() sellerId: string;
  @ApiProperty() storeName: string;
  @ApiProperty({ type: String, nullable: true }) logoUrl: string | null;
  @ApiProperty({ type: String, nullable: true }) city: string | null;
  @ApiProperty() followersCount: number;
  @ApiProperty() productsCount: number;
  @ApiProperty() rating: number;
  @ApiProperty() reviewsCount: number;
  @ApiProperty() isVerified: boolean;
  @ApiProperty() isFollowing: boolean;
}
export class ParticipantDto {
  @ApiProperty() userId: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: String, nullable: true }) avatarUrl: string | null;
  @ApiProperty() memberSince: Date;
  @ApiProperty() followingCount: number;
  @ApiProperty({ type: ParticipantStoreDto, nullable: true }) store: ParticipantStoreDto | null;
  @ApiPropertyOptional() isFollowing?: boolean;
  @ApiPropertyOptional() followersCount?: number;
}
