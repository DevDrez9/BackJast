import { Logger } from '@nestjs/common';
import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { FcmService } from './providers/fcm.service';

export interface PushJob {
  userId: string;
  title: string;
  body: string;
  type: string;
  link?: string | null;
}

/** Envía un push a todos los dispositivos del usuario y borra los tokens inválidos. */
@Processor('push-queue')
export class PushProcessor {
  private readonly logger = new Logger(PushProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fcm: FcmService,
  ) {}

  @Process('send-push')
  async handle(job: Job<PushJob>) {
    if (!this.fcm.enabled) return;
    const devices = await this.prisma.userDevice.findMany({ where: { userId: job.data.userId }, select: { id: true, token: true } });
    const data: Record<string, string> = { type: job.data.type };
    if (job.data.link) data.link = job.data.link;
    for (const d of devices) {
      const result = await this.fcm.send(d.token, { title: job.data.title, body: job.data.body, data });
      if (result === 'INVALID_TOKEN') {
        await this.prisma.userDevice.deleteMany({ where: { id: d.id } });
        this.logger.log(`Token push inválido eliminado (${d.id})`);
      }
    }
  }
}
