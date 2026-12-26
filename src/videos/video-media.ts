import {
  Module,
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, VideoAuthorType } from '@prisma/client';
import { createHmac, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  LIVES_SIG_HEADER,
  LIVES_TS_HEADER,
  signLivesBody,
} from '../lives/lives-security.util';

export const hour = 3600000;
export const videoDays = 7;
export const videoLifetime = videoDays * 24 * hour;
export const videoLimits = {
  SELLER: { maxActive: 10, maxDurationSec: 180, maxBytes: 600 * 1024 ** 2 },
  BUYER: { maxActive: 3, maxDurationSec: 60, maxBytes: 300 * 1024 ** 2 },
  ADMIN: { maxActive: 20, maxDurationSec: 180, maxBytes: 600 * 1024 ** 2 },
} satisfies Record<
  VideoAuthorType,
  { maxActive: number; maxDurationSec: number; maxBytes: number }
>;
const chatLimits = { maxDurationSec: 15, maxBytes: 80 * 1024 ** 2 };
export const pending = {
  deletedAt: null,
  status: { in: ['UPLOADING', 'PROCESSING'] },
} satisfies Prisma.StoreVideoWhereInput;
export type VideoEvent = {
  videoId: string;
  purpose: 'CHAT' | 'STORE';
  status: 'READY' | 'FAILED';
  reason?: string;
  videoUrl?: string;
  posterUrl?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  sizeBytes?: number;
};

function origin() {
  const raw = process.env.VIDEOS_PUBLIC_URL || process.env.LIVES_SERVICE_URL;
  if (!raw || !/^https?:\/\//.test(raw))
    throw new ServiceUnavailableException('Videos no disponibles');
  return new URL(raw).origin;
}

export function uploadTicket(
  sub: string,
  purpose: VideoEvent['purpose'],
  authorType: VideoAuthorType = 'SELLER',
) {
  const secret = process.env.LIVES_TOKEN_SECRET;
  if (!secret || !process.env.LIVES_SERVICE_SECRET)
    throw new ServiceUnavailableException('Videos no disponibles');
  const videoId = randomUUID(),
    iat = Math.floor(Date.now() / 1000),
    exp = iat + 1800;
  const { maxBytes, maxDurationSec } =
    purpose === 'STORE' ? videoLimits[authorType] : chatLimits;
  const payload = {
    sub,
    videoId,
    purpose,
    maxBytes,
    maxDurationMs: maxDurationSec * 1000,
    iss: 'back-market',
    aud: 'videos',
    iat,
    exp,
  };
  const raw = [{ alg: 'HS256', typ: 'JWT' }, payload]
    .map((x) => Buffer.from(JSON.stringify(x)).toString('base64url'))
    .join('.');
  const token =
    raw + '.' + createHmac('sha256', secret).update(raw).digest('base64url');
  return {
    videoId,
    uploadUrl: origin() + '/videos-api/v1/uploads/' + videoId,
    token,
    maxBytes,
    maxDurationSec,
    expiresAt: new Date(exp * 1000),
  };
}

export function readyMedia(e: VideoEvent, authorType?: VideoAuthorType) {
  const path = origin() + '/media/v/' + e.videoId;
  const { width, height, durationMs, sizeBytes, videoUrl, posterUrl } = e;
  const { maxDurationSec } = authorType ? videoLimits[authorType] : chatLimits;
  if (
    videoUrl !== path + '.mp4' ||
    posterUrl !== path + '.jpg' ||
    ![width, height, durationMs, sizeBytes].every(
      (x) => Number.isSafeInteger(x) && x! > 0 && x! <= 2147483647,
    ) ||
    Math.min(width!, height!) > (e.purpose === 'STORE' ? 1080 : 720) ||
    durationMs! > maxDurationSec * 1000 + 500
  )
    throw new BadRequestException('Datos de video inválidos');
  return {
    width: width!,
    height: height!,
    durationMs: durationMs!,
    sizeBytes: sizeBytes!,
    videoUrl,
    posterUrl,
  };
}

@Injectable()
export class VideoCleanup {
  constructor(private db: PrismaService) {}
  async remove(id: string) {
    await this.db.videoDeletion.upsert({
      where: { id },
      create: { id },
      update: {},
    });
    return this.retry(id);
  }
  private async retry(id: string) {
    const secret = process.env.LIVES_SERVICE_SECRET;
    if (!secret) return false;
    const ts = String(Math.floor(Date.now() / 1000));
    try {
      const res = await fetch(
        origin() + '/videos-api/v1/videos/' + encodeURIComponent(id),
        {
          method: 'DELETE',
          redirect: 'error',
          headers: {
            [LIVES_TS_HEADER]: ts,
            [LIVES_SIG_HEADER]: signLivesBody(secret, ts, ''),
          },
          signal: AbortSignal.timeout(5000),
        },
      );
      if (res.status !== 204) return false;
    } catch {
      return false;
    }
    await this.db.$transaction([
      this.db.storeVideo.deleteMany({ where: { id } }),
      this.db.chatVideo.deleteMany({ where: { id } }),
      this.db.videoDeletion.deleteMany({ where: { id } }),
    ]);
    return true;
  }
  async account(userId: string) {
    const authored = { OR: [{ seller: { userId } }, { authorId: userId }] };
    const [store, chat] = await Promise.all([
      this.db.storeVideo.findMany({
        where: authored,
        select: { id: true },
      }),
      this.db.chatVideo.findMany({
        where: {
          OR: [
            { userId },
            { session: { seller: { userId } } },
            { session: { buyer: { userId } } },
          ],
        },
        select: { id: true },
      }),
    ]);
    await this.drain([...store, ...chat]);
  }
  private async drain(rows: { id: string }[]) {
    const ids = [...new Set(rows.map((r) => r.id))];
    for (let i = 0; i < ids.length; i += 4)
      await Promise.all(ids.slice(i, i + 4).map((id) => this.remove(id)));
  }
  @Cron(CronExpression.EVERY_HOUR, { waitForCompletion: true })
  async sweep() {
    const now = Date.now();
    const stale = [
      { status: 'FAILED', updatedAt: { lt: new Date(now - 24 * hour) } },
      { ...pending, createdAt: { lt: new Date(now - 2 * hour) } },
    ] as const satisfies Prisma.StoreVideoWhereInput[];
    // Marcar primero impide que un aviso tardío publique un archivo en limpieza.
    await this.db.storeVideo.updateMany({
      where: {
        deletedAt: null,
        OR: [
          ...stale,
          { expiresAt: { lte: new Date(now) } },
          { seller: { deletedAt: { not: null } } },
          { author: { deletedAt: { not: null } } },
        ],
      },
      data: { deletedAt: new Date(now) },
    });
    await this.db.chatVideo.updateMany({
      where: {
        deletedAt: null,
        OR: [
          ...stale,
          { user: { deletedAt: { not: null } } },
          { session: { seller: { deletedAt: { not: null } } } },
          { session: { buyer: { deletedAt: { not: null } } } },
        ],
      },
      data: { deletedAt: new Date(now) },
    });
    const args = { where: { deletedAt: { not: null } }, select: { id: true } };
    const rows = await Promise.all([
      this.db.storeVideo.findMany(args),
      this.db.chatVideo.findMany(args),
      this.db.videoDeletion.findMany({ select: { id: true } }),
    ]);
    await this.drain(rows.flat());
  }
}

@Module({ providers: [VideoCleanup], exports: [VideoCleanup] })
export class VideoCleanupModule {}
