-- Cierra chats activos con una orden terminada conservando la orden y los mensajes.
UPDATE "ChatSession" AS chat
SET "stage" = CASE
      WHEN orden."paymentStatus" = 'DISPUTED' THEN 'CERRADO_DISPUTA'::"ChatStage"
      ELSE 'VENTA_CONCLUIDA'::"ChatStage"
    END,
    "updatedAt" = CURRENT_TIMESTAMP
FROM "OrderTicket" AS orden
JOIN "PaymentIntent" AS intent ON intent."id" = orden."paymentIntentId"
WHERE chat."orderId" = orden."id"
  AND chat."stage" IN ('CONSULTA_NUEVA', 'POR_CONCRETAR')
  AND (
    orden."paymentStatus" = 'DISPUTED'
    OR (orden."paymentStatus" = 'RELEASED_TO_SELLER' AND orden."deliveryStatus" = 'DELIVERED')
    OR (orden."paymentStatus" = 'REFUNDED' AND intent."status" NOT IN ('EXPIRED', 'CANCELLED'))
    OR (
      orden."paymentStatus" IN ('AWAITING_QR', 'REFUNDED')
      AND intent."status" IN ('EXPIRED', 'CANCELLED')
      AND NOT EXISTS (
        SELECT 1
        FROM "SaleOffer" AS tarjeta
        LEFT JOIN "OrderTicket" AS orden_tarjeta ON orden_tarjeta."id" = tarjeta."orderId"
        LEFT JOIN "PaymentIntent" AS intent_tarjeta ON intent_tarjeta."id" = orden_tarjeta."paymentIntentId"
        WHERE tarjeta."chatSessionId" = chat."id"
          AND (
            (tarjeta."status" = 'PENDING' AND tarjeta."expiresAt" > CURRENT_TIMESTAMP)
            OR (tarjeta."status" = 'PAYING' AND intent_tarjeta."status" = 'AWAITING_PAYMENT'
                AND intent_tarjeta."qrExpiresAt" > CURRENT_TIMESTAMP)
          )
      )
    )
    OR (
      orden."paymentStatus" IN ('HELD_IN_ESCROW', 'PROCESSING_PAYOUT', 'RELEASED_TO_SELLER')
      AND EXISTS (
        SELECT 1
        FROM "SupportTicket" AS ticket
        WHERE ticket."entityType" = 'ORDER' AND ticket."relatedEntityId" = orden."id"
          AND ticket."status" = 'RESOLVED' AND ticket."deletedAt" IS NULL
          AND ticket."resolutionAction" IN ('RELEASE_TO_SELLER', 'PARTIAL_REFUND')
      )
    )
  );
