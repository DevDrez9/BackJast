import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { HomeBanner, Prisma } from '@prisma/client';
import type { Cache } from 'cache-manager';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

const CACHE_KEY = 'home:banner';
const CACHE_TTL_MS = 30_000;
type PublicBanner = { id: string; imageUrl: string; endsAt: string };

function adminBanner({ id, imageUrl, startsAt, endsAt }: HomeBanner) {
  return {
    id,
    imageUrl,
    startsAt,
    endsAt,
    isActive: endsAt.getTime() > Date.now(),
  };
}

function bannerPeriod(durationHours: number) {
  const startsAt = new Date();
  const endsAt = new Date(startsAt.getTime() + durationHours * 3_600_000);
  return { startsAt, endsAt };
}

@Injectable()
export class HomeBannerService {
  private readonly logger = new Logger(HomeBannerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    @Inject('CACHE_MANAGER') private readonly cache: Cache,
  ) {}

  async getPublic() {
    let cached = await this.cache.get<{ banner: PublicBanner | null }>(
      CACHE_KEY,
    );
    if (!cached) {
      cached = await this.withLock(async (tx) => {
        const row = await tx.homeBanner.findFirst();
        const banner = row && {
          id: row.id,
          imageUrl: row.imageUrl,
          endsAt: row.endsAt.toISOString(),
        };
        const result = { banner };
        await this.cache.set(CACHE_KEY, result, CACHE_TTL_MS);
        return result;
      });
    }
    const { banner } = cached;
    return {
      banner: banner && Date.parse(banner.endsAt) > Date.now() ? banner : null,
    };
  }

  async getAdmin() {
    const row = await this.prisma.homeBanner.findFirst();
    return { banner: row ? adminBanner(row) : null };
  }

  async replace(imageUrl: string, durationHours: number, createdById: string) {
    if (!this.imageKey(imageUrl)) {
      throw new BadRequestException(
        'Sube la imagen con POST /storage/upload (context=categories)',
      );
    }
    const { row, previous } = await this.withLock(async (tx) => {
      const previous = await tx.homeBanner.findFirst();
      if (previous) await tx.homeBanner.delete({ where: { id: previous.id } });
      const row = await tx.homeBanner.create({
        data: { imageUrl, createdById, ...bannerPeriod(durationHours) },
      });
      return { row, previous };
    });
    await this.changed(previous);
    return { banner: adminBanner(row) };
  }

  async renew(durationHours: number) {
    const row = await this.withLock(async (tx) => {
      const previous = await tx.homeBanner.findFirst();
      if (!previous) throw new NotFoundException('No hay banner de inicio');
      return tx.homeBanner.update({
        where: { id: previous.id },
        data: bannerPeriod(durationHours),
      });
    });
    await this.changed(null);
    return { banner: adminBanner(row) };
  }

  async remove() {
    await this.deleteBanner(false);
    return { deleted: true };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async sweepExpired() {
    await this.deleteBanner(true);
  }

  private async deleteBanner(expiredOnly: boolean) {
    const deleted = await this.withLock(async (tx) => {
      const row = await tx.homeBanner.findFirst({
        where: expiredOnly ? { endsAt: { lte: new Date() } } : undefined,
      });
      if (row) await tx.homeBanner.delete({ where: { id: row.id } });
      return row;
    });
    if (deleted) await this.changed(deleted);
  }

  private async changed(previous: HomeBanner | null) {
    await this.cache.del(CACHE_KEY).catch((error) => this.logger.warn(error));
    if (!previous) return;

    // El borrado externo ocurre tras el commit y el bloqueo cubre la comprobación de reutilización.
    try {
      await this.withLock(
        async (tx) => {
          const current = await tx.homeBanner.findFirst();
          if (
            current &&
            this.imageKey(current.imageUrl) === this.imageKey(previous.imageUrl)
          )
            return;
          await this.storage.deleteFile(previous.imageUrl);
        },
        (Number(this.config.get('STORAGE_TIMEOUT_MS')) || 30_000) + 5_000,
      );
    } catch (error) {
      this.logger.warn(error);
    }
  }

  private imageKey(imageUrl: string) {
    const publicBase = this.config.get<string>('STORAGE_PUBLIC_URL')?.trim();
    const base = URL.parse(
      publicBase ||
        this.config.get<string>('STORAGE_SERVICE_URL') ||
        'http://localhost:3003',
    );
    const url = URL.parse(imageUrl);
    if (
      !base ||
      !url ||
      url.origin !== base.origin ||
      url.username ||
      url.password
    )
      return;
    const prefix = base.pathname.replace(/\/+$/, '') + '/';
    if (!url.pathname.startsWith(prefix)) return;
    const path = url.pathname.slice(prefix.length).replace(/^uploads\//, '');
    if (
      /^categories\/[\w.-]+$/.test(path) &&
      (publicBase || url.pathname.startsWith('/uploads/'))
    )
      return path;
  }

  private withLock<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
    timeout?: number,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(172904816, 2)`;
        return operation(tx);
      },
      { isolationLevel: 'ReadCommitted', timeout },
    );
  }
}
