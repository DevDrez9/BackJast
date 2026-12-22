import { uploadResponse, videoResponse } from './video-openapi';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../lives/optional-jwt.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import {
  LIVES_SIG_HEADER,
  LIVES_TS_HEADER,
  verifyLivesSignature,
} from '../lives/lives-security.util';
import { ChatModule } from '../chat/chat.module';
import { LivesModule } from '../lives/lives.module';
import { VideoCleanupModule, type VideoEvent } from './video-media';
import { VideosService } from './videos.service';
import { FeedService } from './feed.service';

class UploadDto {
  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  caption?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() businessId?: string;
}
class WatchDto {
  @ApiProperty() @IsInt() @Min(0) @Max(2147483647) watchedMs: number;
}
class FeedQuery {
  @ApiPropertyOptional({ enum: ['foryou', 'following', 'lives'] })
  @IsOptional()
  @IsIn(['foryou', 'following', 'lives'])
  tab?: 'foryou' | 'following' | 'lives';
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-f0-9-]{36}:\d{1,9}:[\w-]{0,64}:[\w-]{0,64}$/)
  cursor?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
class VideoQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() cursor?: string;
}
type Viewer = { userId: string };
@ApiTags('Videos')
@Controller()
export class VideosController {
  constructor(
    private videos: VideosService,
    private feed: FeedService,
  ) {}
  @Post('videos/uploads')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @uploadResponse()
  upload(@CurrentUser() u: Viewer, @Body() dto: UploadDto) {
    return this.videos.upload(u.userId, dto);
  }
  @Post('chat/sessions/:sessionId/videos/uploads')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @uploadResponse()
  chat(@CurrentUser() u: Viewer, @Param('sessionId') id: string) {
    return this.videos.chatUpload(u.userId, id);
  }
  @Get('videos/mine')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @videoResponse('private')
  mine(@CurrentUser() u: Viewer, @Query() q: VideoQuery) {
    return this.videos.list(u.userId, 'mine', undefined, q.cursor);
  }
  @Get('videos/:id')
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('detail')
  detail(@Param('id') id: string, @CurrentUser() u?: Viewer) {
    return this.videos.detail(id, u?.userId);
  }
  @Get('stores/:sellerId/videos')
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('store')
  store(
    @Param('sellerId') id: string,
    @Query() q: VideoQuery,
    @CurrentUser() u?: Viewer,
  ) {
    return this.videos.list(u?.userId, 'store', id, q.cursor);
  }
  @Delete('videos/:id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @videoResponse('remove')
  remove(@Param('id') id: string, @CurrentUser() u: Viewer) {
    return this.videos.remove(id, u.userId);
  }
  @Post('videos/:id/view')
  @HttpCode(200)
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('view')
  view(
    @Param('id') id: string,
    @Body() dto: WatchDto,
    @Req() req: Request,
    @CurrentUser() u?: Viewer,
  ) {
    return this.videos.interact(
      id,
      u?.userId,
      'view',
      dto.watchedMs,
      req.ip + '|' + req.get('user-agent'),
    );
  }
  @Post('videos/:id/like')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @videoResponse('like')
  like(@Param('id') id: string, @CurrentUser() u: Viewer) {
    return this.videos.interact(id, u.userId, 'like');
  }
  @Delete('videos/:id/like')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @videoResponse('like')
  unlike(@Param('id') id: string, @CurrentUser() u: Viewer) {
    return this.videos.interact(id, u.userId, 'unlike');
  }
  @Post('videos/:id/share')
  @HttpCode(200)
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('share')
  share(@Param('id') id: string, @CurrentUser() u?: Viewer) {
    return this.videos.interact(id, u?.userId, 'share');
  }
  @Get('admin/videos')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @videoResponse('private')
  admin(@CurrentUser() u: Viewer, @Query() q: VideoQuery) {
    return this.videos.list(u.userId, 'admin', undefined, q.cursor);
  }
  @Delete('admin/videos/:id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @videoResponse('remove')
  adminRemove(@Param('id') id: string) {
    return this.videos.remove(id);
  }
  @Get('feed')
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('feed')
  page(@Query() q: FeedQuery, @CurrentUser() u?: Viewer) {
    return this.feed.page(q.tab ?? 'foryou', u?.userId, q.cursor, q.limit);
  }
  @Post('internal/videos/events')
  @ApiExcludeEndpoint()
  @SkipThrottle()
  @HttpCode(200)
  event(
    @Req() req: RawBodyRequest<Request>,
    @Headers(LIVES_TS_HEADER) ts: string,
    @Headers(LIVES_SIG_HEADER) sig: string,
    @Body() event: VideoEvent,
  ) {
    if (
      !verifyLivesSignature(
        process.env.LIVES_SERVICE_SECRET ?? '',
        ts,
        req.rawBody,
        sig,
      )
    )
      throw new UnauthorizedException('Firma inválida');
    return this.videos.event(event);
  }
}
@Module({
  imports: [ChatModule, LivesModule, VideoCleanupModule],
  providers: [VideosService, FeedService],
  controllers: [VideosController],
})
export class VideosModule {}
