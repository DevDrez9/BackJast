import { CHAT_USER_BLOCKED } from './chat-blocks.util';
import { isExpiredSuspension } from '../auth/jwt.strategy';
import { isTokenRevoked } from '../auth/token-revocation.util';
import {
  WebSocketGateway,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { ForbiddenException, UsePipes, ValidationPipe, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { RealtimeHub, userRoom } from '../common/realtime/realtime-hub.service';
import { Server, Socket } from 'socket.io';
import { ChatService } from './chat.service';
import { STORE_PAUSED } from '../plans/store-availability';
import { JoinChatDto } from './dto/join-chat.dto';
import { SendMessageDto } from './dto/send-message.dto';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { findStoreForUser } from '../common/utils/store-access.util';

const MESSAGE_RATE_LIMIT = { max: 20, windowMs: 10_000 }; // 20 mensajes / 10s por usuario
const JOIN_RATE_LIMIT = { max: 30, windowMs: 10_000 }; // 30 joins / 10s por usuario
const CONNECTION_RATE_LIMIT = { max: 30, windowMs: 60_000 }; // 30 conexiones / min por IP
const RATE_LIMIT_MAP_TTL_MS = 10 * 60_000;
const RATE_LIMIT_CLEANUP_INTERVAL_MS = 5 * 60_000;

@WebSocketGateway({
  cors: {
    origin: process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',') : 'http://localhost:3000',
    credentials: true,
  },
})
export class ChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ChatGateway.name);

  // Sockets activos por usuario (soporta varias pestañas/dispositivos por usuario)
  private readonly onlineSockets = new Map<string, Set<string>>();

  // Ventanas deslizantes para rate limiting en memoria (por proceso).
  // Nota: si en el futuro se corre con varias instancias, esto solo limita
  // por instancia — el límite real efectivo sería N veces mayor. El adapter
  // de Redis de Socket.io soluciona el broadcast entre instancias, pero no
  // comparte este contador; para un límite estrictamente global entre
  // instancias haría falta un store compartido (p. ej. Redis) igual que ya
  // se usa para el ThrottlerModule de las rutas HTTP.
  private readonly rateLimitWindows = new Map<string, number[]>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(
    private readonly chatService: ChatService,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly realtimeHub?: RealtimeHub,
  ) {
    this.cleanupTimer = setInterval(() => this.cleanupRateLimitWindows(), RATE_LIMIT_CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  afterInit(server: Server) {
    this.realtimeHub?.setServer(server);
  }

  onModuleDestroy() {
    clearInterval(this.cleanupTimer);
  }

  private isRateLimited(key: string, max: number, windowMs: number): boolean {
    const now = Date.now();
    const timestamps = (this.rateLimitWindows.get(key) || []).filter((t) => now - t < windowMs);
    timestamps.push(now);
    this.rateLimitWindows.set(key, timestamps);
    return timestamps.length > max;
  }

  private cleanupRateLimitWindows() {
    const now = Date.now();
    for (const [key, timestamps] of this.rateLimitWindows.entries()) {
      const fresh = timestamps.filter((t) => now - t < RATE_LIMIT_MAP_TTL_MS);
      if (fresh.length === 0) {
        this.rateLimitWindows.delete(key);
      } else {
        this.rateLimitWindows.set(key, fresh);
      }
    }
  }

  private markOnline(userId: string, socketId: string) {
    if (!this.onlineSockets.has(userId)) this.onlineSockets.set(userId, new Set());
    this.onlineSockets.get(userId)!.add(socketId);
  }

  private markOffline(userId: string, socketId: string) {
    const sockets = this.onlineSockets.get(userId);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) this.onlineSockets.delete(userId);
  }

  private isOnline(userId: string): boolean {
    return this.onlineSockets.has(userId);
  }

  private storeRoom(sellerId: string) {
    return `store:${sellerId}`;
  }

  /** Avisa a la tienda (dueño + encargados conectados) de una conversación nueva. */
  emitNewSession(sellerId: string, payload: unknown) {
    this.server?.to(this.storeRoom(sellerId)).emit('newChatSession', payload);
  }

  /**
   * IP del cliente para el rate limit de conexiones. Por defecto usa la IP
   * de socket directa (client.handshake.address). Si el backend corre
   * detrás de un proxy/load balancer (lo normal en producción), esa IP es
   * siempre la del proxy — el límite terminaría siendo global para todos
   * los usuarios en vez de por-IP-real. Setear TRUST_PROXY=true habilita
   * leer X-Forwarded-For, pero SOLO debe activarse si el proxy que está
   * delante realmente sanea ese header (si no, un cliente podría falsear
   * su IP y saltarse el límite por completo).
   */
  private getClientIp(client: Socket): string {
    if (process.env.TRUST_PROXY === 'true') {
      // Igual que Express con 'trust proxy' = N saltos: la IP real es la que
      // agregó nuestro proxy (la N-ésima desde la derecha). Tomar la primera
      // permitiría falsearla mandando un X-Forwarded-For propio.
      const header = client.handshake.headers['x-forwarded-for'];
      const list = (Array.isArray(header) ? header.join(',') : header ?? '')
        .split(',')
        .map((ip) => ip.trim())
        .filter(Boolean);
      const hops = Number(process.env.TRUST_PROXY_HOPS) || 1;
      const ip = list[Math.max(list.length - hops, 0)];
      if (ip) return ip;
    }
    return client.handshake.address;
  }

  /**
   * Repite exactamente el mismo criterio que JwtStrategy.validate(): rechaza
   * tokens temporales de 2FA y exige que la cuenta esté ACTIVE (no solo que
   * no esté BANNED). Antes el gateway validaba el token "a mano" y esto
   * permitía conectarse con un token temporal de 2FA, o con cuentas
   * SUSPENDED/PENDING_VERIFICATION.
   */
  private async assertUserActive(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || (user.status !== 'ACTIVE' && !isExpiredSuspension(user))) {
      throw new Error('Tu cuenta no está activa');
    }
  }

  async handleConnection(client: Socket) {
    try {
      const ip = this.getClientIp(client);
      if (this.isRateLimited(`conn:${ip}`, CONNECTION_RATE_LIMIT.max, CONNECTION_RATE_LIMIT.windowMs)) {
        throw new Error('Demasiados intentos de conexión, intenta más tarde');
      }

      const token = client.handshake.auth.token || client.handshake.headers['authorization']?.split(' ')[1];
      if (!token) throw new Error('Token no provisto');

      const payload = this.jwtService.verify(token);

      // Un token temporal de 2FA nunca es válido fuera del flujo de 2FA
      if (payload.temp) {
        throw new Error('Token temporal de 2FA no es válido para esta acción');
      }

      // Verificación de estado de cuenta en tiempo real (misma regla que JwtStrategy)
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
      if (!user || (user.status !== 'ACTIVE' && !isExpiredSuspension(user))) {
        throw new Error('Cuenta no activa o inexistente');
      }
      if (isTokenRevoked(payload.iat, user.tokensValidAfter)) {
        throw new Error('Sesión revocada');
      }

      client.data.user = payload; // payload.sub (userId), payload.roles
      client.data.userId = payload.sub;
      this.markOnline(payload.sub, client.id);
      // Sala personal: permite cerrar todas sus conexiones (RealtimeHub)
      client.join(userRoom(payload.sub));

      // Dueño y encargados de una tienda entran a la sala de la tienda para
      // recibir conversaciones y mensajes nuevos sin unirse sesión por sesión.
      const store = await findStoreForUser(this.prisma, payload.sub);
      if (store) {
        client.data.storeId = store.sellerId;
        client.join(this.storeRoom(store.sellerId));
      }

      this.logger.log(`Cliente conectado: ${client.id} (User: ${payload.sub})`);
    } catch (error) {
      this.logger.warn(`Conexión rechazada: ${client.id} - ${error.message}`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    const userId = client.data?.userId;
    if (userId) this.markOffline(userId, client.id);
    this.logger.log(`Cliente desconectado: ${client.id}`);
  }

  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @SubscribeMessage('joinChat')
  async handleJoinChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: JoinChatDto,
  ) {
    if (!client.data?.user?.sub) {
      // El cliente mandó un evento antes de que handleConnection terminara
      // de autenticarlo (o la conexión nunca llegó a autenticarse).
      client.emit('error', 'No autenticado');
      client.disconnect();
      return;
    }
    const userId = client.data.user.sub;

    if (this.isRateLimited(`join:${userId}`, JOIN_RATE_LIMIT.max, JOIN_RATE_LIMIT.windowMs)) {
      client.emit('error', 'Demasiadas solicitudes, espera un momento');
      return;
    }

    try {
      await this.assertUserActive(userId);
      await this.chatService.getSessionForUser(dto.chatSessionId, userId); // verifica acceso, sin traer mensajes
      client.join(dto.chatSessionId);
      this.logger.log(`User ${userId} unió al chat ${dto.chatSessionId}`);
    } catch (e) {
      client.emit('error', 'No tienes acceso a este chat');
    }
  }

  @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
  @SubscribeMessage('sendMessage')
  async handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() dto: SendMessageDto,
  ) {
    if (!client.data?.user?.sub) {
      client.emit('error', 'No autenticado');
      client.disconnect();
      return;
    }
    const userId = client.data.user.sub;

    if (this.isRateLimited(`msg:${userId}`, MESSAGE_RATE_LIMIT.max, MESSAGE_RATE_LIMIT.windowMs)) {
      client.emit('error', 'Estás enviando mensajes demasiado rápido, espera un momento');
      return;
    }

    try {
      // Re-verificar el estado de la cuenta (pudo cambiar durante la conexión activa)
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!user || (user.status !== 'ACTIVE' && !isExpiredSuspension(user))) {
        client.emit('error', 'Tu cuenta no está activa. No puedes enviar mensajes.');
        client.disconnect();
        return;
      }

      const { senderWasBanned } = await this.deliverMessage(userId, dto.chatSessionId, dto.content, undefined, dto.fromLiveClaim);

      // Si el envío disparó una sanción, cerramos forzosamente la
      // conexión actual del remitente.
      if (senderWasBanned) {
        client.emit('error', 'Tu cuenta ha sido suspendida por infracciones repetidas.');
        client.disconnect();
      }
    } catch (e) {
      if (e instanceof ForbiddenException) {
        if (e.message === CHAT_USER_BLOCKED) {
          client.emit('error', { statusCode: 403, message: CHAT_USER_BLOCKED });
          return;
        }
        const response = e.getResponse();
        if (typeof response === 'object' && 'code' in response && response.code === STORE_PAUSED) {
          client.emit('error', response);
          return;
        }
      }
      client.emit('error', 'No tienes acceso a este chat');
    }
  }

  /**
   * Guarda y difunde un mensaje (lo usan el socket y el respaldo REST
   * POST /chat/sessions/:id/messages): `newMessage` a la sala de la sesión,
   * `storeMessage` a la sala de la tienda si escribe el comprador, y una
   * notificación si el destinatario no está conectado. Si el remitente queda
   * suspendido o baneado se cierran todos sus sockets. Lanza los errores de
   * ChatService (404 sesión, 400 sin acceso / vacío).
   */
  async deliverMessage(userId: string, chatSessionId: string, content: string, location?: { lat: number; lng: number; label?: string }, fromLiveClaim?: boolean) {
    const result = location || fromLiveClaim
      ? await this.chatService.saveMessage(chatSessionId, userId, content, location, fromLiveClaim)
      : await this.chatService.saveMessage(chatSessionId, userId, content);
    const delivery = this.publishMessage(chatSessionId, result);
    const automaticDelivery = result.automaticPaymentQr && this.publishMessage(chatSessionId, {
      ...result.automaticPaymentQr,
      sellerId: result.sellerId,
      participant: 'SELLER',
    });
    await Promise.all([delivery, automaticDelivery]);

    if (result.senderWasBanned) this.realtimeHub?.disconnectUser(userId);
    return result;
  }

  async deliverPaymentQr(userId: string, chatSessionId: string) {
    const result = await this.chatService.sendPaymentQr(chatSessionId, userId);
    await this.publishMessage(chatSessionId, result);
    return result.message;
  }

  async deliverPaymentProof(userId: string, chatSessionId: string, imageUrl: string) {
    const result = await this.chatService.sendPaymentProof(chatSessionId, userId, imageUrl);
    await this.publishMessage(chatSessionId, result);
    return result.message;
  }

  private async publishMessage(
    chatSessionId: string,
    { message: savedMessage, recipientUserId, sellerId, participant }: Pick<
      Awaited<ReturnType<ChatService['saveMessage']>>, 'message' | 'recipientUserId' | 'sellerId' | 'participant'
    >,
  ) {

    this.server?.to(chatSessionId).emit('newMessage', savedMessage);
    if (participant === 'BUYER') {
      this.server?.to(this.storeRoom(sellerId)).emit('storeMessage', savedMessage);
    } else {
      // Bandeja del comprador: le llega aunque no se haya unido a la sala de la sesión
      this.realtimeHub?.emitToUser(recipientUserId, 'inboxMessage', savedMessage);
    }

    if (!this.isOnline(recipientUserId)) {
      try {
        await this.notificationsService.createNotification(
          recipientUserId,
          'Nuevo mensaje',
          savedMessage.flaggedByFilter
            ? 'Tienes un nuevo mensaje.'
            : `Tienes un nuevo mensaje: "${savedMessage.content.replace(/[&<>'"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[m] || m)).slice(0, 80)}"`,
          'CHAT',
          `/chat/${chatSessionId}`,
        );
      } catch (notifyError) {
        this.logger.error(`No se pudo notificar al usuario ${recipientUserId}`, notifyError);
      }
    }
  }
}
