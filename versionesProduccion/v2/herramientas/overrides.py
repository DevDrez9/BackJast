# Respuestas de los endpoints que en Swagger no declaran un esquema de respuesta.
# Escritas a partir del código de los servicios (lo que realmente devuelve cada uno).

UUID = "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70"
DATE = "2026-10-02T15:00:00.000Z"

ADDRESS = {
    "id": UUID, "buyerId": UUID, "label": "Casa", "department": "LA_PAZ", "city": "El Alto",
    "address": "Av. 6 de Marzo #1200", "reference": "Frente a la plaza", "lat": "-16.5103", "lng": "-68.1267",
    "phone": "70000000", "isDefault": True, "createdAt": DATE, "updatedAt": DATE, "deletedAt": None,
}

STAFF = {
    "id": UUID, "sellerId": UUID, "userId": UUID, "isActive": True, "canPrepareOrders": False, "createdAt": DATE,
    "user": {"email": "encargado@tienda.com", "phone": "70000002", "profilePictureUrl": None, "status": "ACTIVE"},
}

METRICS = {
    "from": "2026-10-01T15:00:00.000Z", "to": DATE, "granularity": "hour", "timezone": "UTC",
    "staff": [{
        "staffUserId": UUID, "email": "encargado@tienda.com", "role": "STAFF",
        "totals": {"replies": 42, "answeredChats": 18, "avgResponseSec": 95, "activeHours": 6,
                   "repliesPerActiveHour": 7, "maxRepliesInAnHour": 12},
        "series": [{"bucket": "2026-10-02T14:00:00.000Z", "replies": 12, "answeredChats": 5, "avgResponseSec": 80}],
    }],
}

SHIPMENT_WITH_ORDERS = {
    "id": UUID, "paymentIntentId": UUID, "buyerId": UUID, "status": "READY_FOR_PICKUP", "isIntercity": False,
    "originDepartment": "LA_PAZ", "originCity": "La Paz", "originZone": "LA_PAZ:la paz el alto",
    "destDepartment": "LA_PAZ", "destCity": "El Alto", "destZone": "LA_PAZ:la paz el alto",
    "dropoffAddress": "Av. 6 de Marzo #1200", "dropoffReference": "Frente a la plaza", "dropoffLat": None, "dropoffLng": None,
    "dropoffPhone": "70000000", "pickupDeliveryId": None, "dropoffDeliveryId": None,
    "carrierName": None, "carrierTrackingCode": None, "carrierReceiptUrl": None,
    "deliveryFee": "15", "intercityFee": "0", "estimatedDays": 0, "codeAttempts": 0,
    "assignedAt": None, "pickedUpAt": None, "dispatchedAt": None, "arrivedAt": None, "deliveredAt": None,
    "failedReason": None, "proofPhotoUrl": None, "createdAt": DATE, "updatedAt": DATE,
    "orders": [{
        "id": UUID, "quantity": 1, "deliveryStatus": "READY_FOR_PICKUP", "paymentStatus": "HELD_IN_ESCROW",
        "readyAt": DATE, "pickedUpAt": None,
        "product": {"id": UUID, "title": "Polera oversize", "imageUrls": ["https://cdn/x.webp"],
                    "seller": {"id": UUID, "storeName": "Moda Andina", "department": "LA_PAZ", "city": "La Paz",
                               "pickupAddress": "Calle Comercio #456", "pickupReference": "Local 12", "pickupLat": None,
                               "pickupLng": None, "pickupPhone": "70000001", "pickupHours": "Lun-Sáb 9:00-19:00"}},
    }],
}
POOL_ITEM = {k: v for k, v in SHIPMENT_WITH_ORDERS.items()
             if k not in ("dropoffAddress", "dropoffReference", "dropoffLat", "dropoffLng", "dropoffPhone")}
POOL_ITEM["leg"] = "PICKUP"

RIDER = {
    "id": UUID, "userId": UUID, "isVerified": True, "isActive": True, "department": "LA_PAZ", "city": "El Alto",
    "vehicleType": "Moto", "licensePlate": "1234-ABC", "createdAt": DATE,
    "user": {"email": "repartidor1@mail.com", "phone": "70000003", "status": "ACTIVE"},
}
DELIVERY_RATE = {"id": UUID, "department": "LA_PAZ", "city": "El Alto", "fee": "12", "isActive": True, "createdAt": DATE, "updatedAt": DATE}
INTERCITY_RATE = {"id": UUID, "originDepartment": "COCHABAMBA", "destDepartment": "LA_PAZ", "shippingFee": "25",
                  "extraDeliveryFee": "10", "estimatedDays": 2, "isActive": True, "createdAt": DATE, "updatedAt": DATE}
FEATURED_RATE = {"id": UUID, "target": "PRODUCT", "department": None, "pricePerDay": "10", "maxSlots": 12, "minDays": 1,
                 "maxDays": 30, "isActive": True, "createdAt": DATE, "updatedAt": DATE}
PLACEMENT = {"id": UUID, "sellerId": UUID, "target": "PRODUCT", "productId": UUID, "rateId": UUID, "paymentIntentId": UUID,
             "pricePerDay": "10", "days": 7, "amount": "70", "startsAt": DATE, "endsAt": "2026-10-09T15:00:00.000Z",
             "status": "AWAITING_PAYMENT", "expiryNotifiedAt": None, "createdAt": DATE, "updatedAt": DATE}
PRODUCT_CARD = {"id": UUID, "title": "Polera oversize", "price": "120", "imageUrls": ["https://cdn/x.webp"], "department": "LA_PAZ",
                "city": "La Paz", "stockAvailable": 8, "viewCount": 340, "publishedAt": DATE, "sellerId": UUID,
                "seller": {"storeName": "Moda Andina", "logoUrl": None}, "offers": [], "sponsored": True}
STORE_CARD = {"id": UUID, "storeName": "Moda Andina", "logoUrl": None, "bannerUrl": None, "department": "LA_PAZ", "city": "La Paz",
              "viewCount": 1200, "storeCategory": {"id": UUID, "name": "Ropa"}, "isVerified": True, "sponsored": False}
CATALOG_PRODUCT = {"id": UUID, "title": "Polera oversize", "description": "100% algodón", "price": "120", "stockAvailable": 8,
                   "imageUrls": ["https://cdn/x.webp"], "measurements": {"unit": "cm", "sizes": {"M": {"largo": 70, "ancho_pecho": 51}}},
                   "publishedAt": DATE, "viewCount": 340, "status": "ACTIVE", "department": "LA_PAZ", "city": "La Paz",
                   "sellerId": UUID, "subcategory": {"id": UUID, "name": "Poleras", "categoryId": UUID}, "offers": []}

OVERRIDES = {
    "GET /users/me/addresses": {"status": 200, "body": [ADDRESS]},
    "POST /users/me/addresses": {"status": 201, "body": ADDRESS, "note": "La primera dirección queda como predeterminada. Máximo 10."},
    "PATCH /users/me/addresses/{id}": {"status": 200, "body": ADDRESS},
    "DELETE /users/me/addresses/{id}": {"status": 200, "body": {"message": "Dirección eliminada"}},
    "GET /categories/subcategories/{id}/measurement-fields": {"status": 200, "body": {
        "subcategoryId": UUID, "categoryId": UUID, "requiresMeasurements": True, "unit": "cm",
        "required": ["largo", "ancho_pecho", "hombros", "largo_manga"],
        "allowed": ["largo", "ancho_pecho", "hombros", "largo_manga", "cintura", "cadera"]}},
    "GET /stores/staff/me/metrics": {"status": 200, "body": METRICS},
    "GET /stores/staff/metrics": {"status": 200, "body": METRICS},
    "GET /stores/staff": {"status": 200, "body": [STAFF]},
    "POST /stores/staff": {"status": 201, "body": STAFF},
    "PATCH /stores/staff/{id}": {"status": 200, "body": STAFF, "note": "Al desactivar, sus conexiones de chat se cierran al instante."},
    "DELETE /stores/staff/{id}": {"status": 200, "body": {"message": "Encargado eliminado"}},
    "GET /stores/{sellerId}/catalog": {"status": 200, "body": {"data": [CATALOG_PRODUCT], "nextCursor": "MjAyNi0xMC0wMlQxNTowMDowMC4wMDBafDNmMWMy..."},
                                       "note": "Con `groupBy=day` en lugar de `data` llega `groups: [{ date: \"2026-10-02\", products: [...] }]`. `nextCursor` es `null` en la última página."},
    "PATCH /orders/{id}/ready": {"status": 200, "body": {"message": "Orden lista. El envío ya está disponible para los repartidores.", "shipmentReadyForPickup": True}},
    "GET /orders/{id}/delivery-code": {"status": 200, "body": {"shipmentId": UUID, "code": "482913", "status": "IN_TRANSIT"}},
    "GET /payment-intents/me/last-expired": {"status": 200, "body": {
        "intent": {"id": UUID, "purpose": "CHECKOUT", "status": "EXPIRED", "totalAmount": "265", "qrExpiresAt": DATE, "createdAt": DATE,
                   "orders": [{"id": UUID, "quantity": 1, "product": {"id": UUID, "title": "Polera oversize", "imageUrls": []}}]},
        "canReport": True, "reason": None},
        "note": "Sin QR vencidos: `{ \"intent\": null, \"canReport\": false, \"reason\": \"No tienes pagos vencidos\" }`."},
    "POST /payment-intents/{id}/report-payment": {"status": 201, "body": {"ticketId": UUID, "paymentIntentId": UUID, "status": "OPEN"}},
    "GET /admin/payment-intents/{id}": {"status": 200, "body": {
        "id": UUID, "purpose": "CHECKOUT", "status": "EXPIRED", "itemsAmount": "250", "deliveryAmount": "15", "totalAmount": "265",
        "refundedAmount": "0", "qrExpiresAt": DATE, "providerRef": None, "paidAt": None,
        "buyer": {"id": UUID, "userId": UUID, "user": {"email": "comprador@mail.com", "phone": "70000000"}}, "seller": None,
        "orders": [{"id": UUID, "quantity": 1, "totalAmount": "250", "paymentStatus": "REFUNDED",
                    "product": {"id": UUID, "title": "Polera oversize", "stockAvailable": 8, "status": "ACTIVE"}}],
        "featuredPlacement": None, "paymentLogs": [],
        "canRecover": True, "recoveryHours": 48,
        "tickets": [{"id": UUID, "entityType": "PAYMENT", "relatedEntityId": UUID, "status": "OPEN", "reason": "Pago reportado de un QR vencido por 265.00 Bs. Referencia: BNB-889211.", "imageUrls": ["https://cdn/comprobante.webp"]}]}},
    "POST /admin/payment-intents/{id}/verify": {"status": 201, "body": {"paymentIntentId": UUID, "result": "RECOVERED"},
                                                "note": "`result`: `CONFIRMED` (el QR seguía vigente) · `RECOVERED` (compra recuperada) · `REFUNDED` · `REFUND_FAILED` (gestionar a mano) · `ALREADY_PROCESSED`."},
    "POST /admin/payment-intents/{id}/reject-report": {"status": 201, "body": {"paymentIntentId": UUID, "closedTickets": 1}},
    "GET /delivery/available": {"status": 200, "body": [POOL_ITEM], "note": "`leg`: `PICKUP` (recoger en tiendas de mi zona) o `DROPOFF` (interciudad que llegó a mi zona). Sin dirección del comprador hasta tomar el envío."},
    "GET /delivery/shipments": {"status": 200, "body": [SHIPMENT_WITH_ORDERS]},
    "GET /delivery/shipments/{id}": {"status": 200, "body": SHIPMENT_WITH_ORDERS},
    "POST /delivery/shipments/{id}/claim": {"status": 201, "body": {"message": "Envío asignado. Recoge cada pedido en su tienda."}},
    "POST /delivery/orders/{orderId}/pickup": {"status": 201, "body": {"message": "Todas las órdenes recogidas. Ya puedes salir.", "shipmentPickedUp": True}},
    "POST /delivery/shipments/{id}/start": {"status": 201, "body": {"message": "Envío en camino"}},
    "POST /delivery/shipments/{id}/dispatch": {"status": 201, "body": {"message": "Envío despachado al transporte"}},
    "POST /delivery/shipments/{id}/deliver": {"status": 201, "body": {"message": "Entrega confirmada", "confirmationDeadline": "2026-10-03T15:00:00.000Z"}},
    "POST /delivery/shipments/{id}/fail": {"status": 201, "body": {"message": "Entrega fallida registrada. Soporte revisará el caso."}},
    "POST /admin/delivery/riders": {"status": 201, "body": RIDER},
    "GET /admin/delivery/riders": {"status": 200, "body": [RIDER]},
    "PATCH /admin/delivery/riders/{id}": {"status": 200, "body": RIDER},
    "GET /admin/delivery/rates": {"status": 200, "body": [DELIVERY_RATE]},
    "POST /admin/delivery/rates": {"status": 201, "body": DELIVERY_RATE},
    "DELETE /admin/delivery/rates/{id}": {"status": 200, "body": {"message": "Tarifa eliminada"}},
    "GET /admin/delivery/intercity-rates": {"status": 200, "body": [INTERCITY_RATE]},
    "POST /admin/delivery/intercity-rates": {"status": 201, "body": INTERCITY_RATE},
    "DELETE /admin/delivery/intercity-rates/{id}": {"status": 200, "body": {"message": "Tarifa eliminada"}},
    "GET /admin/delivery/shipments": {"status": 200, "body": {"data": [{**{k: v for k, v in SHIPMENT_WITH_ORDERS.items() if k != "orders"},
                                                                       "pickupDelivery": None, "dropoffDelivery": None,
                                                                       "orders": [{"id": UUID, "deliveryStatus": "READY_FOR_PICKUP", "paymentStatus": "HELD_IN_ESCROW", "product": {"title": "Polera oversize", "sellerId": UUID}}]}],
                                                              "total": 1, "page": 1, "limit": 20}},
    "PATCH /admin/delivery/shipments/{id}/assign": {"status": 200, "body": {"message": "Repartidor asignado"}},
    "POST /admin/delivery/shipments/{id}/arrived": {"status": 201, "body": {"message": "Envío marcado como llegado a destino"}},
    "POST /admin/delivery/shipments/{id}/fail": {"status": 201, "body": {"message": "Envío marcado como fallido"}},
    "POST /admin/delivery/shipments/{id}/retry": {"status": 201, "body": {"message": "Reintento de entrega programado"}},
    "POST /admin/delivery/shipments/{id}/return": {"status": 201, "body": {"message": "Envío marcado como devuelto a la tienda. Resuelve la disputa de cada orden."}},
    "GET /admin/delivery/report": {"status": 200, "body": {"from": "2026-10-01T00:00:00.000Z", "to": "2026-10-31T23:59:59.999Z", "totalShipments": 1,
                                                          "riders": [{"deliveryProfileId": UUID, "pickups": 1, "dropoffs": 1, "shipments": [UUID], "collectedFees": "15", "rider": RIDER}]}},
    "GET /featured/rates": {"status": 200, "body": [FEATURED_RATE]},
    "GET /featured/availability": {"status": 200, "body": {"rateId": UUID, "pricePerDay": "10", "amount": "70", "minDays": 1, "maxDays": 30, "maxSlots": 12,
                                                          "slotsLeft": 5, "available": True, "startsAt": DATE, "endsAt": "2026-10-09T15:00:00.000Z"}},
    "POST /featured/placements": {"status": 201, "body": {"placement": PLACEMENT, "qrData": {"qrImageBase64": "iVBORw0KGgo...", "expirationDate": "2026-10-02T15:15:00.000Z"},
                                                         "paymentIntentId": UUID, "qrExpiresAt": "2026-10-02T15:15:00.000Z"}},
    "GET /featured/placements/mine": {"status": 200, "body": [{**PLACEMENT, "status": "ACTIVE", "product": {"id": UUID, "title": "Polera oversize", "imageUrls": []},
                                                              "paymentIntent": {"status": "PAID", "qrCodeUrl": "data:image/png;base64,...", "qrExpiresAt": DATE}}]},
    "GET /admin/featured/rates": {"status": 200, "body": [FEATURED_RATE]},
    "POST /admin/featured/rates": {"status": 201, "body": FEATURED_RATE},
    "DELETE /admin/featured/rates/{id}": {"status": 200, "body": {"message": "Tarifa eliminada"},
                                          "note": "Si la tarifa ya tiene compras se desactiva en lugar de borrarse: `{ \"message\": \"La tarifa tiene compras asociadas: se desactivó en lugar de borrarse\" }`."},
    "GET /admin/featured/placements": {"status": 200, "body": [{**PLACEMENT, "status": "ACTIVE", "seller": {"id": UUID, "storeName": "Moda Andina"},
                                                               "product": {"id": UUID, "title": "Polera oversize"}, "paymentIntent": {"status": "PAID", "refundedAmount": "0"}}]},
    "PATCH /admin/featured/placements/{id}/cancel": {"status": 200, "body": {"message": "Destacado cancelado", "refunded": "50"}},
    "GET /admin/featured/revenue": {"status": 200, "body": {"total": "350", "count": 5, "days": [{"day": "2026-10-02", "amount": "70"}]}},
    "POST /analytics/views": {"status": 200, "body": {"counted": True}, "note": "`counted: false` si el mismo visitante ya la vio en los últimos 30 min, o si es el dueño/encargado de la tienda."},
    "GET /home/featured": {"status": 200, "body": {"type": "products", "items": [PRODUCT_CARD]},
                           "note": "Con `type=stores` cada ítem tiene la forma `" + str(STORE_CARD).replace("'", '"').replace("True", "true").replace("False", "false").replace("None", "null") + "`."},
}
