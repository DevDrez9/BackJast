import { ApiProperty } from '@nestjs/swagger';
import { LEGAL_VERSIONS } from '../../legal/legal-versions';

class DocumentAcceptanceDto {
  @ApiProperty() version: string;
  @ApiProperty() acceptedAt: Date;
}

class ImageUseConsentDto {
  @ApiProperty() granted: boolean;
  @ApiProperty() version: string;
  @ApiProperty() updatedAt: Date;
}

class CurrentLegalVersionsDto {
  @ApiProperty({ example: LEGAL_VERSIONS.TERMS }) terms: string;
  @ApiProperty({ example: LEGAL_VERSIONS.PRIVACY }) privacy: string;
  @ApiProperty({ example: LEGAL_VERSIONS.IMAGE_USE }) imageUse: string;
}

export class UserConsentsResponseDto {
  @ApiProperty({ type: DocumentAcceptanceDto, nullable: true })
  terms: DocumentAcceptanceDto | null;

  @ApiProperty({ type: DocumentAcceptanceDto, nullable: true })
  privacy: DocumentAcceptanceDto | null;

  @ApiProperty({ type: ImageUseConsentDto, nullable: true })
  imageUse: ImageUseConsentDto | null;

  @ApiProperty({ type: CurrentLegalVersionsDto })
  currentVersions: CurrentLegalVersionsDto;
}
