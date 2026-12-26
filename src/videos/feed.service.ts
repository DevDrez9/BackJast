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
import { videoDto, videoInclude } from './videos.service';
import {
  otherVideos,
  ready,
  visibleSeller,
  visibleVideos,
} from './video-visibility';
import { hour } from './video-media';
import { followedPeople, personFollows } from '../users/user-follow.util';

type Tab = 'foryou' | 'following' | 'lives';
type Candidate = { id: string; ownerKey: string; live: boolean; score: number };
type ForYouCandidate = Candidate & { seen: boolean };
const ownerKey = (video: {
  sellerId: string | null;
  authorId: string | null;
}) => video.sellerId ?? `user-${video.authorId!}`;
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
    const last = result.at(-1)?.ownerKey;
    const avoid = last && result.at(-2)?.ownerKey === last ? last : null;
    let picked = false;
    for (const i of [turn, 1 - turn]) {
      let j = queues[i].length - 1;
      while (j >= 0 && queues[i][j].ownerKey === avoid) j--;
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

export function mixForYou(rows: ForYouCandidate[], random = Math.random) {
  const sorted = rows
    // Primero lo no visto, por puntaje; lo ya visto va después, al azar.
    .map((row) => ({
      row,
      tier: Number(!row.seen),
      key: row.seen ? random() : row.score,
    }))
    .sort(
      (a, b) =>
        a.tier - b.tier || a.key - b.key || b.row.id.localeCompare(a.row.id),
    );
  const videos: ForYouCandidate[] = [];
  const lives: ForYouCandidate[] = [];
  for (const { row } of sorted) (row.live ? lives : videos).push(row);

  const result: ForYouCandidate[] = [];
  const blockSize = () => 3 + Math.floor(random() * 3);
  let videosUntilLive = blockSize();
  while (videos.length || lives.length) {
    const last = result.at(-1)?.ownerKey;
    const avoid = last === result.at(-2)?.ownerKey ? last : undefined;
    const preferVideo =
      videos.length > 0 && (videosUntilLive > 0 || !lives.length);
    let queue = preferVideo ? videos : lives;
    let index = queue.findLastIndex((row) => row.ownerKey !== avoid);
    if (index < 0) {
      const alternative = preferVideo ? lives : videos;
      const alternativeIndex = alternative.findLastIndex(
        (row) => row.ownerKey !== avoid,
      );
      if (alternativeIndex >= 0) {
        queue = alternative;
        index = alternativeIndex;
      } else {
        index = queue.length - 1;
      }
    }
    const [row] = queue.splice(index, 1);
    result.push(row);
    if (row.live) videosUntilLive = blockSize();
    else videosUntilLive--;
  }
  return result;
}

type Snapshot = { userId: string; tab: Tab; authors?: 'all'; ids: string[] };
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
          authorId: true,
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
    allAuthors: boolean,
  ) {
    const now = new Date();
    const [{ videos, lives }, signals, views, sales, stores, nonStoreVideos] =
      await Promise.all([
        this.candidates(),
        userId ? this.lives.recommendationSignals(userId, now) : undefined,
        userId
          ? this.db.storeVideoView.findMany({
              where: { userId },
              select: {
                videoId: true,
                watchedMs: true,
                video: { select: { sellerId: true, authorId: true } },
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
        allAuthors
          ? this.db.storeVideo.findMany({
              where: {
                ...ready(),
                ...(tab === 'following'
                  ? {
                      authorType: 'BUYER',
                      author: {
                        followsReceived: {
                          some: { followerId: userId, ...personFollows(userId) },
                        },
                      },
                    }
                  : { OR: otherVideos(userId) }),
              },
              select: { id: true },
            })
          : [],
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
      ...[...views]
        .filter((v) => v.watchedMs > 0)
        .map((v) => ownerKey(v.video)),
    ]);
    const seen = new Set(views.map((v) => v.videoId));
    const terms = new Set(signals?.searches.flatMap((s) => s.terms));
    for (const s of signals?.searches ?? [])
      if (s.categoryId) categories.set(s.categoryId, 1);
    const score = (
      owner: string,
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
      return {
        score: feedScore(
          date ? (+now - +date) / hour : 0,
          n,
          likes,
          shares,
          following.has(owner) || (tab === 'following' && owner.startsWith('user-')),
          interest,
          affinity.has(owner),
          watched,
        ),
        seen: watched,
      };
    };
    const eligibleNonStore = new Set(nonStoreVideos.map((v) => v.id));
    const rows = [
      ...active.map((l) => ({
        id: 'L' + l.id,
        ownerKey: l.sellerId,
        live: true,
        ...score(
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
        .filter((v) =>
          v.sellerId ? eligible.has(v.sellerId) : eligibleNonStore.has(v.id),
        )
        .map((v) => ({
          id: 'V' + v.id,
          ownerKey: ownerKey(v),
          live: false,
          ...score(
            ownerKey(v),
            v.publishedAt,
            v.viewCount,
            v.likesCount,
            v.sharesCount,
            [v.product?.subcategory.categoryId, v.seller?.storeCategoryId],
            [v.caption, v.product?.title].join(' '),
            seen.has(v.id),
          ),
        })),
    ];
    return (tab === 'foryou' ? mixForYou(rows) : mix(rows)).map((x) => x.id);
  }
  async page(
    tab: Tab,
    userId?: string,
    cursor?: string,
    limit = 15,
    authors?: 'all',
  ) {
    if (tab === 'following' && !userId)
      throw new UnauthorizedException(
        'Inicia sesión para ver las tiendas que sigues',
      );
    const seller = await visibleSeller(this.db, userId);
    const allAuthors = tab !== 'lives' && authors === 'all';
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
        snapshot.authors !== authors ||
        snapshot.userId !== (userId ?? '')
      )
        throw new BadRequestException('Actualiza el feed');
    } else
      snapshot = {
        userId: userId ?? '',
        tab,
        authors,
        ids: await this.order(tab, userId, seller, allAuthors),
      };
    const ids = snapshot.ids.slice(+offset, +offset + limit * 3);
    const byType = (type: string) =>
      ids.filter((id) => id.startsWith(type)).map((id) => id.slice(1));
    const videoIds = byType('V'),
      liveIds = byType('L');
    const [videos, lives, likes, follows, reminders] = await Promise.all([
      this.db.storeVideo.findMany({
        where: {
          id: { in: videoIds },
          ...ready(),
          ...visibleVideos(seller, userId, allAuthors),
        },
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
    const people = await followedPeople(
      this.db,
      userId,
      videos.flatMap((v) => v.authorType === 'BUYER' && v.authorId ? [v.authorId] : []),
    );
    const liked = new Set(likes.map((x) => x.videoId));
    type Item =
      | { type: 'VIDEO'; video: ReturnType<typeof videoDto> }
      | { type: 'LIVE'; live: ReturnType<LivesService['listView']> };
    const rows = new Map<string, { ownerKey: string; item: Item }>([
      ...videos.map(
        (v) =>
          [
            'V' + v.id,
            {
              ownerKey: ownerKey(v),
              item: {
                type: 'VIDEO' as const,
                video: videoDto(
                  v,
                  userId,
                  liked.has(v.id),
                  v.authorType === 'BUYER'
                    ? !!v.authorId && people.has(v.authorId)
                    : !!v.sellerId && flags.following.has(v.sellerId),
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
              ownerKey: l.sellerId,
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
        (tab === 'following' &&
          (!(row.item.type === 'VIDEO'
            ? row.item.video.author.isFollowing
            : flags.following.has(row.ownerKey)) ||
            (last === before && last === row.ownerKey)))
      )
        continue;
      items.push(row.item);
      before = last;
      last = row.ownerKey;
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
