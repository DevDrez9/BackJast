import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger';

const string: SchemaObject = { type: 'string' },
  integer: SchemaObject = { type: 'integer' },
  boolean: SchemaObject = { type: 'boolean' };
const date = { ...string, format: 'date-time' };
const nullable = (schema: SchemaObject) => ({ ...schema, nullable: true });
const object = (properties: Record<string, SchemaObject>): SchemaObject => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
});
const page = (items: SchemaObject) =>
  object({ items: { type: 'array', items }, nextCursor: nullable(string) });
const video = object({
  id: string,
  caption: nullable(string),
  videoUrl: nullable(string),
  posterUrl: nullable(string),
  width: nullable(integer),
  height: nullable(integer),
  durationMs: nullable(integer),
  publishedAt: nullable(date),
  expiresAt: nullable(date),
  viewCount: integer,
  likesCount: integer,
  sharesCount: integer,
  liked: boolean,
  isOwner: boolean,
  status: {
    type: 'string',
    enum: ['UPLOADING', 'PROCESSING', 'READY', 'FAILED'],
  },
  seller: object({
    id: string,
    userId: string,
    storeName: string,
    logoUrl: nullable(string),
    isVerified: boolean,
    isFollowing: boolean,
  }),
  business: nullable(
    object({
      id: string,
      name: string,
      color: string,
      icon: string,
      logoUrl: nullable(string),
    }),
  ),
  product: nullable(
    object({
      id: string,
      title: string,
      price: { type: 'number' },
      imageUrl: nullable(string),
    }),
  ),
});
const live = object({
  id: string,
  title: string,
  description: nullable(string),
  coverUrl: nullable(string),
  status: { type: 'string', enum: ['LIVE'] },
  tags: { type: 'array', items: string },
  category: nullable(object({ id: string, name: string })),
  scheduledAt: nullable(date),
  startedAt: nullable(date),
  endedAt: nullable(date),
  viewerCount: integer,
  likesCount: integer,
  productsCount: integer,
  replayUrl: nullable(string),
  scheduleId: nullable(string),
  store: object({
    id: string,
    storeName: string,
    logoUrl: nullable(string),
    bannerUrl: nullable(string),
    followersCount: integer,
    city: nullable(string),
  }),
});
live.properties!.isFollowing = boolean;
live.properties!.isReminded = boolean;
export const uploadResponse = () =>
  ApiCreatedResponse({
    schema: object({
      videoId: string,
      uploadUrl: string,
      token: string,
      maxBytes: integer,
      maxDurationSec: integer,
      expiresAt: date,
    }),
  });
const schemas = {
  detail: video,
  store: page(video),
  private: page(object({ ...video.properties, failReason: nullable(string) })),
  remove: object({ deleted: boolean }),
  like: object({ liked: boolean, likesCount: integer }),
  view: object({ viewCount: integer }),
  share: object({ sharesCount: integer }),
  feed: page({
    oneOf: [
      object({ type: { type: 'string', enum: ['VIDEO'] }, video }),
      object({ type: { type: 'string', enum: ['LIVE'] }, live }),
    ],
  }),
};
export const videoResponse = (key: keyof typeof schemas) =>
  ApiOkResponse({ schema: schemas[key] });
