import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { IdentityService } from './identity.service';

@Processor('identity')
export class IdentityProcessor {
  constructor(private readonly identity: IdentityService) {}

  @Process('ocr')
  async ocr(job: Job<{ verificationId: string; imageBase64: string }>) {
    await this.identity.runOcr(job.data.verificationId, Buffer.from(job.data.imageBase64, 'base64'));
  }

  @Process('didit-webhook')
  async diditWebhook(job: Job<{ sessionId: string; vendorData?: string }>) {
    await this.identity.processDiditWebhook(job.data.sessionId, job.data.vendorData);
  }

  @Process('verify')
  async verify(job: Job<{ verificationId: string }>) {
    try {
      await this.identity.runVerification(job.data.verificationId);
    } catch (error) {
      // Bull incrementa attemptsMade después de que falla el procesador.
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await this.identity.markVerificationUnavailable(job.data.verificationId);
      }
      throw error;
    }
  }
}
