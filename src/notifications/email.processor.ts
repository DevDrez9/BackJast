import { Processor, Process } from '@nestjs/bull';
import type { Job } from 'bull';
import { EmailService, PermanentEmailError } from './providers/email.service';
import { Logger } from '@nestjs/common';

@Processor('email-queue')
export class EmailProcessor {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(private readonly emailService: EmailService) {}

  @Process('send-email')
  async handleSendEmail(job: Job<{ to: string; subject: string; text: string; html?: string }>) {
    this.logger.debug(`Procesando envío de email a ${job.data.to}`);
    try {
      await this.emailService.sendEmail(job.data.to, job.data.subject, job.data.text, job.data.html);
      this.logger.debug(`Email enviado correctamente a ${job.data.to}`);
    } catch (error) {
      if (error instanceof PermanentEmailError) {
        // Ya quedó en el log de EmailService; no tiene sentido reintentar.
        await job.discard();
        throw error;
      }
      this.logger.error(`Error procesando envío de email a ${job.data.to} (intento ${job.attemptsMade + 1}): ${(error as Error)?.message ?? error}`);
      throw error; // Lanzar el error para que Bull lo reintente
    }
  }
}
