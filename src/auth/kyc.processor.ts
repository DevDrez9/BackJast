import { Processor, Process } from '@nestjs/bull';
import type { Job } from 'bull';
import { UsersService } from '../users/users.service';

@Processor('kyc')
export class KycProcessor {
  constructor(private usersService: UsersService) {}

  @Process('verify-ocr')
  async handleKycVerify(job: Job<{ userId: string, ci: string, imageBufferBase64: string }>) {
    const { userId, ci, imageBufferBase64 } = job.data;
    
    const imageBuffer = Buffer.from(imageBufferBase64, 'base64');
    
    const isValid = await this.usersService.verifyKycImage(ci, imageBuffer);
    
    // El CI ya se guardó antes de encolar. No cambiar el estado si se desactivó el OCR.
    if (isValid === null) return;
    if (isValid) {
      await this.usersService.updateKycStatusFinal(userId, ci, 'PENDING');
    } else {
      await this.usersService.handleKycFailure(userId);
    }
  }
}
