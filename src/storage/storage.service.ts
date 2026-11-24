import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import FormData from 'form-data';
import { lastValueFrom } from 'rxjs';

/** 503 claro cuando el microservicio de archivos no responde (antes 500 genérico). */
function storageUnavailable(message: string) {
  return new ServiceUnavailableException({ statusCode: 503, error: 'Service Unavailable', code: 'STORAGE_UNAVAILABLE', message });
}

@Injectable()
export class StorageService {
  private readonly storageUrl: string;
  private readonly apiKey: string;
  private readonly logger = new Logger(StorageService.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.storageUrl = this.configService.get<string>('STORAGE_SERVICE_URL') || 'http://localhost:3003';
    this.apiKey = this.configService.get<string>('STORAGE_SERVICE_API_KEY') || '';
  }

  async uploadFile(file: Express.Multer.File, context: string): Promise<string> {
    try {
      const formData = new FormData();
      formData.append('file', file.buffer, {
        filename: file.originalname,
        contentType: file.mimetype,
      });
      formData.append('context', context);

      const response = await lastValueFrom(
        this.httpService.post(`${this.storageUrl}/storage/upload/single`, formData, {
          headers: {
            ...formData.getHeaders(),
            'x-api-key': this.apiKey, // Autorización intra-servicio
          },
        }),
      );

      return this.toPublicUrl(response.data.url);
    } catch (error) {
      this.logger.error(`Error al enviar archivo al microservicio (${this.storageUrl}): ${error?.response?.data ? JSON.stringify(error.response.data) : error.message}`);
      throw storageUnavailable('No se pudo subir el archivo. Intenta de nuevo en unos minutos.');
    }
  }

  async uploadMultipleFiles(files: Express.Multer.File[], context: string): Promise<string[]> {
    try {
      const formData = new FormData();
      files.forEach((file) => {
        formData.append('files', file.buffer, {
          filename: file.originalname,
          contentType: file.mimetype,
        });
      });
      formData.append('context', context);

      const response = await lastValueFrom(
        this.httpService.post(`${this.storageUrl}/storage/upload/multiple`, formData, {
          headers: {
            ...formData.getHeaders(),
            'x-api-key': this.apiKey,
          },
        }),
      );

      // Asumimos que retorna [{ url: string, ... }, ...]
      return response.data.map((item: any) => this.toPublicUrl(item.url));
    } catch (error) {
      this.logger.error(`Error al enviar múltiples archivos al microservicio: ${error?.response?.data || error.message}`);
      throw storageUnavailable('No se pudieron subir los archivos. Intenta de nuevo en unos minutos.');
    }
  }

  /**
   * El microservicio de archivos puede devolver URLs con su dirección interna
   * (p. ej. http://localhost:3003/uploads/...), que un celular no puede abrir.
   * Con STORAGE_PUBLIC_URL (p. ej. https://archivos.jota.bo) se reescribe a la
   * dirección pública. Borrar sigue funcionando (usa la parte después de /uploads/).
   */
  toPublicUrl(url: string): string {
    const base = (process.env.STORAGE_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
    if (!base || typeof url !== 'string') return url;
    const i = url.indexOf('/uploads/');
    return i === -1 ? url : `${base}${url.slice(i)}`;
  }

  async readFile(fileUrl: string): Promise<{ buffer: Buffer; mimetype: string }> {
    try {
      const url = new URL(fileUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('URL de archivo inválida');
      const local = url.pathname.startsWith('/uploads/');
      // Las rutas locales se sirven desde el microservicio. La nube devuelve su propia URL.
      const target = local ? `${this.storageUrl.replace(/\/+$/, '')}${url.pathname}` : fileUrl;
      const response = await lastValueFrom(this.httpService.get<ArrayBuffer>(target, {
        responseType: 'arraybuffer',
        timeout: 60_000,
        maxContentLength: 10 * 1024 * 1024,
        ...(local ? { headers: { 'x-api-key': this.apiKey }, maxRedirects: 0 } : {}),
      }));
      return {
        buffer: Buffer.from(response.data),
        mimetype: String(response.headers['content-type'] || 'application/octet-stream'),
      };
    } catch {
      throw storageUnavailable('No se pudo leer el archivo almacenado');
    }
  }

  async deleteFile(fileUrl: string): Promise<void> {
    try {
      // Extraemos el fileId a partir de la URL
      // ej: http://localhost:3003/uploads/products/uuid.webp -> products/uuid.webp
      const urlParts = fileUrl.split('/uploads/');
      if (urlParts.length !== 2) {
        this.logger.warn(`URL de archivo inválida para borrar: ${fileUrl}`);
        return;
      }
      const fileId = urlParts[1];

      await lastValueFrom(
        this.httpService.delete(`${this.storageUrl}/storage/delete`, {
          headers: {
            'x-api-key': this.apiKey,
          },
          data: {
            fileId,
          },
        }),
      );
    } catch (error) {
      this.logger.error(`Error al borrar archivo en el microservicio: ${error?.response?.data || error.message}`);
      // No lanzamos excepción para no romper flujos de negocio si el archivo ya no existe
    }
  }
}
