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

  @Process('verify')
  async verify(job: Job<{ verificationId: string }>) {
    await this.identity.runVerification(job.data.verificationId);
  }
}
