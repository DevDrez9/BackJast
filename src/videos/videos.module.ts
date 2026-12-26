import {
  commentCreatedResponse,
  uploadResponse,
  videoResponse,
} from './video-openapi';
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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Role, VideoAuthorType } from '@prisma/client';
import {
  IsIn,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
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
import {
  VideoCommentsService,
  type VideoViewer,
} from './video-comments.service';

class CaptionDto {
  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150, { message: 'El texto debe tener 150 caracteres o menos.' })
  caption?: string;
}
class UploadDto extends CaptionDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() businessId?: string;
}
class WatchDto {
  @ApiProperty() @IsInt() @Min(0) @Max(2147483647) watchedMs: number;
}
class AuthorsQuery {
  @ApiPropertyOptional({ enum: ['all'] })
  @IsOptional()
  @IsIn(['all'], { message: 'authors debe ser all' })
  authors?: 'all';
}
class FeedQuery extends AuthorsQuery {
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
class CommentQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128) cursor?: string;
}
class CommentDto {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString({ message: 'El comentario debe ser texto.' })
  @MinLength(1, { message: 'El comentario no puede estar vacío.' })
  @MaxLength(200, {
    message: 'El comentario debe tener 200 caracteres o menos.',
  })
  text: string;
}
class AdminVideoQuery extends VideoQuery {
  @ApiPropertyOptional({ enum: VideoAuthorType })
  @IsOptional()
  @IsEnum(VideoAuthorType, {
    message: 'El autor debe ser SELLER, BUYER o ADMIN',
  })
  author?: VideoAuthorType;
}
type Viewer = { userId: string };
@ApiTags('Videos')
@Controller()
export class VideosController {
  constructor(
    private videos: VideosService,
    private feed: FeedService,
    private comments: VideoCommentsService,
  ) {}
  @Post('videos/uploads')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @uploadResponse()
  upload(@CurrentUser() u: Viewer, @Body() dto: UploadDto) {
    return this.videos.upload(u.userId, dto);
  }
  @Post('admin/videos/uploads')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @uploadResponse()
  adminUpload(@CurrentUser() u: Viewer, @Body() dto: CaptionDto) {
    return this.videos.upload(u.userId, dto, true);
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
  @Get('videos/limits')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @videoResponse('limits')
  limits(@CurrentUser() u: Viewer) {
    return this.videos.limits(u.userId);
  }
  @Get('videos/authors/:userId')
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('authorProfile')
  @ApiNotFoundResponse({ description: 'Autor no disponible' })
  authorProfile(@Param('userId') id: string, @CurrentUser() u?: VideoViewer) {
    return this.comments.profile(id, u?.userId);
  }
  @Get('videos/authors/:userId/videos')
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('authorVideos')
  @ApiNotFoundResponse({ description: 'Autor no disponible' })
  authorVideos(
    @Param('userId') id: string,
    @Query() q: VideoQuery,
    @CurrentUser() u?: VideoViewer,
  ) {
    return this.comments.authorVideos(id, q.cursor, u?.userId);
  }
  @Get('videos/:id/comments')
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('comments')
  @ApiNotFoundResponse({ description: 'Video no disponible' })
  listComments(
    @Param('id') id: string,
    @Query() q: CommentQuery,
    @CurrentUser() u?: VideoViewer,
  ) {
    return this.comments.list(id, q.cursor, u);
  }
  @Post('videos/:id/comments')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @commentCreatedResponse()
  @ApiNotFoundResponse({ description: 'Video no disponible' })
  createComment(
    @Param('id') id: string,
    @Body() dto: CommentDto,
    @CurrentUser() u: VideoViewer,
  ) {
    return this.comments.create(id, dto.text, u);
  }
  @Delete('videos/:id/comments/:commentId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @videoResponse('remove')
  @ApiForbiddenResponse({
    description: 'Sin permiso para borrar el comentario',
  })
  @ApiNotFoundResponse({ description: 'Comentario no encontrado en el video' })
  removeComment(
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @CurrentUser() u: VideoViewer,
  ) {
    return this.comments.remove(id, commentId, u);
  }
  @Get('videos/:id')
  @UseGuards(OptionalJwtAuthGuard)
  @videoResponse('detail')
  detail(
    @Param('id') id: string,
    @Query() q: AuthorsQuery,
    @CurrentUser() u?: Viewer,
  ) {
    return this.videos.detail(id, u?.userId, q.authors === 'all');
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
  admin(@CurrentUser() u: Viewer, @Query() q: AdminVideoQuery) {
    return this.videos.list(u.userId, 'admin', undefined, q.cursor, q.author);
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
    return this.feed.page(
      q.tab ?? 'foryou',
      u?.userId,
      q.cursor,
      q.limit,
      q.authors,
    );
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
  providers: [VideosService, FeedService, VideoCommentsService],
  controllers: [VideosController],
})
export class VideosModule {}
