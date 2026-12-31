import { VideosModule } from './videos/videos.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { GlobalThrottlerGuard } from './common/guards/global-throttler.guard';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { PublicConfigModule } from './config/public-config.module';
import { DeliveryCronRegistrar } from './config/delivery-cron';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { StorageModule } from './storage/storage.module';
import { CategoriesModule } from './categories/categories.module';
import { StoresModule } from './stores/stores.module';
import { ProductsModule } from './products/products.module';
import { ProductCacheModule } from './products/product-cache.module';
import { OrdersModule } from './orders/orders.module';
import { PaymentsModule } from './payments/payments.module';
import { EscrowModule } from './escrow/escrow.module';
import { ScheduleModule } from '@nestjs/schedule';
import { ChatModule } from './chat/chat.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ReviewsModule } from './reviews/reviews.module';
import { SupportModule } from './support/support.module';
import { AdminModule } from './admin/admin.module';
import { HealthModule } from './health/health.module';
import { CartModule } from './cart/cart.module';

import { BullModule } from '@nestjs/bull';
import { CacheModule } from '@nestjs/cache-manager';
import { redisStore } from 'cache-manager-redis-yet';
import Keyv from 'keyv';
import { API_CACHE_NAMESPACE, RedisKeyvStore } from './common/cache/redis-keyv.store';
import { SearchModule } from './search/search.module';

import { OffersModule } from './offers/offers.module';
import { DeliveryModule } from './delivery/delivery.module';
import { FeaturedModule } from './featured/featured.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { HomeModule } from './home/home.module';
import { RealtimeModule } from './common/realtime/realtime.module';
import { RedisModule } from './common/redis/redis.service';
import { PlansModule } from './plans/plans.module';
import { IdentityModule } from './identity/identity.module';
import { ShareModule } from './share/share.module';
import { DevPaymentsModule } from './dev-payments/dev-payments.module';
import { LivesModule } from './lives/lives.module';

@Module({
  imports: [
    // Variables de entorno (.env) disponibles globalmente
    ConfigModule.forRoot({
      isGlobal: true, 
    }),
    BullModule.forRoot({
      redis: {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        password: process.env.REDIS_PASSWORD,
      },
    }),
    CacheModule.registerAsync({
      isGlobal: true,
      useFactory: async () => {
        const store = await redisStore({
          socket: {
            host: process.env.REDIS_HOST || 'localhost',
            port: Number(process.env.REDIS_PORT) || 6379,
          },
          password: process.env.REDIS_PASSWORD,
        });

        if (store.client) {
          store.client.on('error', (err) => {
            console.error('Redis Cache Client Error:', err.message);
          });
        }

        // cache-manager v7 solo acepta `stores` (Keyv). La opción `store` se
        // ignoraba y la caché quedaba en memoria de cada proceso (fallo B2).
        const keyv = new Keyv({ store: new RedisKeyvStore(store.client as any), namespace: API_CACHE_NAMESPACE });
        keyv.on('error', (err) => console.error('Redis Cache (Keyv) Error:', err?.message ?? err));

        return {
          stores: [keyv],
          ttl: 60 * 1000, // 60 segundos por defecto
        };
      },
    }),
    ScheduleModule.forRoot(),
    DiscoveryModule,
    PublicConfigModule,
    // Rate Limiting global (Anti-DDoS / Fuerza Bruta) con Redis
    ThrottlerModule.forRootAsync({
      useFactory: () => {
        const ThrottlerStorageRedisService = require('@nest-lab/throttler-storage-redis').ThrottlerStorageRedisService;
        
        let redisUrl = `redis://`;
        if (process.env.REDIS_PASSWORD) {
          redisUrl += `:${process.env.REDIS_PASSWORD}@`;
        }
        redisUrl += `${process.env.REDIS_HOST || 'localhost'}:${process.env.REDIS_PORT || 6379}`;

        return {
          throttlers: [{
            ttl: 60000, // 60 segundos
            limit: 300, // max 300 peticiones por IP
          }],
          storage: new ThrottlerStorageRedisService(redisUrl),
        };
      },
    }),
    PrismaModule,
    SearchModule,
    RealtimeModule,
    RedisModule,
    UsersModule,
    AuthModule,
    StorageModule,
    CategoriesModule,
    StoresModule,
    ProductsModule,
    ProductCacheModule,
    OffersModule,
    OrdersModule,
    PaymentsModule,
    EscrowModule,
    CartModule,
    ChatModule,
    NotificationsModule,
    ReviewsModule,
    SupportModule,
    AdminModule,
    HealthModule,
    PlansModule,
    IdentityModule,
    DeliveryModule,
    LivesModule,
    VideosModule,
    FeaturedModule,
    AnalyticsModule,
    HomeModule,
    ShareModule,
    // Pasarela simulada: solo responde con PAYMENT_PROVIDER=fake
    DevPaymentsModule,
  ],
  controllers: [AppController],
  providers: [
    DeliveryCronRegistrar,
    AppService,
    // Activa el Throttler (Rate Limiting) en toda la aplicación
    {
      provide: APP_GUARD,
      useClass: GlobalThrottlerGuard,
    },
    // Interceptor de Auditoría global
    {
      provide: require('@nestjs/core').APP_INTERCEPTOR,
      useClass: require('./common/interceptors/audit.interceptor').AuditInterceptor,
    },
  ],
})
export class AppModule {}
