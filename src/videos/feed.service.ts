import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from '../common/redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { LivesService, LIVE_LIST_INCLUDE } from '../lives/lives.service';
import { normalizeText, rankLives } from '../lives/live-recommendations.util';
import { ready, videoDto, videoInclude, visibleSeller } from './videos.service';
import { hour } from './video-media';

type Tab = 'foryou' | 'following' | 'lives';
type Candidate = { id: string; sellerId: string; live: boolean; score: number };
export function feedScore(
  ageHours: number,
  views: number,
  likes: number,
  shares: number,
  followed: boolean,
  interest: boolean,
  affinity: boolean,
  seen: boolean,
) {
  return (
    (4 + Math.log2(1 + views + 3 * likes + 5 * shares)) /
      (1 + Math.max(0, ageHours) / 24) +
    6 * Number(followed) +
    4 * Number(interest) +
    3 * Number(affinity) -
    12 * Number(seen)
  );
}
export function mix(rows: Candidate[]) {
  const sorted = [...rows].sort(
    (a, b) => b.score - a.score || a.id.localeCompare(b.id),
  );
  const queues = [
    sorted.filter((x) => x.live).reverse(),
    sorted.filter((x) => !x.live).reverse(),
  ];
  const result: Candidate[] = [];
  let turn = Number(!sorted[0]?.live);
  while (queues[0].length || queues[1].length) {
    const last = result.at(-1)?.sellerId;
    const avoid = last && result.at(-2)?.sellerId === last ? last : null;
    let picked = false;
    for (const i of [turn, 1 - turn]) {
      let j = queues[i].length - 1;
      while (j >= 0 && queues[i][j].sellerId === avoid) j--;
      if (j < 0) continue;
      result.push(...queues[i].splice(j, 1));
      turn = 1 - i;
      picked = true;
      break;
    }
    if (!picked) break;
  }
  return result;
}

type Snapshot = { userId: string; tab: Tab; ids: string[] };
@Injectable()
export class FeedService {
  constructor(
    private db: PrismaService,
    private lives: LivesService,
    private redis: RedisService,
  ) {}
  private cache?: { until: number; data: ReturnType<FeedService['load']> };
  private local = new Map<string, { until: number; value: Snapshot }>();
  private async load() {
    const [videos, lives] = await Promise.all([
      this.db.storeVideo.findMany({
        where: ready(),
        orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          sellerId: true,
          publishedAt: true,
          caption: true,
          likesCount: true,
          viewCount: true,
          sharesCount: true,
          seller: { select: { storeCategoryId: true } },
          product: {
            select: {
              title: true,
              subcategory: { select: { categoryId: true } },
            },
          },
        },
      }),
      this.db.live.findMany({
        where: { status: 'LIVE' },
        select: {
          id: true,
          sellerId: true,
          startedAt: true,
          title: true,
          categoryId: true,
          viewerCount: true,
          likesCount: true,
          tags: true,
          seller: { select: { storeName: true } },
          products: {
            where: { isActive: true },
            take: 30,
            select: {
              product: {
                select: {
                  title: true,
                  subcategory: { select: { categoryId: true } },
                },
              },
            },
          },
        },
      }),
    ]);
    return { videos, lives };
  }
  private candidates() {
    if (!this.cache || this.cache.until < Date.now()) {
      const data = this.load();
      this.cache = { data, until: Date.now() + 45000 };
      data.catch(() => {
        if (this.cache?.data === data) this.cache = undefined;
      });
    }
    return this.cache.data;
  }
  private async order(
    tab: Tab,
    userId: string | undefined,
    visible: Awaited<ReturnType<typeof visibleSeller>>,
  ) {
    const now = new Date();
    const [{ videos, lives }, signals, views, sales, stores] =
      await Promise.all([
        this.candidates(),
        userId ? this.lives.recommendationSignals(userId, now) : undefined,
        userId
          ? this.db.storeVideoView.findMany({
              where: { userId },
              select: {
                videoId: true,
                watchedMs: true,
                video: { select: { sellerId: true } },
              },
            })
          : [],
        userId
          ? this.db.chatSession.findMany({
              where: { buyer: { userId }, stage: 'VENTA_CONCLUIDA' },
              orderBy: { updatedAt: 'desc' },
              take: 100,
              select: {
                product: {
                  select: { subcategory: { select: { categoryId: true } } },
                },
              },
            })
          : [],
        this.db.sellerProfile.findMany({
          where: visible,
          select: { id: true },
        }),
      ]);
    const following = new Set(signals?.following);
    const eligible = new Set(
      stores
        .filter((x) => tab !== 'following' || following.has(x.id))
        .map((x) => x.id),
    );
    const categories = new Map(signals?.categories);
    for (const sale of sales) {
      const id = sale.product?.subcategory.categoryId;
      if (id) categories.set(id, (categories.get(id) ?? 0) + 1);
    }
    const active = lives
      .filter((l) => eligible.has(l.sellerId))
      .map((l) => ({
        ...l,
        storeName: l.seller.storeName,
        productTitles: l.products.map((x) => x.product.title),
        productCategoryIds: l.products.map(
          (x) => x.product.subcategory.categoryId,
        ),
      }));
    if (tab === 'lives') {
      const ranked = rankLives(
        active,
        { ...signals, categories, terms: [] },
        active.length,
        'live',
        now,
      );
      return [...new Set([...ranked, ...active].map((l) => 'L' + l.id))];
    }
    const affinity = new Set([
      ...(signals?.affinity ?? []),
      ...[...views].filter((v) => v.watchedMs > 0).map((v) => v.video.sellerId),
    ]);
    const seen = new Set(views.map((v) => v.videoId));
    const terms = new Set(signals?.searches.flatMap((s) => s.terms));
    for (const s of signals?.searches ?? [])
      if (s.categoryId) categories.set(s.categoryId, 1);
    const score = (
      seller: string,
      date: Date | null,
      n: number,
      likes: number,
      shares: number,
      ids: (string | null | undefined)[],
      title: string,
      watched: boolean,
    ) => {
      const interest =
        ids.some((id) => id && categories.has(id)) ||
        (!!terms.size &&
          normalizeText(title)
            .split(' ')
            .some((t) => terms.has(t)));
      return feedScore(
        date ? (+now - +date) / hour : 0,
        n,
        likes,
        shares,
        following.has(seller),
        interest,
        affinity.has(seller),
        watched,
      );
    };
    return mix([
      ...active.map((l) => ({
        id: 'L' + l.id,
        sellerId: l.sellerId,
        live: true,
        score: score(
          l.sellerId,
          l.startedAt,
          l.viewerCount,
          l.likesCount,
          0,
          [l.categoryId, ...l.productCategoryIds],
          [l.title, ...l.tags, ...l.productTitles].join(' '),
          false,
        ),
      })),
      ...videos
        .filter((v) => eligible.has(v.sellerId))
        .map((v) => ({
          id: 'V' + v.id,
          sellerId: v.sellerId,
          live: false,
          score: score(
            v.sellerId,
            v.publishedAt,
            v.viewCount,
            v.likesCount,
            v.sharesCount,
            [v.product?.subcategory.categoryId, v.seller.storeCategoryId],
            [v.caption, v.product?.title].join(' '),
            seen.has(v.id),
          ),
        })),
    ]).map((x) => x.id);
  }
  async page(tab: Tab, userId?: string, cursor?: string, limit = 15) {
    if (tab === 'following' && !userId)
      throw new UnauthorizedException(
        'Inicia sesión para ver las tiendas que sigues',
      );
    const seller = await visibleSeller(this.db, userId);
    const [key, offset = '0', prev = '', penultimate = ''] = cursor?.split(
      ':',
    ) ?? [randomUUID()];
    let snapshot: Snapshot | undefined;
    if (cursor) {
      const fallback = this.local.get(key);
      snapshot =
        (fallback && fallback.until > Date.now()
          ? fallback.value
          : await this.redis.getJson<Snapshot>('feed:' + key)) ?? undefined;
      if (
        !snapshot ||
        snapshot.tab !== tab ||
        snapshot.userId !== (userId ?? '')
      )
        throw new BadRequestException('Actualiza el feed');
    } else
      snapshot = {
        userId: userId ?? '',
        tab,
        ids: await this.order(tab, userId, seller),
      };
    const ids = snapshot.ids.slice(+offset, +offset + limit * 3);
    const byType = (type: string) =>
      ids.filter((id) => id.startsWith(type)).map((id) => id.slice(1));
    const videoIds = byType('V'),
      liveIds = byType('L');
    const [videos, lives, likes, follows, reminders] = await Promise.all([
      this.db.storeVideo.findMany({
        where: { id: { in: videoIds }, ...ready(), seller },
        include: videoInclude,
      }),
      this.db.live.findMany({
        where: { id: { in: liveIds }, status: 'LIVE', seller },
        include: LIVE_LIST_INCLUDE,
      }),
      userId
        ? this.db.storeVideoLike.findMany({
            where: { userId, videoId: { in: videoIds } },
          })
        : [],
      userId
        ? this.db.storeFollow.findMany({
            where: { userId },
            select: { sellerId: true },
          })
        : [],
      userId
        ? this.db.liveReminder.findMany({
            where: { userId, liveId: { in: liveIds } },
            select: { liveId: true },
          })
        : [],
    ]);
    const flags = {
      following: new Set(follows.map((f) => f.sellerId)),
      reminded: new Set(reminders.map((r) => r.liveId)),
    };
    const liked = new Set(likes.map((x) => x.videoId));
    type Item =
      | { type: 'VIDEO'; video: ReturnType<typeof videoDto> }
      | { type: 'LIVE'; live: ReturnType<LivesService['listView']> };
    const rows = new Map<string, { sellerId: string; item: Item }>([
      ...videos.map(
        (v) =>
          [
            'V' + v.id,
            {
              sellerId: v.sellerId,
              item: {
                type: 'VIDEO' as const,
                video: videoDto(
                  v,
                  userId,
                  liked.has(v.id),
                  flags.following.has(v.sellerId),
                ),
              },
            },
          ] as const,
      ),
      ...lives.map(
        (l) =>
          [
            'L' + l.id,
            {
              sellerId: l.sellerId,
              item: {
                type: 'LIVE' as const,
                live: this.lives.listView(l, userId ? flags : undefined),
              },
            },
          ] as const,
      ),
    ] as const);
    const items: Item[] = [];
    let next = +offset,
      last = prev,
      before = penultimate;
    for (const id of ids) {
      next++;
      const row = rows.get(id);
      if (
        !row ||
        (tab === 'following' && !flags.following.has(row.sellerId)) ||
        (tab !== 'lives' && last === before && last === row.sellerId)
      )
        continue;
      items.push(row.item);
      before = last;
      last = row.sellerId;
      if (items.length === limit) break;
    }
    const nextCursor =
      next < snapshot.ids.length ? [key, next, last, before].join(':') : null;
    if (
      !cursor &&
      nextCursor &&
      !(await this.redis.setJson('feed:' + key, snapshot, 900))
    ) {
      if (this.local.size >= 500)
        this.local.delete(this.local.keys().next().value!);
      this.local.set(key, { until: Date.now() + 900000, value: snapshot });
    }
    return { items, nextCursor };
  }
}
