import { Injectable, OnApplicationBootstrap, SetMetadata } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { isDeliveryEnabled } from './delivery-enabled.guard';

// El entorno ya está cargado al arrancar la app. Con el interruptor apagado
// no se crean CronJob ni se agregan entradas a SchedulerRegistry.
const DELIVERY_CRON = Symbol('deliveryCron');
export const DeliveryCron = (expression: string) => SetMetadata(DELIVERY_CRON, expression);

@Injectable()
export class DeliveryCronRegistrar implements OnApplicationBootstrap {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly scheduler: SchedulerRegistry,
  ) {}

  onApplicationBootstrap() {
    if (!isDeliveryEnabled()) return;
    for (const { instance } of this.discovery.getProviders()) {
      if (!instance || typeof instance !== 'object') continue;
      const prototype = Object.getPrototypeOf(instance) as Record<string, () => Promise<void>> | null;
      if (!prototype) continue;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const expression = Reflect.getMetadata(DELIVERY_CRON, prototype[name]) as string | undefined;
        if (!expression) continue;
        const job = new CronJob(expression, () => prototype[name].call(instance));
        this.scheduler.addCronJob(instance.constructor.name + '.' + name, job);
        job.start();
      }
    }
  }
}
