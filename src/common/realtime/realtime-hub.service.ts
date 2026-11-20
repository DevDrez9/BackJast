import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';

/** Sala personal de cada usuario (todas sus pestañas/dispositivos). */
export const userRoom = (userId: string) => `user:${userId}`;
/** Sala de una tienda: dueño + encargados activos. */
export const storeRoom = (sellerId: string) => `store:${sellerId}`;

/**
 * Puente con el servidor de Socket.IO para que otros módulos (p. ej. la
 * gestión de encargados) puedan actuar sobre las conexiones activas sin
 * depender del ChatModule. Con el adapter de Redis las acciones alcanzan a
 * todas las instancias.
 */
@Injectable()
export class RealtimeHub {
  private readonly logger = new Logger(RealtimeHub.name);
  private server: Server | null = null;

  setServer(server: Server) {
    this.server = server;
  }

  /** Emite un evento a todas las conexiones del usuario. Nunca lanza. */
  emitToUser(userId: string | null | undefined, event: string, payload: unknown) {
    if (!this.server || !userId) return;
    try {
      this.server.to(userRoom(userId)).emit(event, payload);
    } catch (err) {
      this.logger.warn(`No se pudo emitir ${event} a ${userId}: ${(err as Error).message}`);
    }
  }

  /** Emite un evento a la sala de la tienda (dueño + encargados). Nunca lanza. */
  emitToStore(sellerId: string | null | undefined, event: string, payload: unknown) {
    if (!this.server || !sellerId) return;
    try {
      this.server.to(storeRoom(sellerId)).emit(event, payload);
    } catch (err) {
      this.logger.warn(`No se pudo emitir ${event} a la tienda ${sellerId}: ${(err as Error).message}`);
    }
  }

  /** Emite a una sala cualquiera (p. ej. `shipment:<id>` del rastreo). Nunca lanza. */
  emitToRoom(room: string, event: string, payload: unknown) {
    if (!this.server) return;
    try {
      this.server.to(room).emit(event, payload);
    } catch (err) {
      this.logger.warn(`No se pudo emitir ${event} a ${room}: ${(err as Error).message}`);
    }
  }

  /**
   * Cierra todas las conexiones del usuario. Al reconectarse se vuelven a
   * calcular sus salas (p. ej. un encargado eliminado ya no entra a la sala de
   * la tienda ni recibe sus mensajes).
   */
  disconnectUser(userId: string) {
    if (!this.server) return;
    try {
      this.server.in(userRoom(userId)).disconnectSockets(true);
    } catch (err) {
      this.logger.warn(`No se pudieron cerrar los sockets de ${userId}: ${(err as Error).message}`);
    }
  }
}
