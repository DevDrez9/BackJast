import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { IsInt, IsUrl, Max, Min } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { UPLOAD_URL_OPTIONS } from '../common/validation/url-options';
import { HomeBannerService } from './home-banner.service';

class BannerDurationDto {
  @ApiProperty({ minimum: 1, maximum: 2160 })
  @IsInt()
  @Min(1)
  @Max(2160)
  durationHours: number;
}

class CreateHomeBannerDto extends BannerDurationDto {
  @ApiProperty({ description: 'URL de la imagen 3:2, recomendada 1500x1000' })
  @IsUrl(UPLOAD_URL_OPTIONS)
  imageUrl: string;
}

@ApiTags('Home')
@Controller('home/banner')
export class HomeBannerController {
  constructor(private readonly banners: HomeBannerService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get() {
    return this.banners.getPublic();
  }
}

@ApiTags('Home')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('admin/home-banner')
export class AdminHomeBannerController {
  constructor(private readonly banners: HomeBannerService) {}

  @Get()
  get() {
    return this.banners.getAdmin();
  }

  @Post()
  replace(
    @Body() dto: CreateHomeBannerDto,
    @CurrentUser() user: { userId: string },
  ) {
    return this.banners.replace(dto.imageUrl, dto.durationHours, user.userId);
  }

  @Patch()
  renew(@Body() dto: BannerDurationDto) {
    return this.banners.renew(dto.durationHours);
  }

  @Delete()
  remove() {
    return this.banners.remove();
  }
}
