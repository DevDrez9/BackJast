import { ApiProperty, PickType } from '@nestjs/swagger';
import { CatalogQueryDto } from './catalog-query.dto';

export class FollowersQueryDto extends PickType(CatalogQueryDto, ['cursor', 'limit'] as const) {}

class FollowerStoreDto {
  @ApiProperty() id: string;
  @ApiProperty() storeName: string;
  @ApiProperty({ type: String, nullable: true }) logoUrl: string | null;
  @ApiProperty() followersCount: number;
  @ApiProperty({ description: 'El dueño ya sigue esta tienda' }) isFollowing: boolean;
}

class FollowerDto {
  @ApiProperty() userId: string;
  @ApiProperty() displayName: string;
  @ApiProperty({ type: String, nullable: true }) avatarUrl: string | null;
  @ApiProperty() followedAt: Date;
  @ApiProperty({ type: FollowerStoreDto, nullable: true }) store: FollowerStoreDto | null;
}

export class FollowersResponseDto {
  @ApiProperty({ type: [FollowerDto] }) items: FollowerDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor: string | null;
  @ApiProperty() total: number;
}
