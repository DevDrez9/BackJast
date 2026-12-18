import { CHAT_USER_BLOCKED } from './chat-blocks.util';
import { SaleOffersService } from './sale-offers.service';
import { CreateSaleOfferDto, SaleOfferDto } from './dto/sale-offer.dto';
import { OpenChatSessionDto, PaySaleOfferDto } from '../swagger/responses';
import { SendLocationDto } from './dto/send-location.dto';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import {
  ApiEndpoint,
  ChatSessionDetailDto,
  ChatSessionListItemDto,
  ChatSessionCountsDto,
  MessageEntity,
  ChatUnreadSummaryDto,
  ChatReadResponseDto,
} from '../swagger';
import { SendMessageBodyDto } from './dto/send-message.dto';
import { SendPaymentProofDto } from './dto/send-payment-proof.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CreateChatSessionDto } from './dto/create-chat-session.dto';
import { ChatSessionCountsQueryDto, ListChatSessionsQueryDto } from './dto/list-chat-sessions.dto';
import { ListMessagesQueryDto } from './dto/list-messages.dto';

@ApiTags('Chat')
@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly chatGateway: ChatGateway,
    private readonly saleOffers: SaleOffersService,
  ) {}

  @Post('sessions')
  @ApiEndpoint({
    summary: 'Abrir (o recuperar) un chat: comprador por producto, o tienda por orden',
    description:
      '**Comprador** `{ productId }`: idempotente, reutiliza la sesión activa del comprador, vendedor y producto (`isNew=false`). ' +
      'Si es nueva, `autoReply` trae el saludo del producto o la respuesta automática habilitada de la tienda con precio, stock, ' +
      'tallas/medidas y costo de envío estimado. La tienda recibe el evento WS `newChatSession`.\n\n' +
      '**Tienda** `{ orderId }` (dueño o encargado de la tienda de esa orden, orden ya pagada): abre o recupera la misma sesión con el comprador ' +
      'de la orden (sin respuesta automática) y la vincula a la orden. Si es nueva, el comprador recibe el evento WS `newChatSession`. ' +
      'El filtro de contenido y los strikes se aplican igual.\n\n' +
      'Después, unirse por Socket.IO con `joinChat { chatSessionId: id }`.',
    auth: true,
    validation: true,
    errors: {
      400: [
        'Solo un comprador puede iniciar una consulta de chat',
        'El vendedor ya no está disponible',
        'No puedes iniciar un chat contigo mismo sobre tu propio producto',
        'La orden todavía no fue pagada',
        'El comprador ya no está disponible',
        'Envía productId (comprador) u orderId (tienda)',
      ],
      403: ['Solo la tienda de la orden (dueño o encargado) puede iniciar este chat', CHAT_USER_BLOCKED],
      404: ['Producto no encontrado', 'Orden no encontrada'],
    },
  })
  @ApiCreatedResponse({ type: OpenChatSessionDto })
  async createSession(@CurrentUser() user: any, @Body() dto: CreateChatSessionDto) {
    if (dto.orderId && !dto.productId) {
      return this.chatService.createSessionForStoreOrder(user.userId, dto.orderId);
    }
    const session = await this.chatService.createSessionForBuyer(user.userId, dto.productId!);
    if (session.isNew) this.chatGateway.emitNewSession(session.sellerId, session);
    return session;
  }

  @Get('sessions')
  @ApiEndpoint({
    summary: 'Listar mis conversaciones',
    description:
      'Ordenadas por actividad (updatedAt desc). Filtros opcionales: `role=buyer|seller` y `stage`. Los encargados de tienda ' +
      '(STORE_MANAGER) ven las conversaciones de su tienda con `role=seller`. `assignedStaff` indica quién la atiende. Se ocultan las conversaciones con usuarios que bloqueaste. ' +
      'Pestañas del vendedor: CONSULTA_NUEVA = "Nuevo chat", POR_CONCRETAR = "En negociación" (al responder la tienda o emitir una tarjeta), ' +
      'VENTA_CONCLUIDA = "Venta concretada" (pago de una orden o confirmación manual de la tienda). Refrescar la lista tras un cambio de etapa.\n\n' +
      'Cada conversación trae `lastMessage` (o null), `unreadCount` (mensajes del otro lado posteriores a mi última lectura), `myRole` ' +
      'y el nombre visible del comprador (`buyer.user.displayName`). Marcar como leída con `POST /chat/sessions/:id/read`.',
    auth: true,
    validation: true,
  })
  @ApiOkResponse({ type: [ChatSessionListItemDto] })
  getMySessions(@CurrentUser() user: any, @Query() query: ListChatSessionsQueryDto) {
    return this.chatService.getUserSessions(user.userId, query);
  }

  @Get('sessions/counts')
  @ApiEndpoint({
    summary: 'Contadores de conversaciones por etapa (badges de pestañas)',
    description: 'Siempre devuelve las 4 etapas (0 si no hay).',
    auth: true,
    validation: true,
  })
  @ApiOkResponse({ type: ChatSessionCountsDto })
  getMySessionCounts(@CurrentUser() user: any, @Query() query: ChatSessionCountsQueryDto) {
    return this.chatService.getUserSessionCounts(user.userId, query.role);
  }

  @Get('unread-count')
  @ApiEndpoint({
    summary: 'Total de mensajes no leídos (badge)',
    description: 'Suma de `unreadCount` de mis conversaciones. Con `role` se limita a comprador o tienda.',
    auth: true,
    validation: true,
  })
  @ApiOkResponse({ type: ChatUnreadSummaryDto })
  getUnread(@CurrentUser() user: any, @Query() query: ChatSessionCountsQueryDto) {
    return this.chatService.getUnreadSummary(user.userId, query.role);
  }

  @Post('sessions/:sessionId/archive')
  @HttpCode(200)
  archive(@Param('sessionId') id: string, @CurrentUser() user: { userId: string }) {
    return this.chatService.setArchived(id, user.userId, true);
  }

  @Post('sessions/:sessionId/unarchive')
  @HttpCode(200)
  unarchive(@Param('sessionId') id: string, @CurrentUser() user: { userId: string }) {
    return this.chatService.setArchived(id, user.userId, false);
  }

  @Get('sessions/:sessionId')
  @ApiEndpoint({ summary: 'Detalle de la conversación', auth: true })
  @ApiOkResponse({ type: ChatSessionDetailDto })
  getSession(@Param('sessionId') sessionId: string, @CurrentUser() user: { userId: string }) {
    return this.chatService.getSessionDetail(sessionId, user.userId);
  }

  @Post('sessions/:sessionId/offers')
  @ApiEndpoint({ summary: 'Enviar una tarjeta de venta', auth: true, errors: { 403: CHAT_USER_BLOCKED } })
  @ApiCreatedResponse({ type: SaleOfferDto })
  createOffer(@Param('sessionId') sessionId: string, @CurrentUser() user: { userId: string }, @Body() dto: CreateSaleOfferDto) {
    return this.saleOffers.create(sessionId, user.userId, dto);
  }

  @Get('sessions/:sessionId/offers')
  @ApiOkResponse({ type: [SaleOfferDto] })
  listOffers(@Param('sessionId') sessionId: string, @CurrentUser() user: { userId: string }) {
    return this.saleOffers.list(sessionId, user.userId);
  }

  @Post('offers/:offerId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: SaleOfferDto })
  cancelOffer(@Param('offerId') offerId: string, @CurrentUser() user: { userId: string }) {
    return this.saleOffers.cancel(offerId, user.userId);
  }

  @Post('offers/:offerId/pay')
  @ApiCreatedResponse({ type: PaySaleOfferDto })
  payOffer(@Param('offerId') offerId: string, @CurrentUser() user: { userId: string }) {
    return this.saleOffers.pay(offerId, user.userId);
  }

  @Post('sessions/:sessionId/read')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: 'Marcar una conversación como leída',
    description:
      'Pone en 0 los no leídos de mi lado. La tienda comparte la marca de lectura entre el dueño y sus encargados. ' +
      'No cambia el orden de la bandeja. Enviar un mensaje también marca la conversación como leída.',
    auth: true,
    errors: { 400: 'No tienes acceso a esta sesión', 404: 'Sesión no encontrada' },
  })
  @ApiOkResponse({ type: ChatReadResponseDto })
  markRead(@Param('sessionId') sessionId: string, @CurrentUser() user: any) {
    return this.chatService.markAsRead(sessionId, user.userId);
  }

  @Post('sessions/:sessionId/messages')
  @Throttle({ default: { limit: 20, ttl: 10000 } })
  @ApiEndpoint({
    summary: 'Enviar un mensaje por REST (respaldo del socket)',
    description:
      'Mismo efecto que el evento Socket.IO `sendMessage`: filtro de contenido (suspensión a los 3 strikes y baneo a los 5), métricas de respuesta, ' +
      'evento `newMessage` a la sala de la sesión (y `storeMessage` / `inboxMessage` a la bandeja del destinatario) y notificación si no está conectado. ' +
      'Con fromLiveClaim=true, un mensaje del comprador solicita el QR vigente de la tienda, como máximo una vez cada 10 minutos por chat. ' +
      'Usarlo solo cuando el socket está caído.',
    auth: true,
    validation: true,
    throttle: '20 solicitudes / 10 s',
    errors: {
      400: ['No tienes acceso a esta sesión', 'El mensaje no puede estar vacío'],
      403: CHAT_USER_BLOCKED,
      404: 'Sesión de chat no encontrada',
    },
  })
  @ApiCreatedResponse({ type: MessageEntity })
  async sendMessage(@Param('sessionId') sessionId: string, @CurrentUser() user: any, @Body() dto: SendMessageBodyDto) {
    const { message } = await this.chatGateway.deliverMessage(user.userId, sessionId, dto.content, undefined, dto.fromLiveClaim);
    return message;
  }

  @Post('sessions/:sessionId/payment-qr')
  @Throttle({ default: { limit: 20, ttl: 10000 } })
  @ApiEndpoint({
    summary: 'Compartir el QR de cobro de la tienda en el chat',
    description: 'El dueño o encargado envía un mensaje PAYMENT_QR con meta { imageUrl, expiresAt }. Se emite por newMessage.',
    auth: true,
    errors: {
      400: 'No tienes acceso a esta sesión',
      403: ['Solo la tienda puede enviar su QR de cobro', CHAT_USER_BLOCKED],
      404: 'Sesión de chat no encontrada',
      409: ['Primero sube tu QR de cobro', 'Tu QR de cobro venció, sube uno nuevo'],
    },
  })
  @ApiCreatedResponse({ type: MessageEntity })
  sendPaymentQr(@Param('sessionId') sessionId: string, @CurrentUser() user: { userId: string }) {
    return this.chatGateway.deliverPaymentQr(user.userId, sessionId);
  }

  @Post('sessions/:sessionId/payment-proof')
  @Throttle({ default: { limit: 20, ttl: 10000 } })
  @ApiEndpoint({
    summary: 'Enviar un comprobante de pago en el chat',
    description: 'El comprador envía un mensaje PAYMENT_PROOF con meta { imageUrl }. Se emite por newMessage.',
    auth: true,
    errors: {
      400: 'La imagen del comprobante no es válida',
      403: ['Solo el comprador puede enviar el comprobante', CHAT_USER_BLOCKED],
      404: 'Sesión de chat no encontrada',
    },
  })
  @ApiCreatedResponse({ type: MessageEntity })
  sendPaymentProof(@Param('sessionId') sessionId: string, @CurrentUser() user: { userId: string }, @Body() dto: SendPaymentProofDto) {
    return this.chatGateway.deliverPaymentProof(user.userId, sessionId, dto.imageUrl);
  }

  @Post('sessions/:sessionId/mark-paid')
  @HttpCode(HttpStatus.OK)
  @ApiEndpoint({
    summary: 'Marcar el pedido como pagado en el chat',
    description: 'El dueño o encargado pasa el chat a VENTA_CONCLUIDA y envía un mensaje SYSTEM. Repetir la solicitud devuelve la sesión sin duplicar el mensaje.',
    auth: true,
    errors: {
      400: 'No tienes acceso a esta sesión',
      403: 'Solo la tienda puede marcar el pedido como pagado',
      404: 'Sesión no encontrada',
      409: 'No puedes marcar como pagado un chat cerrado por disputa',
    },
  })
  @ApiOkResponse({ type: ChatSessionDetailDto })
  markPaid(@Param('sessionId') sessionId: string, @CurrentUser() user: { userId: string }) {
    return this.chatService.markPaid(sessionId, user.userId);
  }

  @Post(':sessionId/location')
  @Throttle({ default: { limit: 20, ttl: 10000 } })
  @ApiEndpoint({ summary: 'Compartir ubicación en el chat', auth: true, errors: { 403: CHAT_USER_BLOCKED } })
  @ApiCreatedResponse({ type: MessageEntity })
  async sendLocation(@Param('sessionId') sessionId: string, @CurrentUser() user: any, @Body() dto: SendLocationDto) {
    const { message } = await this.chatGateway.deliverMessage(user.userId, sessionId, dto.label?.trim() || 'Ubicación compartida', dto);
    return message;
  }

  @Get('sessions/:sessionId/messages')
  @ApiEndpoint({
    summary: 'Historial de mensajes de una conversación',
    description:
      'Devuelve hasta `limit` mensajes en orden cronológico ascendente (el último es el más reciente). Para cargar más antiguos, ' +
      'mandar `before` = createdAt del mensaje más viejo que ya tenés.',
    auth: true,
    validation: true,
    errors: { 400: 'No tienes acceso a esta sesión', 404: 'Sesión no encontrada' },
  })
  @ApiOkResponse({ type: [MessageEntity] })
  getSessionMessages(
    @Param('sessionId') sessionId: string,
    @CurrentUser() user: any,
    @Query() query: ListMessagesQueryDto,
  ) {
    const before = query.before ? new Date(query.before) : undefined;
    return this.chatService.getSessionMessages(sessionId, user.userId, query.limit, before);
  }
}
