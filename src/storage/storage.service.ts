import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import FormData from 'form-data';
import { lastValueFrom } from 'rxjs';

const PRIVATE_SCHEME = 'private://';
const ADMIN_MEDIA_TTL_SEC = 600;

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
    if (!base || typeof url !== 'string' || url.startsWith(PRIVATE_SCHEME)) return url;
    const i = url.indexOf('/uploads/');
    return i === -1 ? url : `${base}${url.slice(i)}`;
  }

  async signedUrl(ref: string, expiresInSec?: number): Promise<{ url: string; expiresAt: string }> {
    const reference = ref.startsWith(PRIVATE_SCHEME) ? { url: ref } : { fileId: ref };
    try {
      const { data } = await lastValueFrom(this.httpService.post(
        `${this.storageUrl}/storage/signed-url`,
        { ...reference, ...(expiresInSec === undefined ? {} : { expiresInSec }) },
        { headers: { 'x-api-key': this.apiKey } },
      ));
      return data;
    } catch {
      throw storageUnavailable('No se pudo generar el enlace al archivo almacenado');
    }
  }

  async adminMediaUrl(ref: string | null): Promise<string | null> {
    return ref?.startsWith(PRIVATE_SCHEME)
      ? (await this.signedUrl(ref, ADMIN_MEDIA_TTL_SEC)).url
      : ref;
  }

  async readFile(fileUrl: string): Promise<{ buffer: Buffer; mimetype: string }> {
    try {
      const isPrivate = fileUrl.startsWith(PRIVATE_SCHEME);
      const downloadUrl = isPrivate ? (await this.signedUrl(fileUrl)).url : fileUrl;
      const url = new URL(downloadUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('URL de archivo inválida');
      const local = !isPrivate && url.pathname.startsWith('/uploads/');
      // Las rutas locales se sirven desde el microservicio. La nube devuelve su propia URL.
      const target = local ? `${this.storageUrl.replace(/\/+$/, '')}${url.pathname}` : downloadUrl;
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

  private fileIdFromUrl(fileUrl: string): string | undefined {
    if (fileUrl.startsWith(PRIVATE_SCHEME)) return fileUrl.slice(PRIVATE_SCHEME.length);
    const url = URL.parse(fileUrl);
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return;

    const base = URL.parse(process.env.STORAGE_PUBLIC_URL?.trim() ?? '');
    const basePath = base ? base.pathname.replace(/\/+$/, '') + '/' : '';
    if (base && url.origin === base.origin && url.pathname.startsWith(basePath)) {
      return decodeURIComponent(url.pathname.slice(basePath.length).replace(/^uploads\//, ''));
    }
    if (url.pathname.startsWith('/uploads/')) {
      return decodeURIComponent(url.pathname.slice('/uploads/'.length));
    }
  }

  async deleteFile(fileUrl: string): Promise<void> {
    try {
      const fileId = this.fileIdFromUrl(fileUrl);
      if (!fileId) {
        this.logger.warn('URL de archivo inválida para borrar');
        return;
      }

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
