import { Controller, Post, UseInterceptors, UploadedFile, UploadedFiles, Body, UseGuards, BadRequestException } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { StorageService } from './storage.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { ApiTags, ApiBody, ApiConsumes, ApiCreatedResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  UploadResponseDto,
  UploadMultipleResponseDto,
  UploadSingleBody,
  UploadMultipleBody,
} from '../swagger';
import { Throttle } from '@nestjs/throttler';
import { UploadContextDto } from './dto/upload-context.dto';

@ApiTags('Storage')
@Controller('storage')
@UseGuards(JwtAuthGuard)
export class StorageController {
  constructor(private readonly storageService: StorageService) {}

  @Throttle({ default: { limit: 10, ttl: 60000 } }) // 10 subidas por minuto
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiEndpoint({
    summary: 'Subir un archivo',
    description:
      '`multipart/form-data` con `file` y `context` (products | profiles | chat | documents | categories). Devuelve la URL pública, ' +
      'que luego se manda en el endpoint correspondiente (p. ej. imageUrl de una categoría, imageUrls de un ticket).',
    auth: true,
    validation: true,
    throttle: '10 solicitudes / minuto',
    errors: { 400: 'Archivo no proporcionado', 413: 'File too large', 500: 'Error al subir el archivo' },
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadSingleBody })
  @ApiCreatedResponse({ type: UploadResponseDto })
  async uploadFile(
    @UploadedFile() file: Express.Multer.File,
    @Body() uploadContextDto: UploadContextDto,
  ) {
    if (!file) throw new BadRequestException('Archivo no proporcionado');
    
    const url = await this.storageService.uploadFile(file, uploadContextDto.context);
    return { url };
  }

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('upload-multiple')
  @UseInterceptors(FilesInterceptor('files', 5, { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiEndpoint({
    summary: 'Subir hasta 5 archivos',
    description: '`multipart/form-data` con el campo `files` repetido (máx. 5) y `context`. Devuelve las URLs en el mismo orden.',
    auth: true,
    validation: true,
    throttle: '10 solicitudes / minuto',
    errors: {
      400: ['Archivos no proporcionados', 'Unexpected field'],
      413: 'File too large',
      500: 'Error al subir los archivos',
    },
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadMultipleBody })
  @ApiCreatedResponse({ type: UploadMultipleResponseDto })
  async uploadMultipleFiles(
    @UploadedFiles() files: Express.Multer.File[],
    @Body() uploadContextDto: UploadContextDto,
  ) {
    if (!files || files.length === 0) throw new BadRequestException('Archivos no proporcionados');

    const urls = await this.storageService.uploadMultipleFiles(files, uploadContextDto.context);
    return { urls };
  }
}
