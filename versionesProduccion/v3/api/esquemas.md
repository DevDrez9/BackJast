# Esquemas (modelos de request y response)

Todos los objetos que aparecen en la referencia. Los montos llegan como **string** decimal (`"120.5"`) y se envían como **number**.

<a id="addcartitemdto"></a>

## AddCartItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Id del producto (debe estar ACTIVE) |
| `quantity` | integer | sí | Unidades a sumar. Si el producto ya está en el carrito, se SUMA a la cantidad existente — mín. 1 |
| `size` | string | no | Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`); prohibida si no tiene. El mismo producto en otra talla es otro ítem del carrito. El stock es único por producto (suma todas las tallas) |

<a id="addfavoritedto"></a>

## AddFavoriteDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Product.id |

<a id="adminfailshipmentdto"></a>

## AdminFailShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

<a id="adminintentbuyerdto"></a>

## AdminIntentBuyerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `userId` | string | sí |  |
| `user` | object | sí |  |

<a id="adminintentlogdto"></a>

## AdminIntentLogDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `eventType` | string | sí |  |
| `amount` | string | sí |  |
| `providerRef` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |

<a id="adminintentorderdto"></a>

## AdminIntentOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `quantity` | integer | sí |  |
| `totalAmount` | string | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `product` | object | sí | Producto con su stock ACTUAL |

<a id="adminintentsellerdto"></a>

## AdminIntentSellerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `userId` | string | sí |  |
| `storeName` | string | sí |  |

<a id="adminkycstatusbody"></a>

## AdminKycStatusBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |

<a id="adminpaymentintentdetaildto"></a>

## AdminPaymentIntentDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | transactionId del QR (un QR por checkout o por compra de destacado) |
| `purpose` | `CHECKOUT` \| `FEATURED` | sí |  |
| `buyerId` | string | sí | BuyerProfile.id (CHECKOUT); null en destacados — puede ser `null` |
| `sellerId` | string | sí | SellerProfile.id (FEATURED); null en checkouts — puede ser `null` |
| `itemsAmount` | string | sí | Suma de productos |
| `deliveryAmount` | string | sí | Suma de envíos |
| `totalAmount` | string | sí | Total del QR |
| `refundedAmount` | string | sí | Monto ya devuelto al pagador (reembolsos totales o parciales) |
| `status` | `AWAITING_PAYMENT` \| `PAID` \| `EXPIRED` \| `CANCELLED` \| `PARTIALLY_REFUNDED` \| `REFUNDED` | sí |  |
| `qrCodeUrl` | string | no | Solo lo ve el dueño del QR mientras se puede pagar |
| `qrExpiresAt` | string (fecha ISO) | sí | Vence a los 15 min: el checkout queda EXPIRED y el stock se libera. Un pago que llegue después puede recuperar la compra (ver /payment-intents) |
| `paidAt` | string (fecha ISO) | sí | Cuándo se confirmó el pago — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `providerRef` | string | sí | puede ser `null` |
| `buyer` | [AdminIntentBuyerDto](esquemas.md#adminintentbuyerdto) | sí | puede ser `null` |
| `seller` | [AdminIntentSellerDto](esquemas.md#adminintentsellerdto) | sí | puede ser `null` |
| `orders` | [AdminIntentOrderDto](esquemas.md#adminintentorderdto)[] | sí |  |
| `featuredPlacement` | [IntentFeaturedDto](esquemas.md#intentfeatureddto) | sí | puede ser `null` |
| `paymentLogs` | [AdminIntentLogDto](esquemas.md#adminintentlogdto)[] | sí |  |
| `reports` | [SupportTicketEntity](esquemas.md#supportticketentity)[] | sí | Reportes de pago (tickets PAYMENT) del usuario sobre este QR |
| `canRecover` | boolean | sí | Si un pago verificado ahora recuperaría la compra |
| `recoveryHours` | integer | sí |  |

<a id="adminresolvedisputebody"></a>

## AdminResolveDisputeBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `action` | `REFUND_BUYER` \| `RELEASE_TO_SELLER` | sí |  |

<a id="adminriderdto"></a>

## AdminRiderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | DeliveryProfile.id (repartidor) |
| `userId` | string | sí |  |
| `isVerified` | boolean | sí |  |
| `isActive` | boolean | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `vehicleType` | string | sí | puede ser `null` |
| `licensePlate` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `user` | [AdminRiderUserDto](esquemas.md#adminrideruserdto) | sí |  |

<a id="adminrideruserdto"></a>

## AdminRiderUserDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `email` | string | sí |  |
| `displayName` | string | sí |  |
| `phone` | string | sí |  |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |

<a id="adminshipmentactiondto"></a>

## AdminShipmentActionDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `paymentIntentId` | string | sí |  |
| `status` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `isIntercity` | boolean | sí | true si la tienda está en otra zona de reparto (se suma envío + delivery extra) |
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `originCity` | string | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destCity` | string | sí |  |
| `originZone` | string | sí | Zona de reparto de origen (define qué repartidores ven el envío). La Paz y El Alto comparten zona |
| `destZone` | string | sí | Zona de reparto de destino |
| `buyerId` | string | sí | BuyerProfile.id |
| `dropoffAddress` | string | sí |  |
| `dropoffReference` | string | sí | puede ser `null` |
| `dropoffLat` | string | sí | Decimal como string — puede ser `null` |
| `dropoffLng` | string | sí | Decimal como string — puede ser `null` |
| `dropoffPhone` | string | sí |  |
| `pickupDeliveryId` | string | sí | puede ser `null` |
| `dropoffDeliveryId` | string | sí | puede ser `null` |
| `pickupRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que recoge en la(s) tienda(s) — puede ser `null` |
| `dropoffRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que entrega al comprador (en un envío local es el mismo que recoge) — puede ser `null` |
| `carrierName` | string | sí | puede ser `null` |
| `carrierTrackingCode` | string | sí | puede ser `null` |
| `carrierReceiptUrl` | string | sí | Foto del comprobante de la encomienda (interciudad) — puede ser `null` |
| `deliveryFee` | string | sí | Costo fijo de delivery |
| `intercityFee` | string | sí | Interciudad: envío + delivery extra |
| `estimatedDays` | integer | sí | Días estimados del transporte interciudad (0 = local) |
| `codeAttempts` | integer | sí | Intentos de PIN usados (máx. 5) |
| `assignedAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `dispatchedAt` | string (fecha ISO) | sí | puede ser `null` |
| `arrivedAt` | string (fecha ISO) | sí | puede ser `null` |
| `deliveredAt` | string (fecha ISO) | sí | puede ser `null` |
| `failedReason` | string | sí | puede ser `null` |
| `proofPhotoUrl` | string | sí | Foto de la entrega que subió el repartidor — puede ser `null` |
| `deliveryFeeRefunded` | boolean | sí | true si en una disputa se le devolvió al comprador el costo del envío |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `message` | string | sí |  |

<a id="adminshipmentlistdto"></a>

## AdminShipmentListDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [RiderShipmentDto](esquemas.md#ridershipmentdto)[] | sí |  |
| `total` | integer | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí |  |

<a id="adminstatsdto"></a>

## AdminStatsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `totalUsers` | integer | sí |  |
| `totalOrders` | integer | sí |  |
| `fundsInEscrow` | string | sí | Suma de órdenes HELD_IN_ESCROW (Decimal como string; "0" si no hay ninguna) |

<a id="adminsupportticketdto"></a>

## AdminSupportTicketDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `creatorId` | string | sí | User.id que creó el ticket |
| `supportAgentId` | string | sí | User.id del ADMIN que lo tomó — puede ser `null` |
| `entityType` | `ORDER` \| `PAYMENT` \| `REVIEW` \| `KYC_APPEAL` \| `USER` \| `PRODUCT` | sí |  |
| `relatedEntityId` | string | sí | id de la orden o reseña |
| `reason` | string | sí |  |
| `status` | `OPEN` \| `IN_PROGRESS` \| `RESOLVED` \| `CLOSED` | sí |  |
| `imageUrls` | string[] | sí |  |
| `resolutionAction` | string | sí | Cómo se resolvió: REFUND_BUYER \| PARTIAL_REFUND \| RELEASE_TO_SELLER \| REMOVE_REVIEW \| DISMISS \| DELIVERY_RETRY \| PAYMENT_CONFIRMED \| PAYMENT_RECOVERED \| PAYMENT_REFUNDED \| PAYMENT_REFUND_FAILED \| PAYMENT_REJECTED — puede ser `null` |
| `resolutionNote` | string | sí | puede ser `null` |
| `refundedAmount` | string | sí | Monto devuelto al comprador (Decimal como string) — puede ser `null` |
| `resolvedAt` | string (fecha ISO) | sí | puede ser `null` |
| `reference` | string | sí | Solo PAYMENT: referencia del comprobante — puede ser `null` |
| `receiptUrl` | string | sí | Solo PAYMENT: foto del comprobante — puede ser `null` |
| `note` | string | sí | Solo PAYMENT: nota del usuario — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `related` | [TicketRelatedDto](esquemas.md#ticketrelateddto) | sí | null si la entidad ya no existe o el tipo no aplica — puede ser `null` |

<a id="adminsupportticketpagedto"></a>

## AdminSupportTicketPageDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [AdminSupportTicketDto](esquemas.md#adminsupportticketdto)[] | sí |  |
| `total` | integer | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí |  |

<a id="adminuserlistitemdto"></a>

## AdminUserListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `email` | string | sí |  |
| `displayName` | string | sí |  |
| `sellerProfile` | [AdminUserSellerDto](esquemas.md#adminusersellerdto) | sí | Solo vendedores — puede ser `null` |
| `phone` | string | sí |  |
| `roles` | `ADMIN` \| `SUPPORT` \| `SELLER` \| `BUYER` \| `DELIVERY` \| `STORE_MANAGER`[] | sí |  |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |
| `strikes` | integer | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |

<a id="adminusersellerdto"></a>

## AdminUserSellerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |

<a id="adminuserstatusbody"></a>

## AdminUserStatusBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí | Cualquier valor distinto de ACTIVE bloquea el acceso (401) en ≤ 60 s |

<a id="apierrorresponsedto"></a>

## ApiErrorResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `statusCode` | integer | sí | Código HTTP (igual al status de la respuesta) |
| `message` | string \| string[] | sí | String en errores de negocio; array de strings en errores de validación de DTO |
| `error` | string | no | Texto del status HTTP |

<a id="assignshipmentdto"></a>

## AssignShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `deliveryProfileId` | string | sí | DeliveryProfile.id del repartidor |
| `leg` | `PICKUP` \| `DROPOFF` | sí | PICKUP = recojo en origen; DROPOFF = entrega en destino (interciudad) |

<a id="auditlogentity"></a>

## AuditLogEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `entity` | string | sí | Primer segmento de la URL en mayúsculas (o el segundo si es /admin/...) |
| `entityId` | string | sí |  |
| `action` | string | sí | CREATE (POST) \| UPDATE (PUT/PATCH) \| DELETE |
| `changedBy` | string | sí | puede ser `null` |
| `oldData` | object | sí | Estado previo (datos sensibles enmascarados con ***) — puede ser `null` |
| `newData` | object | sí | Body enviado (sensibles con ***); incluye _error/_status si la operación falló — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |

<a id="authresponsedto"></a>

## AuthResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `accessToken` | string | sí | JWT de sesión. Mandarlo como `Authorization: Bearer <accessToken>` |
| `user` | [AuthUserDto](esquemas.md#authuserdto) | sí |  |

<a id="authuserdto"></a>

## AuthUserDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `email` | string | sí |  |
| `displayName` | string | sí | Nombre visible (si no se indicó, derivado del correo) |
| `roles` | `ADMIN` \| `SUPPORT` \| `SELLER` \| `BUYER` \| `DELIVERY` \| `STORE_MANAGER`[] | sí |  |

<a id="bankdetailsmaskeddto"></a>

## BankDetailsMaskedDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `bankName` | string | sí | puede ser `null` |
| `bankAccount` | string | sí | puede ser `null` |
| `bankCode` | string | sí | puede ser `null` |
| `accountNumber` | string | sí | puede ser `null` |

<a id="bankdetailsupdateddto"></a>

## BankDetailsUpdatedDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `bankName` | string | sí |  |
| `bankAccount` | string | sí | Valor cifrado (no legible). Para mostrar, usar GET /stores/bank-details |

<a id="batchcountdto"></a>

## BatchCountDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `count` | integer | sí | Cantidad de filas afectadas |

<a id="buyeraddressentity"></a>

## BuyerAddressEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `buyerId` | string | sí |  |
| `label` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `address` | string | sí |  |
| `reference` | string | sí | puede ser `null` |
| `lat` | string | sí | puede ser `null` |
| `lng` | string | sí | puede ser `null` |
| `phone` | string | sí |  |
| `isDefault` | boolean | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="cancelplacementdto"></a>

## CancelPlacementDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `refund` | boolean | no | Reembolsar los días no usados (prorrateado) — por defecto `true` |

<a id="cartdetaildto"></a>

## CartDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `items` | [CartItemDetailDto](esquemas.md#cartitemdetaildto)[] | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="cartitemdetaildto"></a>

## CartItemDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `cartId` | string | sí |  |
| `productId` | string | sí |  |
| `quantity` | integer | sí |  |
| `size` | string | sí | Talla elegida; null si el producto no tiene tallas — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `product` | [CartProductDto](esquemas.md#cartproductdto) | sí |  |

<a id="cartitementity"></a>

## CartItemEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `cartId` | string | sí |  |
| `productId` | string | sí |  |
| `quantity` | integer | sí |  |
| `size` | string | sí | Talla elegida; null si el producto no tiene tallas — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="cartproductdto"></a>

## CartProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `seller` | [SellerWithPlanDto](esquemas.md#sellerwithplandto) | sí |  |

<a id="cataloggroupdto"></a>

## CatalogGroupDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `date` | string | sí | Día de publicación (hora de Bolivia) |
| `products` | [CatalogProductDto](esquemas.md#catalogproductdto)[] | sí |  |

<a id="catalogproductdto"></a>

## CatalogProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `subcategory` | [CatalogSubcategoryDto](esquemas.md#catalogsubcategorydto) | sí |  |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | sí | Oferta vigente (0 o 1) |

<a id="catalogsubcategorydto"></a>

## CatalogSubcategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `name` | string | sí |  |
| `categoryId` | string | sí |  |

<a id="categoryentity"></a>

## CategoryEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `requiresMeasurements` | boolean | sí | Si los productos de tiendas de esta categoría deben traer medidas |
| `name` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="categorywithsubcategoriesdto"></a>

## CategoryWithSubcategoriesDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `requiresMeasurements` | boolean | sí | Si los productos de tiendas de esta categoría deben traer medidas |
| `name` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `subcategories` | [SubcategoryEntity](esquemas.md#subcategoryentity)[] | sí | Solo subcategorías no eliminadas |

<a id="changepassworddto"></a>

## ChangePasswordDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `currentPassword` | string | sí | Contraseña actual |
| `newPassword` | string | sí | Mismas reglas que en el registro — largo mín. 8 |

<a id="chatbuyerdto"></a>

## ChatBuyerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `user` | [ProfilePictureDto](esquemas.md#profilepicturedto) | sí |  |

<a id="chatlastmessagedto"></a>

## ChatLastMessageDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `content` | string | sí |  |
| `kind` | `BUYER` \| `SELLER` \| `STAFF` \| `AUTO_REPLY` \| `SYSTEM` | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `senderId` | string | sí | User.id del remitente — puede ser `null` |

<a id="chatproductdto"></a>

## ChatProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `id` | string | sí |  |

<a id="chatreadresponsedto"></a>

## ChatReadResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `chatSessionId` | string | sí |  |
| `readAt` | string (fecha ISO) | sí |  |
| `unreadCount` | integer | sí |  |

<a id="chatsellerdto"></a>

## ChatSellerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |

<a id="chatsessioncountsdto"></a>

## ChatSessionCountsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `CONSULTA_NUEVA` | integer | sí |  |
| `POR_CONCRETAR` | integer | sí |  |
| `VENTA_CONCLUIDA` | integer | sí |  |
| `CERRADO_DISPUTA` | integer | sí |  |

<a id="chatsessionentity"></a>

## ChatSessionEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `stage` | `CONSULTA_NUEVA` \| `POR_CONCRETAR` \| `VENTA_CONCLUIDA` \| `CERRADO_DISPUTA` | sí |  |
| `messageCount` | integer | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `sellerId` | string | sí | SellerProfile.id |
| `productId` | string | sí |  |
| `orderId` | string | sí | Primera orden ligada a la conversación — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `assignedStaffId` | string | sí | Encargado que atiende la conversación (User.id) — puede ser `null` |
| `firstUnansweredAt` | string (fecha ISO) | sí | Primer mensaje del comprador aún sin responder — puede ser `null` |
| `lastBuyerMessageAt` | string (fecha ISO) | sí | puede ser `null` |
| `buyerLastReadAt` | string (fecha ISO) | sí | Última vez que el comprador abrió la conversación — puede ser `null` |
| `storeLastReadAt` | string (fecha ISO) | sí | Última vez que la tienda (dueño o encargado) abrió la conversación — puede ser `null` |

<a id="chatsessionlistitemdto"></a>

## ChatSessionListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `stage` | `CONSULTA_NUEVA` \| `POR_CONCRETAR` \| `VENTA_CONCLUIDA` \| `CERRADO_DISPUTA` | sí |  |
| `messageCount` | integer | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `sellerId` | string | sí | SellerProfile.id |
| `productId` | string | sí |  |
| `orderId` | string | sí | Primera orden ligada a la conversación — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `assignedStaffId` | string | sí | Encargado que atiende la conversación (User.id) — puede ser `null` |
| `firstUnansweredAt` | string (fecha ISO) | sí | Primer mensaje del comprador aún sin responder — puede ser `null` |
| `lastBuyerMessageAt` | string (fecha ISO) | sí | puede ser `null` |
| `buyerLastReadAt` | string (fecha ISO) | sí | Última vez que el comprador abrió la conversación — puede ser `null` |
| `storeLastReadAt` | string (fecha ISO) | sí | Última vez que la tienda (dueño o encargado) abrió la conversación — puede ser `null` |
| `product` | [ChatProductDto](esquemas.md#chatproductdto) | sí |  |
| `buyer` | [ChatBuyerDto](esquemas.md#chatbuyerdto) | sí | Comprador: nombre visible y foto |
| `seller` | [ChatSellerDto](esquemas.md#chatsellerdto) | sí |  |
| `assignedStaff` | [ChatStaffDto](esquemas.md#chatstaffdto) | sí | Encargado que atiende la conversación — puede ser `null` |
| `lastMessage` | [ChatLastMessageDto](esquemas.md#chatlastmessagedto) | sí | Último mensaje (null si no hay mensajes) — puede ser `null` |
| `unreadCount` | integer | sí | Mensajes no leídos por mí en esta conversación: como comprador cuenta los de la tienda (SELLER/STAFF/AUTO_REPLY/SYSTEM); como tienda cuenta los del comprador. Se pone en 0 con POST /chat/sessions/:id/read |
| `myRole` | `buyer` \| `seller` | sí | Cómo participo yo en esta conversación |

<a id="chatstaffdto"></a>

## ChatStaffDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `email` | string | sí |  |
| `displayName` | string | sí |  |

<a id="chatunreadsummarydto"></a>

## ChatUnreadSummaryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `conversations` | integer | sí | Conversaciones con al menos un mensaje no leído |
| `messages` | integer | sí | Total de mensajes no leídos |

<a id="checkoutcartdto"></a>

## CheckoutCartDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses). Todo el carrito se paga con un solo QR (productos + envío). |

<a id="checkoutquoteresponsedto"></a>

## CheckoutQuoteResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `currency` | string | sí |  |
| `itemsAmount` | string | sí | Suma de los productos cotizables |
| `deliveryAmount` | string | sí | Suma de los envíos |
| `totalAmount` | string | sí | Lo que costaría el QR si se paga ahora |
| `shipments` | [QuoteShipmentDto](esquemas.md#quoteshipmentdto)[] | sí | Un envío por zona de reparto de origen |
| `items` | [QuoteItemDto](esquemas.md#quoteitemdto)[] | sí | Productos que sí se pueden comprar |
| `errors` | [QuoteErrorDto](esquemas.md#quoteerrordto)[] | sí | Productos que hoy no se pueden comprar y por qué |
| `canCheckout` | boolean | sí | true si no hay errores y hay al menos un producto: el checkout debería pasar |

<a id="checkoutresponsedto"></a>

## CheckoutResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `paymentIntent` | [PaymentIntentEntity](esquemas.md#paymentintententity) | sí | Un solo QR para todo el checkout (productos + envíos) |
| `qrData` | [QrDataDto](esquemas.md#qrdatadto) | sí |  |
| `shipments` | [ShipmentEntity](esquemas.md#shipmententity)[] | sí | Un envío por zona de reparto de origen de las tiendas |
| `orders` | [OrderTicketEntity](esquemas.md#orderticketentity)[] | sí | Una orden por producto |
| `message` | string | sí |  |

<a id="contactwithphotodto"></a>

## ContactWithPhotoDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `displayName` | string | sí |  |
| `email` | string | sí |  |
| `phone` | string | sí |  |
| `profilePictureUrl` | string | sí | puede ser `null` |

<a id="createaddressdto"></a>

## CreateAddressDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `label` | string | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `address` | string | sí |  |
| `reference` | string | no |  |
| `lat` | number | no |  |
| `lng` | number | no |  |
| `phone` | string | sí | Teléfono de contacto para la entrega |
| `isDefault` | boolean | no | por defecto `false` |

<a id="createcategorydto"></a>

## CreateCategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | sí |  |
| `imageUrl` | string | no |  |
| `requiresMeasurements` | boolean | no | true para "Ropa": los productos de tiendas de esta categoría deben traer medidas por talla — por defecto `false` |

<a id="createchatsessiondto"></a>

## CreateChatSessionDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Producto sobre el que se consulta |

<a id="createofferdto"></a>

## CreateOfferDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | ID del producto (propio y ACTIVE) |
| `discountType` | `PERCENTAGE` \| `FIXED_AMOUNT` | sí | Tipo de descuento (porcentaje o monto fijo) |
| `discountValue` | integer | sí | PERCENTAGE: 1–90 (%) · FIXED_AMOUNT: Bs a descontar, menor al precio — mín. 0.01 |
| `endsAt` | string (fecha ISO) | no | Fecha de fin (ISO-8601). Se exige endsAt y/o salesLimit |
| `salesLimit` | integer | no | Límite de unidades vendidas con descuento. Al alcanzarlo la oferta pasa a SOLD_OUT — mín. 1 |

<a id="createorderdto"></a>

## CreateOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí |  |
| `quantity` | integer | sí |  |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses) donde se entrega el pedido |
| `size` | string | no | Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`) |

<a id="createplacementdto"></a>

## CreatePlacementDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `target` | `PRODUCT` \| `STORE` | sí | STORE = destacar la tienda; PRODUCT = destacar un producto |
| `productId` | string | no | Obligatorio si target=PRODUCT |
| `startsAt` | string (fecha ISO) | no | Inicio del destacado (por defecto: apenas se confirme el pago) |
| `days` | integer | sí |  |

<a id="createproductdto"></a>

## CreateProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | number | sí |  |
| `stockAvailable` | integer | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | no | Medidas de ropa por talla, en cm. OBLIGATORIO si la categoría de la tienda requiere medidas (p. ej. Ropa). Las medidas exigidas dependen de la subcategoría: `GET /categories/subcategories/:id/measurement-fields`. |

<a id="createreviewdto"></a>

## CreateReviewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `rating` | integer | sí | Calificación de 1 a 5 estrellas |
| `comment` | string | no | largo máx. 1000 |

<a id="createriderdto"></a>

## CreateRiderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |
| `phone` | string | sí |  |
| `password` | string | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `vehicleType` | string | no |  |
| `licensePlate` | string | no |  |
| `displayName` | string | no | Nombre visible (por defecto, derivado del correo) |

<a id="createstaffdto"></a>

## CreateStaffDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí | Si ya existe una cuenta con este correo, se vincula como encargado |
| `phone` | string | no | Obligatorio si la cuenta es nueva |
| `password` | string | no | Contraseña inicial (obligatoria si la cuenta es nueva). El encargado debería cambiarla |
| `displayName` | string | no | Nombre visible si la cuenta es nueva (por defecto, derivado del correo) |
| `canPrepareOrders` | boolean | no | Puede marcar pedidos como listos para el repartidor — por defecto `false` |

<a id="createsubcategorydto"></a>

## CreateSubcategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | sí |  |
| `imageUrl` | string | no |  |
| `measurementFields` | string[] | no | Medidas obligatorias de esta prenda (en snake_case). Solo aplica si la categoría requiere medidas |

<a id="createsubscriptionplandto"></a>

## CreateSubscriptionPlanDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí |  |
| `salesLimitPerPeriod` | integer | sí | Ventas pagadas permitidas por mes calendario |
| `activeProductsLimit` | integer | no | Productos ACTIVE simultáneos. Omitir = ilimitado |
| `commissionPercentage` | number | sí | Comisión de la plataforma sobre cada venta (0–100) |
| `monthlyCost` | number | sí | Bs/mes (lo que se cobra por QR al hacer upgrade) |
| `annualCost` | number | sí | Bs/año (informativo; el upgrade cobra monthlyCost) |

<a id="createticketdto"></a>

## CreateTicketDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `entityType` | `ORDER` \| `REVIEW` | sí | Solo ORDER (disputa de una orden) o REVIEW (reportar una reseña) están implementados |
| `relatedEntityId` | string | sí | Id de la orden o de la reseña |
| `reason` | string | sí | Se le quitan etiquetas HTML y se recorta a 1000 caracteres |
| `imageUrls` | string[] | no | URLs de evidencia subidas antes con /storage/upload |

<a id="delivershipmentdto"></a>

## DeliverShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `code` | string | sí | PIN de 6 dígitos que muestra la app del comprador |
| `proofPhotoUrl` | string | no | Foto de la entrega (URL de /storage) |

<a id="delivershipmentresponsedto"></a>

## DeliverShipmentResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `message` | string | sí |  |
| `shipment` | [RiderShipmentDto](esquemas.md#ridershipmentdto) | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Hasta cuándo el comprador puede reclamar; después se libera el pago |

<a id="deliverycodedto"></a>

## DeliveryCodeDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `shipmentId` | string | sí |  |
| `code` | string | sí | PIN de 6 dígitos para dictar al repartidor |
| `status` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |

<a id="deliveryprofileentity"></a>

## DeliveryProfileEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | DeliveryProfile.id (repartidor) |
| `userId` | string | sí |  |
| `isVerified` | boolean | sí |  |
| `isActive` | boolean | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `vehicleType` | string | sí | puede ser `null` |
| `licensePlate` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |

<a id="deliveryrateentity"></a>

## DeliveryRateEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | null = tarifa general — puede ser `null` |
| `city` | string | sí | null = todo el departamento — puede ser `null` |
| `fee` | string | sí | Costo fijo del delivery (Bs) |
| `isActive` | boolean | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="deliveryreportdto"></a>

## DeliveryReportDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `from` | string (fecha ISO) | sí |  |
| `to` | string (fecha ISO) | sí |  |
| `totalShipments` | integer | sí |  |
| `totalFees` | string | sí |  |
| `items` | [DeliveryReportItemDto](esquemas.md#deliveryreportitemdto)[] | sí | Un ítem por repartidor, más entregas primero |

<a id="deliveryreportitemdto"></a>

## DeliveryReportItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `deliveryProfileId` | string | sí |  |
| `rider` | [AdminRiderDto](esquemas.md#adminriderdto) | sí | puede ser `null` |
| `deliveries` | integer | sí | Envíos distintos en los que participó |
| `pickups` | integer | sí | Recojos en tienda |
| `dropoffs` | integer | sí | Entregas al comprador |
| `shipments` | string[] | sí |  |
| `collectedFees` | string | sí | Suma de delivery + interciudad de sus envíos (Decimal como string) |

<a id="dispatchshipmentdto"></a>

## DispatchShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `carrierName` | string | sí |  |
| `carrierTrackingCode` | string | no |  |
| `carrierReceiptUrl` | string | no | Foto del comprobante de la encomienda |

<a id="disputeorderdto"></a>

## DisputeOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí | Motivo de la disputa (se le quitan etiquetas HTML) — largo máx. 1000 |

<a id="disputeresponsedto"></a>

## DisputeResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `orderId` | string | sí |  |
| `status` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `ticketId` | string | sí | Id del SupportTicket creado |

<a id="expiredintentdto"></a>

## ExpiredIntentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `purpose` | `CHECKOUT` \| `FEATURED` | sí |  |
| `status` | `AWAITING_PAYMENT` \| `PAID` \| `EXPIRED` \| `CANCELLED` \| `PARTIALLY_REFUNDED` \| `REFUNDED` | sí |  |
| `totalAmount` | string | sí |  |
| `qrExpiresAt` | string (fecha ISO) | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `orders` | [ExpiredOrderDto](esquemas.md#expiredorderdto)[] | sí |  |

<a id="expiredorderdto"></a>

## ExpiredOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `quantity` | integer | sí |  |
| `product` | [IntentOrderProductDto](esquemas.md#intentorderproductdto) | sí |  |

<a id="exportbuyerprofiledto"></a>

## ExportBuyerProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | buyerId (≠ userId) |
| `userId` | string | sí |  |
| `tierLevel` | `FRECUENTE` \| `ACTIVO` \| `DESTACADO` \| `PREMIUM` | sí |  |
| `monthlySpentAmount` | string | sí | Decimal serializado como string |
| `preferredDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `preferredCity` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `orders` | [OrderTicketEntity](esquemas.md#orderticketentity)[] | sí |  |

<a id="exportsellerprofiledto"></a>

## ExportSellerProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId — es el id que usan /reviews/seller/:sellerId, /stores/pickup/seller/:sellerId, etc. |
| `userId` | string | sí | id del User dueño |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `description` | string | sí | «Sobre la tienda» — puede ser `null` |
| `storeCategoryId` | string | sí | puede ser `null` |
| `storeSubcategoryId` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycCiNumber` | string | sí | CI cifrado (no legible) — puede ser `null` |
| `kycPhotoUrl` | string | sí | puede ser `null` |
| `kycOcrFails` | integer | sí |  |
| `bankName` | string | sí | puede ser `null` |
| `bankAccount` | string | sí | Cifrado — puede ser `null` |
| `bankCode` | string | sí | Cifrado — puede ser `null` |
| `accountNumber` | string | sí | Cifrado — puede ser `null` |
| `pickupAddress` | string | sí | puede ser `null` |
| `pickupReference` | string | sí | puede ser `null` |
| `pickupLat` | string | sí | Decimal como string — puede ser `null` |
| `pickupLng` | string | sí | Decimal como string — puede ser `null` |
| `pickupPhone` | string | sí | puede ser `null` |
| `pickupHours` | string | sí | puede ser `null` |
| `autoReplyEnabled` | boolean | sí |  |
| `autoReplyTemplate` | string | sí | puede ser `null` |
| `viewCount` | integer | sí |  |
| `subscriptionId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `products` | [ProductEntity](esquemas.md#productentity)[] | sí |  |

<a id="failshipmentdto"></a>

## FailShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

<a id="favoritedto"></a>

## FavoriteDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `productId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `product` | [FavoriteProductDto](esquemas.md#favoriteproductdto) | sí |  |

<a id="favoriteidsdto"></a>

## FavoriteIdsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productIds` | string[] | sí |  |

<a id="favoriteproductdto"></a>

## FavoriteProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `price` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `stockAvailable` | integer | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `sellerId` | string | sí |  |
| `seller` | [StoreMiniDto](esquemas.md#storeminidto) | sí |  |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | sí | Oferta vigente (0 o 1) |

<a id="featuredavailabilitydto"></a>

## FeaturedAvailabilityDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `rateId` | string | sí |  |
| `pricePerDay` | string | sí |  |
| `amount` | string | sí | pricePerDay × days |
| `minDays` | integer | sí |  |
| `maxDays` | integer | sí |  |
| `maxSlots` | integer | sí | puede ser `null` |
| `slotsLeft` | integer | sí | null = sin límite — puede ser `null` |
| `available` | boolean | sí |  |
| `startsAt` | string (fecha ISO) | sí |  |
| `endsAt` | string (fecha ISO) | sí |  |

<a id="featuredcancelresponsedto"></a>

## FeaturedCancelResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `sellerId` | string | sí |  |
| `target` | `PRODUCT` \| `STORE` | sí |  |
| `productId` | string | sí | puede ser `null` |
| `rateId` | string | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | Departamento de la tarifa (null = nacional) — puede ser `null` |
| `paymentIntentId` | string | sí |  |
| `pricePerDay` | string | sí |  |
| `days` | integer | sí |  |
| `amount` | string | sí |  |
| `refundedAmount` | string | sí | Monto devuelto (cancelación con reembolso prorrateado) |
| `startsAt` | string (fecha ISO) | sí |  |
| `endsAt` | string (fecha ISO) | sí |  |
| `status` | `AWAITING_PAYMENT` \| `SCHEDULED` \| `ACTIVE` \| `EXPIRED` \| `CANCELLED` | sí |  |
| `expiryNotifiedAt` | string (fecha ISO) | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `product` | [PlacementProductDto](esquemas.md#placementproductdto) | sí | puede ser `null` |
| `seller` | [StoreMiniDto](esquemas.md#storeminidto) | sí |  |
| `paymentIntent` | [PlacementPaymentDto](esquemas.md#placementpaymentdto) | sí |  |
| `message` | string | sí |  |
| `refunded` | string | sí | Monto devuelto ahora |

<a id="featuredplacemententity"></a>

## FeaturedPlacementEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `sellerId` | string | sí |  |
| `target` | `PRODUCT` \| `STORE` | sí |  |
| `productId` | string | sí | puede ser `null` |
| `rateId` | string | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | Departamento de la tarifa (null = nacional) — puede ser `null` |
| `paymentIntentId` | string | sí |  |
| `pricePerDay` | string | sí |  |
| `days` | integer | sí |  |
| `amount` | string | sí |  |
| `refundedAmount` | string | sí | Monto devuelto (cancelación con reembolso prorrateado) |
| `startsAt` | string (fecha ISO) | sí |  |
| `endsAt` | string (fecha ISO) | sí |  |
| `status` | `AWAITING_PAYMENT` \| `SCHEDULED` \| `ACTIVE` \| `EXPIRED` \| `CANCELLED` | sí |  |
| `expiryNotifiedAt` | string (fecha ISO) | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `product` | [PlacementProductDto](esquemas.md#placementproductdto) | sí | puede ser `null` |
| `seller` | [StoreMiniDto](esquemas.md#storeminidto) | sí |  |
| `paymentIntent` | [PlacementPaymentDto](esquemas.md#placementpaymentdto) | sí |  |

<a id="featuredpurchaseresponsedto"></a>

## FeaturedPurchaseResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `placement` | [FeaturedPlacementEntity](esquemas.md#featuredplacemententity) | sí |  |
| `paymentIntent` | [PaymentIntentEntity](esquemas.md#paymentintententity) | sí | QR del destacado (purpose=FEATURED) |
| `qrData` | [QrDataDto](esquemas.md#qrdatadto) | sí |  |
| `paymentIntentId` | string | sí | Igual a paymentIntent.id |
| `qrExpiresAt` | string (fecha ISO) | sí |  |

<a id="featuredrateentity"></a>

## FeaturedRateEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `target` | `PRODUCT` \| `STORE` | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | null = todo el país — puede ser `null` |
| `pricePerDay` | string | sí | Precio por día (Bs) |
| `maxSlots` | integer | sí | Cupos simultáneos; null = sin límite — puede ser `null` |
| `minDays` | integer | sí |  |
| `maxDays` | integer | sí |  |
| `isActive` | boolean | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="featuredrevenuedaydto"></a>

## FeaturedRevenueDayDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `date` | string | sí | Día (hora de Bolivia) |
| `amount` | string | sí |  |
| `count` | integer | sí |  |

<a id="featuredrevenuedto"></a>

## FeaturedRevenueDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `from` | string (fecha ISO) | sí |  |
| `to` | string (fecha ISO) | sí |  |
| `total` | string | sí |  |
| `count` | integer | sí |  |
| `days` | [FeaturedRevenueDayDto](esquemas.md#featuredrevenuedaydto)[] | sí |  |

<a id="forgotpassworddto"></a>

## ForgotPasswordDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |

<a id="homecategorydto"></a>

## HomeCategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `name` | string | sí |  |

<a id="homefeatureditemdto"></a>

## HomeFeaturedItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | Product.id (type=products) o SellerProfile.id (type=stores) |
| `sponsored` | boolean | sí | true = destacado pagado vigente |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `viewCount` | integer | sí |  |
| `title` | string | no | Solo productos |
| `price` | string | no | Solo productos |
| `imageUrls` | string[] | no | Solo productos |
| `stockAvailable` | integer | no | Solo productos |
| `publishedAt` | string (fecha ISO) | no | Solo productos — puede ser `null` |
| `sellerId` | string | no | Solo productos |
| `seller` | [HomeSellerDto](esquemas.md#homesellerdto) | no | Solo productos |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | no | Solo productos: oferta vigente (0 o 1) |
| `storeName` | string | no | Solo tiendas |
| `logoUrl` | string | no | Solo tiendas — puede ser `null` |
| `bannerUrl` | string | no | Solo tiendas — puede ser `null` |
| `isVerified` | boolean | no | Solo tiendas: KYC aprobado |
| `storeCategory` | [HomeCategoryDto](esquemas.md#homecategorydto) | no | Solo tiendas — puede ser `null` |

<a id="homefeaturedresponsedto"></a>

## HomeFeaturedResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `type` | `products` \| `stores` | sí |  |
| `items` | [HomeFeaturedItemDto](esquemas.md#homefeatureditemdto)[] | sí | Primero los destacados pagados, luego los más vistos de 7 días |

<a id="homesellerdto"></a>

## HomeSellerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |

<a id="idnamedto"></a>

## IdNameDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `name` | string | sí |  |

<a id="intentfeatureddto"></a>

## IntentFeaturedDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `target` | `PRODUCT` \| `STORE` | sí |  |
| `status` | `AWAITING_PAYMENT` \| `SCHEDULED` \| `ACTIVE` \| `EXPIRED` \| `CANCELLED` | sí |  |
| `days` | integer | sí |  |
| `startsAt` | string (fecha ISO) | sí |  |
| `endsAt` | string (fecha ISO) | sí |  |

<a id="intentorderdto"></a>

## IntentOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí | Solo el producto: precio efectivo × cantidad. El envío está en shipment |
| `quantity` | integer | sí |  |
| `size` | string | sí | Talla elegida (clave de product.measurements.sizes); null si el producto no tiene tallas — puede ser `null` |
| `commissionPercentage` | string | sí | % de comisión del plan de la tienda al comprar (Decimal como string). null en órdenes antiguas: se usa el plan vigente — puede ser `null` |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `readyById` | string | sí | User.id de quien marcó la orden lista (dueño o encargado) — puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [IntentOrderProductDto](esquemas.md#intentorderproductdto) | sí |  |

<a id="intentorderproductdto"></a>

## IntentOrderProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `price` | string | sí |  |
| `seller` | [StoreMiniDto](esquemas.md#storeminidto) | sí |  |

<a id="intentsummarydto"></a>

## IntentSummaryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `status` | `AWAITING_PAYMENT` \| `PAID` \| `EXPIRED` \| `CANCELLED` \| `PARTIALLY_REFUNDED` \| `REFUNDED` | sí |  |
| `itemsAmount` | string | sí |  |
| `deliveryAmount` | string | sí |  |
| `totalAmount` | string | sí |  |
| `qrExpiresAt` | string (fecha ISO) | sí |  |
| `paidAt` | string (fecha ISO) | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |

<a id="intercityrateentity"></a>

## IntercityRateEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `shippingFee` | string | sí | Transporte entre ciudades (Bs) |
| `extraDeliveryFee` | string | sí | Delivery extra en destino (Bs) |
| `estimatedDays` | integer | sí |  |
| `isActive` | boolean | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="kycuploadbody"></a>

## KycUploadBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `file` | archivo | sí | Foto del carnet (máx. 5 MB) |
| `ci` | string | sí | Número de CI que debe leerse en la foto |

<a id="kycuploadresponsedto"></a>

## KycUploadResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `message` | string | sí |  |
| `url` | string | sí |  |
| `userId` | string | sí |  |

<a id="lastexpiredintentdto"></a>

## LastExpiredIntentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `intent` | [ExpiredIntentDto](esquemas.md#expiredintentdto) | sí | puede ser `null` |
| `canReport` | boolean | sí |  |
| `reason` | string | sí | Por qué no se puede reportar (null si se puede) — puede ser `null` |

<a id="logindto"></a>

## LoginDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `phone` | string | sí | El login es por celular, no por email |
| `password` | string | sí |  |

<a id="markreadyresponsedto"></a>

## MarkReadyResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `message` | string | sí |  |
| `order` | [OrderTicketEntity](esquemas.md#orderticketentity) | sí | La orden actualizada (READY_FOR_PICKUP, readyAt, readyById) |
| `shipmentReadyForPickup` | boolean | sí | true si con esta orden el envío completo quedó listo y entró al pool de repartidores |

<a id="mebuyerprofiledto"></a>

## MeBuyerProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | buyerId |
| `tierLevel` | `FRECUENTE` \| `ACTIVO` \| `DESTACADO` \| `PREMIUM` | sí |  |
| `monthlySpentAmount` | string | sí |  |
| `preferredDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `preferredCity` | string | sí | puede ser `null` |

<a id="meresponsedto"></a>

## MeResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `email` | string | sí |  |
| `displayName` | string | sí | Nombre visible; editable con PATCH /users/me |
| `phone` | string | sí |  |
| `roles` | `ADMIN` \| `SUPPORT` \| `SELLER` \| `BUYER` \| `DELIVERY` \| `STORE_MANAGER`[] | sí |  |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |
| `profilePictureUrl` | string | sí | puede ser `null` |
| `strikes` | integer | sí | Infracciones del chat (3 = baneo) |
| `isTwoFactorEnabled` | boolean | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `buyerProfile` | [MeBuyerProfileDto](esquemas.md#mebuyerprofiledto) | sí | puede ser `null` |
| `sellerProfile` | [MeSellerProfileDto](esquemas.md#mesellerprofiledto) | sí | puede ser `null` |
| `deliveryProfile` | [DeliveryProfileEntity](esquemas.md#deliveryprofileentity) | sí | Solo repartidores — puede ser `null` |
| `staffMembership` | [MeStaffMembershipDto](esquemas.md#mestaffmembershipdto) | sí | Solo encargados de tienda — puede ser `null` |

<a id="mesellerprofiledto"></a>

## MeSellerProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `pickupAddress` | string | sí | Obligatoria para vender: sin ella el checkout falla — puede ser `null` |
| `pickupReference` | string | sí | puede ser `null` |
| `pickupPhone` | string | sí | puede ser `null` |
| `pickupHours` | string | sí | puede ser `null` |
| `pickupLat` | string | sí | Decimal como string — puede ser `null` |
| `pickupLng` | string | sí | Decimal como string — puede ser `null` |
| `autoReplyEnabled` | boolean | sí |  |
| `autoReplyTemplate` | string | sí | puede ser `null` |
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `description` | string | sí | «Sobre la tienda» — puede ser `null` |
| `hasPickupAddress` | boolean | sí | Tiene dirección, departamento y ciudad de recojo (checklist de onboarding) |
| `viewCount` | integer | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycOcrFails` | integer | sí |  |
| `bankName` | string | sí | puede ser `null` |
| `hasBankAccount` | boolean | sí | Si ya configuró la cuenta destino de los payouts (requisito para publicar) |
| `storeCategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `storeSubcategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `subscription` | [PublicSubscriptionPlanDto](esquemas.md#publicsubscriptionplandto) | sí |  |

<a id="mestaffmembershipdto"></a>

## MeStaffMembershipDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `sellerId` | string | sí | Tienda que atiende (sellerId) |
| `isActive` | boolean | sí |  |
| `canPrepareOrders` | boolean | sí |  |

<a id="measurementfieldsdto"></a>

## MeasurementFieldsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `subcategoryId` | string | sí |  |
| `categoryId` | string | sí |  |
| `requiresMeasurements` | boolean | sí |  |
| `unit` | string | sí |  |
| `required` | string[] | sí | Obligatorias por talla |
| `allowed` | string[] | sí | Todas las aceptadas |

<a id="messageentity"></a>

## MessageEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `content` | string | sí | Si flaggedByFilter=true el contenido real se reemplaza por "[MENSAJE OCULTO: Infracción de políticas de seguridad detectada]" |
| `flaggedByFilter` | boolean | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `chatSessionId` | string | sí |  |
| `senderId` | string | sí | User.id del remitente (null en AUTO_REPLY) — puede ser `null` |
| `kind` | `BUYER` \| `SELLER` \| `STAFF` \| `AUTO_REPLY` \| `SYSTEM` | sí | AUTO_REPLY = respuesta automática (senderId null) |
| `responseTimeSec` | integer | sí | Segundos que tardó la tienda en responder (solo respuestas que atendieron una cola del comprador) — puede ser `null` |

<a id="messageresponsedto"></a>

## MessageResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `message` | string | sí |  |

<a id="myproductsresponsedto"></a>

## MyProductsResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [OwnProductDto](esquemas.md#ownproductdto)[] | sí |  |
| `total` | integer | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí |  |

<a id="myreviewdto"></a>

## MyReviewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `rating` | integer | sí | mín. 1, máx. 5 |
| `comment` | string | sí | puede ser `null` |
| `sellerReply` | string | sí | puede ser `null` |
| `sellerRepliedAt` | string (fecha ISO) | sí | puede ser `null` |
| `orderId` | string | sí |  |
| `buyerId` | string | sí |  |
| `sellerId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | No null = reseña eliminada/oculta — puede ser `null` |
| `product` | [ReviewProductDto](esquemas.md#reviewproductdto) | sí | Producto reseñado |
| `size` | string | sí | Talla comprada — puede ser `null` |
| `seller` | [StoreMiniDto](esquemas.md#storeminidto) | sí |  |

<a id="notificationentity"></a>

## NotificationEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `userId` | string | sí |  |
| `title` | string | sí |  |
| `message` | string | sí |  |
| `isRead` | boolean | sí |  |
| `type` | `SYSTEM` \| `ORDER` \| `PAYMENT` \| `CHAT` | sí |  |
| `link` | string | sí | Ruta sugerida del front a la que navegar — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="notificationpagedto"></a>

## NotificationPageDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `items` | [NotificationEntity](esquemas.md#notificationentity)[] | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí |  |
| `total` | integer | sí |  |

<a id="offerentity"></a>

## OfferEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `productId` | string | sí |  |
| `sellerId` | string | sí |  |
| `discountType` | `PERCENTAGE` \| `FIXED_AMOUNT` | sí |  |
| `discountValue` | string | sí | Porcentaje (1–90) o monto fijo en Bs, según discountType |
| `startsAt` | string (fecha ISO) | sí |  |
| `endsAt` | string (fecha ISO) | sí | puede ser `null` |
| `salesLimit` | integer | sí | puede ser `null` |
| `unitsSold` | integer | sí |  |
| `status` | `ACTIVE` \| `EXPIRED` \| `SOLD_OUT` \| `CANCELLED` | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="orderamountdto"></a>

## OrderAmountDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí |  |

<a id="orderbuyerdto"></a>

## OrderBuyerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | buyerId |
| `userId` | string | sí |  |
| `user` | [ContactWithPhotoDto](esquemas.md#contactwithphotodto) | sí | Contacto para coordinar la entrega |

<a id="orderdetaildto"></a>

## OrderDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí | Solo el producto: precio efectivo × cantidad. El envío está en shipment |
| `quantity` | integer | sí |  |
| `size` | string | sí | Talla elegida (clave de product.measurements.sizes); null si el producto no tiene tallas — puede ser `null` |
| `commissionPercentage` | string | sí | % de comisión del plan de la tienda al comprar (Decimal como string). null en órdenes antiguas: se usa el plan vigente — puede ser `null` |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `readyById` | string | sí | User.id de quien marcó la orden lista (dueño o encargado) — puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [OrderProductDto](esquemas.md#orderproductdto) | sí |  |
| `buyer` | [OrderBuyerDto](esquemas.md#orderbuyerdto) | sí |  |
| `shipment` | [ShipmentEntity](esquemas.md#shipmententity) | sí | Con pickupRider / dropoffRider ({ id, displayName, phone, vehicleType, licensePlate }) |
| `paymentIntent` | [PaymentIntentEntity](esquemas.md#paymentintententity) | sí | qrCodeUrl solo para el comprador |
| `readyBy` | [UserNameDto](esquemas.md#usernamedto) | sí | Quién marcó la orden lista — puede ser `null` |

<a id="orderproductdto"></a>

## OrderProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `seller` | [PublicSellerDto](esquemas.md#publicsellerdto) | sí |  |

<a id="orderticketentity"></a>

## OrderTicketEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí | Solo el producto: precio efectivo × cantidad. El envío está en shipment |
| `quantity` | integer | sí |  |
| `size` | string | sí | Talla elegida (clave de product.measurements.sizes); null si el producto no tiene tallas — puede ser `null` |
| `commissionPercentage` | string | sí | % de comisión del plan de la tienda al comprar (Decimal como string). null en órdenes antiguas: se usa el plan vigente — puede ser `null` |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `readyById` | string | sí | User.id de quien marcó la orden lista (dueño o encargado) — puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="orderwithqrdto"></a>

## OrderWithQrDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `paymentIntent` | [PaymentIntentEntity](esquemas.md#paymentintententity) | sí | Un solo QR para todo el checkout (productos + envíos) |
| `qrData` | [QrDataDto](esquemas.md#qrdatadto) | sí |  |
| `shipments` | [ShipmentEntity](esquemas.md#shipmententity)[] | sí | Un envío por zona de reparto de origen de las tiendas |
| `orders` | [OrderTicketEntity](esquemas.md#orderticketentity)[] | sí | Una orden por producto |

<a id="ownproductdto"></a>

## OwnProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `subcategory` | [SubcategoryWithCategoryDto](esquemas.md#subcategorywithcategorydto) | sí |  |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | sí | Oferta ACTIVE (0 o 1) |

<a id="paymentintentdetaildto"></a>

## PaymentIntentDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `paymentIntent` | [PaymentIntentEntity](esquemas.md#paymentintententity) | sí | qrCodeUrl solo mientras se puede pagar |
| `qrData` | [QrDataDto](esquemas.md#qrdatadto) | sí | Mismo formato que en el checkout; null si el QR ya no se puede pagar — puede ser `null` |
| `shipments` | [ShipmentEntity](esquemas.md#shipmententity)[] | sí | Envíos del checkout con sus repartidores |
| `orders` | [IntentOrderDto](esquemas.md#intentorderdto)[] | sí | Órdenes del checkout (una por producto y talla) con su tienda |
| `featuredPlacement` | [IntentFeaturedDto](esquemas.md#intentfeatureddto) | sí | Solo en pagos de destacados — puede ser `null` |

<a id="paymentintententity"></a>

## PaymentIntentEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | transactionId del QR (un QR por checkout o por compra de destacado) |
| `purpose` | `CHECKOUT` \| `FEATURED` | sí |  |
| `buyerId` | string | sí | BuyerProfile.id (CHECKOUT); null en destacados — puede ser `null` |
| `sellerId` | string | sí | SellerProfile.id (FEATURED); null en checkouts — puede ser `null` |
| `itemsAmount` | string | sí | Suma de productos |
| `deliveryAmount` | string | sí | Suma de envíos |
| `totalAmount` | string | sí | Total del QR |
| `refundedAmount` | string | sí | Monto ya devuelto al pagador (reembolsos totales o parciales) |
| `status` | `AWAITING_PAYMENT` \| `PAID` \| `EXPIRED` \| `CANCELLED` \| `PARTIALLY_REFUNDED` \| `REFUNDED` | sí |  |
| `qrCodeUrl` | string | no | Solo lo ve el dueño del QR mientras se puede pagar |
| `qrExpiresAt` | string (fecha ISO) | sí | Vence a los 15 min: el checkout queda EXPIRED y el stock se libera. Un pago que llegue después puede recuperar la compra (ver /payment-intents) |
| `paidAt` | string (fecha ISO) | sí | Cuándo se confirmó el pago — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="payoutlogdto"></a>

## PayoutLogDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `orderId` | string | sí | puede ser `null` |
| `sellerId` | string | sí | puede ser `null` |
| `subscriptionPlanId` | string | sí | puede ser `null` |
| `eventType` | string | sí | PAYMENT_RECEIVED \| PAYOUT_INITIATED \| PAYOUT_COMPLETED \| PAYOUT_FAILED \| REFUND_COMPLETED \| PARTIAL_REFUND_COMPLETED \| SUBSCRIPTION_PENDING \| SUBSCRIPTION_COMPLETED \| SUBSCRIPTION_EXPIRED |
| `amount` | string | sí | Decimal serializado como string |
| `providerRef` | string | sí | puede ser `null` |
| `idempotencyKey` | string | sí | puede ser `null` |
| `rawPayload` | object | sí | Payload crudo de la pasarela — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `order` | [OrderAmountDto](esquemas.md#orderamountdto) | sí |  |

<a id="pendingkycitemdto"></a>

## PendingKycItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId — es el id que usan /reviews/seller/:sellerId, /stores/pickup/seller/:sellerId, etc. |
| `userId` | string | sí | id del User dueño |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `description` | string | sí | «Sobre la tienda» — puede ser `null` |
| `storeCategoryId` | string | sí | puede ser `null` |
| `storeSubcategoryId` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycCiNumber` | string | sí | CI cifrado (no legible) — puede ser `null` |
| `kycPhotoUrl` | string | sí | puede ser `null` |
| `kycOcrFails` | integer | sí |  |
| `bankName` | string | sí | puede ser `null` |
| `bankAccount` | string | sí | Cifrado — puede ser `null` |
| `bankCode` | string | sí | Cifrado — puede ser `null` |
| `accountNumber` | string | sí | Cifrado — puede ser `null` |
| `pickupAddress` | string | sí | puede ser `null` |
| `pickupReference` | string | sí | puede ser `null` |
| `pickupLat` | string | sí | Decimal como string — puede ser `null` |
| `pickupLng` | string | sí | Decimal como string — puede ser `null` |
| `pickupPhone` | string | sí | puede ser `null` |
| `pickupHours` | string | sí | puede ser `null` |
| `autoReplyEnabled` | boolean | sí |  |
| `autoReplyTemplate` | string | sí | puede ser `null` |
| `viewCount` | integer | sí |  |
| `subscriptionId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `user` | [UserEmailDto](esquemas.md#useremaildto) | sí |  |

<a id="placementpaymentdto"></a>

## PlacementPaymentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `status` | `AWAITING_PAYMENT` \| `PAID` \| `EXPIRED` \| `CANCELLED` \| `PARTIALLY_REFUNDED` \| `REFUNDED` | sí |  |
| `qrCodeUrl` | string | no | Solo en «Mis destacados» mientras está AWAITING_PAYMENT |
| `qrExpiresAt` | string (fecha ISO) | sí |  |
| `refundedAmount` | string | sí |  |
| `paidAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="placementproductdto"></a>

## PlacementProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |

<a id="productdetaildto"></a>

## ProductDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `seller` | [SellerLocationDto](esquemas.md#sellerlocationdto) | sí |  |
| `subcategory` | [SubcategoryWithCategoryDto](esquemas.md#subcategorywithcategorydto) | sí |  |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | sí | Oferta activa vigente: array de 0 o 1 elemento |

<a id="productentity"></a>

## ProductEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="productlistitemdto"></a>

## ProductListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `seller` | [SellerNameDto](esquemas.md#sellernamedto) | sí |  |
| `subcategory` | [SubcategoryWithCategoryDto](esquemas.md#subcategorywithcategorydto) | sí |  |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | sí | Oferta activa vigente: array de 0 o 1 elemento |

<a id="productsearchresponsedto"></a>

## ProductSearchResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [ProductListItemDto](esquemas.md#productlistitemdto)[] | sí |  |
| `total` | integer | sí | Total de resultados que cumplen los filtros (estimado si responde MeiliSearch) |
| `page` | integer | sí | Eco del page pedido (1 por defecto; no tiene significado cuando se usa cursor) |
| `limit` | integer | sí |  |

<a id="productwithsubcategorydto"></a>

## ProductWithSubcategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | integer | sí |  |
| `stockReserved` | integer | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | integer | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `subcategory` | [SubcategoryEntity](esquemas.md#subcategoryentity) | sí |  |

<a id="profilepicturedto"></a>

## ProfilePictureDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `displayName` | string | sí | Nombre visible |
| `profilePictureUrl` | string | sí | puede ser `null` |

<a id="publicreviewdto"></a>

## PublicReviewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `rating` | integer | sí |  |
| `comment` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `sellerReply` | string | sí | puede ser `null` |
| `sellerRepliedAt` | string (fecha ISO) | sí | puede ser `null` |
| `buyer` | [ChatBuyerDto](esquemas.md#chatbuyerdto) | sí | Datos públicos del autor (nombre visible y foto) |

<a id="publicsellerdto"></a>

## PublicSellerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `userId` | string | sí |  |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |

<a id="publicstoredto"></a>

## PublicStoreDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `description` | string | sí | «Sobre la tienda» (null = ocultar la sección) — puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `storeCategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `storeSubcategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `isVerified` | boolean | sí | KYC aprobado (identidad verificada) |
| `averageRating` | number | sí |  |
| `totalReviews` | integer | sí |  |
| `activeProducts` | integer | sí |  |
| `viewCount` | integer | sí | Vistas acumuladas de la tienda |

<a id="publicsubscriptionplandto"></a>

## PublicSubscriptionPlanDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí |  |
| `salesLimitPerPeriod` | integer | sí |  |
| `activeProductsLimit` | number | sí | null = ilimitado — puede ser `null` |
| `commissionPercentage` | string | sí | Porcentaje (Decimal como string) |
| `monthlyCost` | string | sí |  |
| `annualCost` | string | sí |  |

<a id="purchaselistitemdto"></a>

## PurchaseListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí | Solo el producto: precio efectivo × cantidad. El envío está en shipment |
| `quantity` | integer | sí |  |
| `size` | string | sí | Talla elegida (clave de product.measurements.sizes); null si el producto no tiene tallas — puede ser `null` |
| `commissionPercentage` | string | sí | % de comisión del plan de la tienda al comprar (Decimal como string). null en órdenes antiguas: se usa el plan vigente — puede ser `null` |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `readyById` | string | sí | User.id de quien marcó la orden lista (dueño o encargado) — puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [PurchaseProductDto](esquemas.md#purchaseproductdto) | sí |  |
| `shipment` | [ShipmentEntity](esquemas.md#shipmententity) | sí | Con pickupRider / dropoffRider |
| `paymentIntent` | [IntentSummaryDto](esquemas.md#intentsummarydto) | sí | Resumen del QR del checkout (para agrupar por compra) |
| `review` | [ReviewMiniDto](esquemas.md#reviewminidto) | sí | Mi reseña de esta orden, si ya la dejé — puede ser `null` |

<a id="purchaselistresponsedto"></a>

## PurchaseListResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [PurchaseListItemDto](esquemas.md#purchaselistitemdto)[] | sí |  |
| `total` | integer | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí |  |

<a id="purchaseproductdto"></a>

## PurchaseProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `price` | string | sí |  |
| `id` | string | sí |  |
| `seller` | [StoreMiniDto](esquemas.md#storeminidto) | sí | Tienda que vende el producto |

<a id="qrdatadto"></a>

## QrDataDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `qrImageBase64` | string | sí | Imagen PNG del QR en base64 (puede venir sin prefijo data:) |
| `expirationDate` | string (fecha ISO) | sí | Vencimiento del QR (15 min) |

<a id="quoteerrordto"></a>

## QuoteErrorDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí |  |
| `size` | string | sí | puede ser `null` |
| `message` | string | sí |  |

<a id="quoteitemdto"></a>

## QuoteItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí |  |
| `sellerId` | string | sí |  |
| `storeName` | string | sí |  |
| `title` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `size` | string | sí | puede ser `null` |
| `quantity` | integer | sí |  |
| `unitPrice` | string | sí | Precio unitario con la oferta vigente |
| `lineTotal` | string | sí |  |
| `offerId` | string | sí | puede ser `null` |

<a id="quoteorderdto"></a>

## QuoteOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí |  |
| `quantity` | integer | sí |  |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses) donde se entrega el pedido |
| `size` | string | no | Talla elegida. Obligatoria si el producto tiene tallas (claves de `measurements.sizes`) |

<a id="quoteshipmentdto"></a>

## QuoteShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `originCity` | string | sí |  |
| `originZone` | string | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destCity` | string | sí |  |
| `isIntercity` | boolean | sí |  |
| `deliveryFee` | string | sí | Delivery fijo (recojo + entrega local) |
| `intercityFee` | string | sí | Interciudad: envío + delivery extra en destino (0 si es local) |
| `totalFee` | string | sí | deliveryFee + intercityFee |
| `estimatedDays` | integer | sí | Días estimados del transporte interciudad (0 = local) |
| `sellerIds` | string[] | sí | Tiendas (sellerId) que salen en este envío |
| `productIds` | string[] | sí |  |

<a id="recordviewdto"></a>

## RecordViewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `type` | `PRODUCT` \| `STORE` | sí |  |
| `id` | string | sí | Product.id o SellerProfile.id |

<a id="recordviewresponsedto"></a>

## RecordViewResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `counted` | boolean | sí | false si ya se contó en los últimos 30 min o es el dueño/encargado |

<a id="registerdevicedto"></a>

## RegisterDeviceDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Token de Firebase Cloud Messaging del dispositivo |
| `platform` | `ANDROID` \| `IOS` \| `WEB` | sí |  |

<a id="registerdto"></a>

## RegisterDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |
| `displayName` | string | no | Nombre visible (chat, reseñas, órdenes). Opcional: si no se envía se deriva del correo y se puede editar con PATCH /users/me — largo mín. 2, largo máx. 60 |
| `phone` | string | sí | Celular en formato internacional (+591...). Es el usuario para el login |
| `password` | string | sí | Mínimo 8 caracteres, con mayúscula, minúscula y al menos un número o símbolo — largo mín. 8 |
| `ci` | string | no | Carnet de identidad. Si se envía, la cuenta se crea con roles BUYER + SELLER y una tienda con nombre provisional |

<a id="rejectpaymentreportdto"></a>

## RejectPaymentReportDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

<a id="rejectreportresponsedto"></a>

## RejectReportResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `message` | string | sí |  |
| `paymentIntentId` | string | sí |  |
| `closedTickets` | integer | sí |  |

<a id="reportpaymentdto"></a>

## ReportPaymentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reference` | string | no | Número de operación / referencia del comprobante del banco |
| `receiptUrl` | string | no | Foto del comprobante (subir antes con POST /storage/upload) |
| `note` | string | no |  |

<a id="reportpaymentresponsedto"></a>

## ReportPaymentResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `ticketId` | string | sí |  |
| `paymentIntentId` | string | sí |  |
| `status` | `OPEN` \| `IN_PROGRESS` \| `RESOLVED` \| `CLOSED` | sí |  |

<a id="resetpassworddto"></a>

## ResetPasswordDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Token recibido en el link del email (?token=...). Vence en 15 min |
| `password` | string | sí | Mismas reglas que en el registro — largo mín. 8 |

<a id="resolveticketdto"></a>

## ResolveTicketDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `resolutionAction` | `REFUND_BUYER` \| `PARTIAL_REFUND` \| `RELEASE_TO_SELLER` \| `REMOVE_REVIEW` \| `DISMISS` | no | ORDER: REFUND_BUYER (reembolso total, orden→REFUNDED) · PARTIAL_REFUND (requiere amountToRefund; el resto se libera al vendedor) · RELEASE_TO_SELLER. REVIEW: REMOVE_REVIEW (oculta la reseña). DISMISS u omitido: solo cierra el ticket como RESOLVED |
| `amountToRefund` | number | no | Monto en Bs a devolver (solo PARTIAL_REFUND). Debe ser > 0 y < totalAmount de la orden |
| `refundDeliveryFee` | boolean | no | Solo REFUND_BUYER: devolver también el costo de envío (delivery + recargo interciudad) del envío de la orden. Se devuelve una sola vez por envío y nunca si el envío fue entregado (p. ej. entrega fallida o devuelto a la tienda). — por defecto `false` |
| `resolutionNote` | string | no | Nota de resolución visible para el usuario en «Mis tickets» — largo máx. 1000 |

<a id="reviewentity"></a>

## ReviewEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `rating` | integer | sí | mín. 1, máx. 5 |
| `comment` | string | sí | puede ser `null` |
| `sellerReply` | string | sí | puede ser `null` |
| `sellerRepliedAt` | string (fecha ISO) | sí | puede ser `null` |
| `orderId` | string | sí |  |
| `buyerId` | string | sí |  |
| `sellerId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | No null = reseña eliminada/oculta — puede ser `null` |

<a id="reviewlistresponsedto"></a>

## ReviewListResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `items` | [PublicReviewDto](esquemas.md#publicreviewdto)[] | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí | Límite efectivo aplicado (1–50) |
| `averageRating` | number | sí | Promedio (number); 0 si no hay reseñas |
| `totalReviews` | integer | sí |  |

<a id="reviewminidto"></a>

## ReviewMiniDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `rating` | integer | sí |  |

<a id="reviewproductdto"></a>

## ReviewProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |

<a id="ridercontactdto"></a>

## RiderContactDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | DeliveryProfile.id |
| `displayName` | string | sí |  |
| `phone` | string | sí |  |
| `vehicleType` | string | sí | puede ser `null` |
| `licensePlate` | string | sí | puede ser `null` |

<a id="riderorderdto"></a>

## RiderOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `quantity` | integer | sí |  |
| `size` | string | sí | puede ser `null` |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [RiderOrderProductDto](esquemas.md#riderorderproductdto) | sí |  |

<a id="riderorderproductdto"></a>

## RiderOrderProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `seller` | [RiderPickupStoreDto](esquemas.md#riderpickupstoredto) | sí | Tienda y dirección de recojo |

<a id="riderpickupstoredto"></a>

## RiderPickupStoreDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `storeName` | string | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `pickupAddress` | string | sí | puede ser `null` |
| `pickupReference` | string | sí | puede ser `null` |
| `pickupLat` | string | sí | puede ser `null` |
| `pickupLng` | string | sí | puede ser `null` |
| `pickupPhone` | string | sí | puede ser `null` |
| `pickupHours` | string | sí | puede ser `null` |

<a id="ridershipmentactiondto"></a>

## RiderShipmentActionDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `paymentIntentId` | string | sí |  |
| `status` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `isIntercity` | boolean | sí | true si la tienda está en otra zona de reparto (se suma envío + delivery extra) |
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `originCity` | string | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destCity` | string | sí |  |
| `originZone` | string | sí | Zona de reparto de origen (define qué repartidores ven el envío). La Paz y El Alto comparten zona |
| `destZone` | string | sí | Zona de reparto de destino |
| `buyerId` | string | sí | BuyerProfile.id |
| `dropoffAddress` | string | sí |  |
| `dropoffReference` | string | sí | puede ser `null` |
| `dropoffLat` | string | sí | Decimal como string — puede ser `null` |
| `dropoffLng` | string | sí | Decimal como string — puede ser `null` |
| `dropoffPhone` | string | sí |  |
| `pickupDeliveryId` | string | sí | puede ser `null` |
| `dropoffDeliveryId` | string | sí | puede ser `null` |
| `pickupRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que recoge en la(s) tienda(s) — puede ser `null` |
| `dropoffRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que entrega al comprador (en un envío local es el mismo que recoge) — puede ser `null` |
| `carrierName` | string | sí | puede ser `null` |
| `carrierTrackingCode` | string | sí | puede ser `null` |
| `carrierReceiptUrl` | string | sí | Foto del comprobante de la encomienda (interciudad) — puede ser `null` |
| `deliveryFee` | string | sí | Costo fijo de delivery |
| `intercityFee` | string | sí | Interciudad: envío + delivery extra |
| `estimatedDays` | integer | sí | Días estimados del transporte interciudad (0 = local) |
| `codeAttempts` | integer | sí | Intentos de PIN usados (máx. 5) |
| `assignedAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `dispatchedAt` | string (fecha ISO) | sí | puede ser `null` |
| `arrivedAt` | string (fecha ISO) | sí | puede ser `null` |
| `deliveredAt` | string (fecha ISO) | sí | puede ser `null` |
| `failedReason` | string | sí | puede ser `null` |
| `proofPhotoUrl` | string | sí | Foto de la entrega que subió el repartidor — puede ser `null` |
| `deliveryFeeRefunded` | boolean | sí | true si en una disputa se le devolvió al comprador el costo del envío |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `leg` | `PICKUP` \| `DROPOFF` | sí | Solo en el pool: PICKUP = recoger en tiendas; DROPOFF = entregar un interciudad que llegó. null fuera del pool — puede ser `null` |
| `buyerName` | string | sí | Nombre del comprador (null en el pool) — puede ser `null` |
| `orders` | [RiderOrderDto](esquemas.md#riderorderdto)[] | sí | Órdenes pagadas del envío, con la tienda y su dirección de recojo |
| `message` | string | sí |  |
| `shipmentPickedUp` | boolean | no | Solo en pickup: todas las órdenes del envío ya fueron recogidas |

<a id="ridershipmentdto"></a>

## RiderShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `paymentIntentId` | string | sí |  |
| `status` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `isIntercity` | boolean | sí | true si la tienda está en otra zona de reparto (se suma envío + delivery extra) |
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `originCity` | string | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destCity` | string | sí |  |
| `originZone` | string | sí | Zona de reparto de origen (define qué repartidores ven el envío). La Paz y El Alto comparten zona |
| `destZone` | string | sí | Zona de reparto de destino |
| `buyerId` | string | sí | BuyerProfile.id |
| `dropoffAddress` | string | sí |  |
| `dropoffReference` | string | sí | puede ser `null` |
| `dropoffLat` | string | sí | Decimal como string — puede ser `null` |
| `dropoffLng` | string | sí | Decimal como string — puede ser `null` |
| `dropoffPhone` | string | sí |  |
| `pickupDeliveryId` | string | sí | puede ser `null` |
| `dropoffDeliveryId` | string | sí | puede ser `null` |
| `pickupRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que recoge en la(s) tienda(s) — puede ser `null` |
| `dropoffRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que entrega al comprador (en un envío local es el mismo que recoge) — puede ser `null` |
| `carrierName` | string | sí | puede ser `null` |
| `carrierTrackingCode` | string | sí | puede ser `null` |
| `carrierReceiptUrl` | string | sí | Foto del comprobante de la encomienda (interciudad) — puede ser `null` |
| `deliveryFee` | string | sí | Costo fijo de delivery |
| `intercityFee` | string | sí | Interciudad: envío + delivery extra |
| `estimatedDays` | integer | sí | Días estimados del transporte interciudad (0 = local) |
| `codeAttempts` | integer | sí | Intentos de PIN usados (máx. 5) |
| `assignedAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `dispatchedAt` | string (fecha ISO) | sí | puede ser `null` |
| `arrivedAt` | string (fecha ISO) | sí | puede ser `null` |
| `deliveredAt` | string (fecha ISO) | sí | puede ser `null` |
| `failedReason` | string | sí | puede ser `null` |
| `proofPhotoUrl` | string | sí | Foto de la entrega que subió el repartidor — puede ser `null` |
| `deliveryFeeRefunded` | boolean | sí | true si en una disputa se le devolvió al comprador el costo del envío |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `leg` | `PICKUP` \| `DROPOFF` | sí | Solo en el pool: PICKUP = recoger en tiendas; DROPOFF = entregar un interciudad que llegó. null fuera del pool — puede ser `null` |
| `buyerName` | string | sí | Nombre del comprador (null en el pool) — puede ser `null` |
| `orders` | [RiderOrderDto](esquemas.md#riderorderdto)[] | sí | Órdenes pagadas del envío, con la tienda y su dirección de recojo |

<a id="salebuyerdto"></a>

## SaleBuyerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | buyerId |
| `displayName` | string | sí |  |
| `profilePictureUrl` | string | sí | puede ser `null` |

<a id="salelistitemdto"></a>

## SaleListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí | Solo el producto: precio efectivo × cantidad. El envío está en shipment |
| `quantity` | integer | sí |  |
| `size` | string | sí | Talla elegida (clave de product.measurements.sizes); null si el producto no tiene tallas — puede ser `null` |
| `commissionPercentage` | string | sí | % de comisión del plan de la tienda al comprar (Decimal como string). null en órdenes antiguas: se usa el plan vigente — puede ser `null` |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `readyById` | string | sí | User.id de quien marcó la orden lista (dueño o encargado) — puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [SaleProductDto](esquemas.md#saleproductdto) | sí |  |
| `buyer` | [SaleBuyerDto](esquemas.md#salebuyerdto) | sí | A quién se le vendió (nombre visible, sin datos de contacto) |
| `readyBy` | [UserNameDto](esquemas.md#usernamedto) | sí | Quién marcó la orden lista (dueño o encargado) — puede ser `null` |
| `netAmount` | string | sí | Lo que recibe la tienda: totalAmount − comisión (Decimal como string) |
| `shipment` | [SaleShipmentDto](esquemas.md#saleshipmentdto) | sí |  |

<a id="saleproductdto"></a>

## SaleProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `id` | string | sí |  |

<a id="saleshipmentdto"></a>

## SaleShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `status` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `isIntercity` | boolean | sí |  |
| `destCity` | string | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `pickupDeliveryId` | string | sí | puede ser `null` |
| `pickupRider` | [RiderContactDto](esquemas.md#ridercontactdto) | sí | Repartidor que recoge en la tienda — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |

<a id="saleslistresponsedto"></a>

## SalesListResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [SaleListItemDto](esquemas.md#salelistitemdto)[] | sí |  |
| `total` | integer | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí |  |

<a id="sellerlocationdto"></a>

## SellerLocationDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |

<a id="sellernamedto"></a>

## SellerNameDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `storeName` | string | sí |  |

<a id="sellerplanlimitdto"></a>

## SellerPlanLimitDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí |  |
| `salesLimitPerPeriod` | integer | sí |  |

<a id="sellerprofileentity"></a>

## SellerProfileEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId — es el id que usan /reviews/seller/:sellerId, /stores/pickup/seller/:sellerId, etc. |
| `userId` | string | sí | id del User dueño |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `description` | string | sí | «Sobre la tienda» — puede ser `null` |
| `storeCategoryId` | string | sí | puede ser `null` |
| `storeSubcategoryId` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycCiNumber` | string | sí | CI cifrado (no legible) — puede ser `null` |
| `kycPhotoUrl` | string | sí | puede ser `null` |
| `kycOcrFails` | integer | sí |  |
| `bankName` | string | sí | puede ser `null` |
| `bankAccount` | string | sí | Cifrado — puede ser `null` |
| `bankCode` | string | sí | Cifrado — puede ser `null` |
| `accountNumber` | string | sí | Cifrado — puede ser `null` |
| `pickupAddress` | string | sí | puede ser `null` |
| `pickupReference` | string | sí | puede ser `null` |
| `pickupLat` | string | sí | Decimal como string — puede ser `null` |
| `pickupLng` | string | sí | Decimal como string — puede ser `null` |
| `pickupPhone` | string | sí | puede ser `null` |
| `pickupHours` | string | sí | puede ser `null` |
| `autoReplyEnabled` | boolean | sí |  |
| `autoReplyTemplate` | string | sí | puede ser `null` |
| `viewCount` | integer | sí |  |
| `subscriptionId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="sellerreplydto"></a>

## SellerReplyDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reply` | string | sí | largo máx. 1000 |

<a id="sellerwithplandto"></a>

## SellerWithPlanDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `userId` | string | sí |  |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `subscription` | [SellerPlanLimitDto](esquemas.md#sellerplanlimitdto) | sí |  |

<a id="sendmessagebodydto"></a>

## SendMessageBodyDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `content` | string | sí | largo máx. 2000 |

<a id="shipmententity"></a>

## ShipmentEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `paymentIntentId` | string | sí |  |
| `status` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `isIntercity` | boolean | sí | true si la tienda está en otra zona de reparto (se suma envío + delivery extra) |
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `originCity` | string | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destCity` | string | sí |  |
| `originZone` | string | sí | Zona de reparto de origen (define qué repartidores ven el envío). La Paz y El Alto comparten zona |
| `destZone` | string | sí | Zona de reparto de destino |
| `buyerId` | string | sí | BuyerProfile.id |
| `dropoffAddress` | string | sí |  |
| `dropoffReference` | string | sí | puede ser `null` |
| `dropoffLat` | string | sí | Decimal como string — puede ser `null` |
| `dropoffLng` | string | sí | Decimal como string — puede ser `null` |
| `dropoffPhone` | string | sí |  |
| `pickupDeliveryId` | string | sí | puede ser `null` |
| `dropoffDeliveryId` | string | sí | puede ser `null` |
| `pickupRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que recoge en la(s) tienda(s) — puede ser `null` |
| `dropoffRider` | [RiderContactDto](esquemas.md#ridercontactdto) | no | Repartidor que entrega al comprador (en un envío local es el mismo que recoge) — puede ser `null` |
| `carrierName` | string | sí | puede ser `null` |
| `carrierTrackingCode` | string | sí | puede ser `null` |
| `carrierReceiptUrl` | string | sí | Foto del comprobante de la encomienda (interciudad) — puede ser `null` |
| `deliveryFee` | string | sí | Costo fijo de delivery |
| `intercityFee` | string | sí | Interciudad: envío + delivery extra |
| `estimatedDays` | integer | sí | Días estimados del transporte interciudad (0 = local) |
| `codeAttempts` | integer | sí | Intentos de PIN usados (máx. 5) |
| `assignedAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `dispatchedAt` | string (fecha ISO) | sí | puede ser `null` |
| `arrivedAt` | string (fecha ISO) | sí | puede ser `null` |
| `deliveredAt` | string (fecha ISO) | sí | puede ser `null` |
| `failedReason` | string | sí | puede ser `null` |
| `proofPhotoUrl` | string | sí | Foto de la entrega que subió el repartidor — puede ser `null` |
| `deliveryFeeRefunded` | boolean | sí | true si en una disputa se le devolvió al comprador el costo del envío |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |

<a id="staffmetricsbucketdto"></a>

## StaffMetricsBucketDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `bucket` | string | sí | Inicio de la hora (UTC) o día YYYY-MM-DD (hora de Bolivia) |
| `replies` | integer | sí |  |
| `answeredChats` | integer | sí |  |
| `avgResponseSec` | integer | sí | puede ser `null` |

<a id="staffmetricsitemdto"></a>

## StaffMetricsItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `staffUserId` | string | sí | User.id |
| `email` | string | sí |  |
| `displayName` | string | sí |  |
| `role` | `OWNER` \| `STAFF` | sí |  |
| `totals` | [StaffMetricsTotalsDto](esquemas.md#staffmetricstotalsdto) | sí |  |
| `series` | [StaffMetricsBucketDto](esquemas.md#staffmetricsbucketdto)[] | sí |  |

<a id="staffmetricsresponsedto"></a>

## StaffMetricsResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `from` | string (fecha ISO) | sí |  |
| `to` | string (fecha ISO) | sí |  |
| `granularity` | `hour` \| `day` | sí |  |
| `timezone` | `UTC` \| `America/La_Paz` | sí |  |
| `items` | [StaffMetricsItemDto](esquemas.md#staffmetricsitemdto)[] | sí | Un ítem por encargado (y el dueño), más mensajes primero |

<a id="staffmetricstotalsdto"></a>

## StaffMetricsTotalsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `replies` | integer | sí | Mensajes enviados |
| `answeredChats` | integer | sí | Conversaciones atendidas (colas del comprador respondidas) |
| `avgResponseSec` | integer | sí | Tiempo medio de respuesta (s) — puede ser `null` |
| `activeHours` | integer | sí | Horas con actividad |
| `repliesPerActiveHour` | number | sí |  |
| `maxRepliesInAnHour` | integer | sí |  |

<a id="storecatalogresponsedto"></a>

## StoreCatalogResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [CatalogProductDto](esquemas.md#catalogproductdto)[] | no | Sin groupBy |
| `groups` | [CatalogGroupDto](esquemas.md#cataloggroupdto)[] | no | Con groupBy=day |
| `nextCursor` | string | sí | Cursor de la página siguiente (null = no hay más) — puede ser `null` |

<a id="storeminidto"></a>

## StoreMiniDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |

<a id="storeprofiledto"></a>

## StoreProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `description` | string | sí | «Sobre la tienda» (null = ocultar la sección) — puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `storeCategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `storeSubcategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `viewCount` | integer | sí |  |
| `pickupAddress` | string | sí | puede ser `null` |
| `pickupReference` | string | sí | puede ser `null` |
| `pickupPhone` | string | sí | puede ser `null` |
| `pickupHours` | string | sí | puede ser `null` |
| `pickupLat` | string | sí | Decimal como string — puede ser `null` |
| `pickupLng` | string | sí | Decimal como string — puede ser `null` |
| `autoReplyEnabled` | boolean | sí |  |
| `autoReplyTemplate` | string | sí | puede ser `null` |

<a id="storestaffentity"></a>

## StoreStaffEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `sellerId` | string | sí | SellerProfile.id |
| `userId` | string | sí |  |
| `isActive` | boolean | sí |  |
| `canPrepareOrders` | boolean | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `user` | [StoreStaffUserDto](esquemas.md#storestaffuserdto) | sí |  |

<a id="storestaffuserdto"></a>

## StoreStaffUserDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | User.id del encargado |
| `email` | string | sí |  |
| `displayName` | string | sí |  |
| `phone` | string | sí |  |
| `profilePictureUrl` | string | sí | puede ser `null` |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |

<a id="subcategoryentity"></a>

## SubcategoryEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `measurementFields` | string[] | sí | Medidas de ropa obligatorias |
| `name` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `categoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="subcategorywithcategorydto"></a>

## SubcategoryWithCategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `measurementFields` | string[] | sí | Medidas de ropa obligatorias |
| `name` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `categoryId` | string | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `category` | [CategoryEntity](esquemas.md#categoryentity) | sí |  |

<a id="subscriptionplanentity"></a>

## SubscriptionPlanEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí |  |
| `salesLimitPerPeriod` | integer | sí | Ventas (órdenes pagadas) permitidas por mes calendario |
| `activeProductsLimit` | number | sí | null = ilimitado — puede ser `null` |
| `commissionPercentage` | string | sí | Porcentaje de comisión (Decimal como string) |
| `monthlyCost` | string | sí | Decimal serializado como string |
| `annualCost` | string | sí | Decimal serializado como string |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="subscriptionupgraderesponsedto"></a>

## SubscriptionUpgradeResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `message` | string | sí |  |
| `qrData` | [QrDataDto](esquemas.md#qrdatadto) | sí | Objeto `datos` devuelto por la pasarela, reenviado tal cual |
| `transactionId` | string | sí | Id de la transacción; el plan cambia cuando llega el webhook de pago con este id |

<a id="supportticketentity"></a>

## SupportTicketEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `creatorId` | string | sí | User.id que creó el ticket |
| `supportAgentId` | string | sí | User.id del ADMIN que lo tomó — puede ser `null` |
| `entityType` | `ORDER` \| `PAYMENT` \| `REVIEW` \| `KYC_APPEAL` \| `USER` \| `PRODUCT` | sí |  |
| `relatedEntityId` | string | sí | id de la orden o reseña |
| `reason` | string | sí |  |
| `status` | `OPEN` \| `IN_PROGRESS` \| `RESOLVED` \| `CLOSED` | sí |  |
| `imageUrls` | string[] | sí |  |
| `resolutionAction` | string | sí | Cómo se resolvió: REFUND_BUYER \| PARTIAL_REFUND \| RELEASE_TO_SELLER \| REMOVE_REVIEW \| DISMISS \| DELIVERY_RETRY \| PAYMENT_CONFIRMED \| PAYMENT_RECOVERED \| PAYMENT_REFUNDED \| PAYMENT_REFUND_FAILED \| PAYMENT_REJECTED — puede ser `null` |
| `resolutionNote` | string | sí | puede ser `null` |
| `refundedAmount` | string | sí | Monto devuelto al comprador (Decimal como string) — puede ser `null` |
| `resolvedAt` | string (fecha ISO) | sí | puede ser `null` |
| `reference` | string | sí | Solo PAYMENT: referencia del comprobante — puede ser `null` |
| `receiptUrl` | string | sí | Solo PAYMENT: foto del comprobante — puede ser `null` |
| `note` | string | sí | Solo PAYMENT: nota del usuario — puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="supportticketpagedto"></a>

## SupportTicketPageDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [SupportTicketEntity](esquemas.md#supportticketentity)[] | sí |  |
| `total` | integer | sí |  |
| `page` | integer | sí |  |
| `limit` | integer | sí |  |

<a id="syncfavoritesdto"></a>

## SyncFavoritesDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productIds` | string[] | sí | Favoritos guardados en el teléfono para subir al servidor (se suman, no reemplazan) |

<a id="ticketrelateddto"></a>

## TicketRelatedDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `sellerId` | string | sí | puede ser `null` |
| `storeName` | string | sí | puede ser `null` |
| `amount` | string | sí | Orden: total de la orden; pago: total del QR; reseña: total de la orden reseñada — puede ser `null` |
| `buyerEmail` | string | sí | puede ser `null` |
| `title` | string | sí | Producto (orden y reseña) — puede ser `null` |

<a id="topratedstoredto"></a>

## TopRatedStoreDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `sellerId` | string | sí |  |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `averageRating` | number | sí | Promedio de rating (number) |
| `totalReviews` | integer | sí | Solo aparecen tiendas con ≥ 3 reseñas |

<a id="twofactorrequireddto"></a>

## TwoFactorRequiredDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `message` | string | sí |  |
| `tempToken` | string | sí | Token temporal (5 min). Solo sirve para POST /auth/2fa/verify |

<a id="twofactorsecretdto"></a>

## TwoFactorSecretDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `secret` | string | sí | Secreto base32 (para ingreso manual en la app autenticadora) |
| `qrCode` | string | sí | QR como data URL, se puede poner directo en el src de una imagen |

<a id="twofactortokendto"></a>

## TwoFactorTokenDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `token` | string | sí | Código de 6 dígitos de la app autenticadora (Google Authenticator, Authy…) |

<a id="updateaddressdto"></a>

## UpdateAddressDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `label` | string | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `address` | string | no |  |
| `reference` | string | no |  |
| `lat` | number | no |  |
| `lng` | number | no |  |
| `phone` | string | no | Teléfono de contacto para la entrega |
| `isDefault` | boolean | no | por defecto `false` |

<a id="updatebankdetailsdto"></a>

## UpdateBankDetailsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `bankName` | string | sí |  |
| `bankAccount` | string | sí | Se guarda cifrado |
| `bankCode` | string | sí | Código del banco para la transferencia. Se guarda cifrado |
| `accountNumber` | string | sí | Cuenta destino de los payouts. Obligatoria antes de publicar productos. Se guarda cifrada |

<a id="updatecartitemdto"></a>

## UpdateCartItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `quantity` | integer | sí | Nueva cantidad del ítem (reemplaza la anterior) — mín. 1, máx. 1000 |

<a id="updatecategorydto"></a>

## UpdateCategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | no |  |
| `imageUrl` | string | no |  |
| `requiresMeasurements` | boolean | no | true para "Ropa": los productos de tiendas de esta categoría deben traer medidas por talla — por defecto `false` |

<a id="updatemedto"></a>

## UpdateMeDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `displayName` | string | no | Nombre visible (chat, reseñas, órdenes) — largo mín. 2, largo máx. 60 |
| `profilePictureUrl` | string | no | Subir antes con POST /storage/upload (context=profiles) |
| `preferredDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Departamento preferido del comprador |
| `preferredCity` | string | no |  |

<a id="updateproductdto"></a>

## UpdateProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | no |  |
| `description` | string | no |  |
| `price` | number | no |  |
| `stockAvailable` | integer | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `subcategoryId` | string | no |  |
| `imageUrls` | string[] | no |  |
| `measurements` | object | no | Medidas de ropa por talla, en cm. OBLIGATORIO si la categoría de la tienda requiere medidas (p. ej. Ropa). Las medidas exigidas dependen de la subcategoría: `GET /categories/subcategories/:id/measurement-fields`. |

<a id="updateproductstatusdto"></a>

## UpdateProductStatusDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `ACTIVE` \| `PAUSED` | sí | ACTIVE = publicar/reactivar · PAUSED = ocultar temporalmente |

<a id="updatereviewdto"></a>

## UpdateReviewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `rating` | integer | no | Calificación de 1 a 5 estrellas |
| `comment` | string | no | largo máx. 1000 |

<a id="updateriderdto"></a>

## UpdateRiderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `isVerified` | boolean | no |  |
| `isActive` | boolean | no |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no |  |
| `vehicleType` | string | no |  |
| `licensePlate` | string | no |  |
| `displayName` | string | no |  |

<a id="updatestaffdto"></a>

## UpdateStaffDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `isActive` | boolean | no |  |
| `canPrepareOrders` | boolean | no |  |

<a id="updatestoreprofiledto"></a>

## UpdateStoreProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `storeName` | string | no | Nombre público de la tienda (único) — largo mín. 3, largo máx. 60 |
| `logoUrl` | string | no | Subir antes con POST /storage/upload (context=profiles) |
| `bannerUrl` | string | no |  |
| `description` | string | no | «Sobre la tienda» (perfil público). Cadena vacía = quitarla — largo máx. 1000 |
| `storeCategoryId` | string | no | Categoría principal de la tienda |
| `storeSubcategoryId` | string | no | Subcategoría principal; debe pertenecer a storeCategoryId |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no |  |
| `city` | string | no | Ciudad de la tienda (la usa el ranking de tiendas por ciudad) |
| `pickupAddress` | string | no | Dirección donde el repartidor recoge los pedidos |
| `pickupReference` | string | no |  |
| `pickupLat` | number | no |  |
| `pickupLng` | number | no |  |
| `pickupPhone` | string | no |  |
| `pickupHours` | string | no |  |
| `autoReplyEnabled` | boolean | no | Enviar un mensaje automático con los detalles del producto al iniciar una conversación — por defecto `true` |
| `autoReplyTemplate` | string | no | Texto extra del mensaje automático. Variables: {tienda}, {producto}, {precio} |

<a id="updatesubcategorydto"></a>

## UpdateSubcategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `name` | string | no |  |
| `imageUrl` | string | no |  |
| `measurementFields` | string[] | no | Medidas obligatorias de esta prenda (en snake_case). Solo aplica si la categoría requiere medidas |

<a id="updatesubscriptionplandto"></a>

## UpdateSubscriptionPlanDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | no |  |
| `salesLimitPerPeriod` | integer | no |  |
| `activeProductsLimit` | integer | no |  |
| `commissionPercentage` | number | no |  |
| `monthlyCost` | number | no |  |
| `annualCost` | number | no |  |

<a id="upgradesubscriptiondto"></a>

## UpgradeSubscriptionDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí | El nuevo plan al que se desea cambiar |

<a id="uploadmultiplebody"></a>

## UploadMultipleBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `files` | archivo[] | sí | Hasta 5 archivos, máx. 5 MB cada uno. Campo repetido "files" |
| `context` | `products` \| `profiles` \| `chat` \| `documents` \| `categories` | sí |  |

<a id="uploadmultipleresponsedto"></a>

## UploadMultipleResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `urls` | string[] | sí |  |

<a id="uploadresponsedto"></a>

## UploadResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `url` | string | sí |  |

<a id="uploadsinglebody"></a>

## UploadSingleBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `file` | archivo | sí | Archivo (máx. 5 MB) |
| `context` | `products` \| `profiles` \| `chat` \| `documents` \| `categories` | sí |  |

<a id="upsertdeliveryratedto"></a>

## UpsertDeliveryRateDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Vacío = tarifa general |
| `city` | string | no | Vacío = todo el departamento |
| `fee` | number | sí | Costo fijo del delivery en Bs |
| `isActive` | boolean | no | por defecto `true` |

<a id="upsertfeaturedratedto"></a>

## UpsertFeaturedRateDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `target` | `PRODUCT` \| `STORE` | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | no | Vacío = tarifa para todo el país |
| `pricePerDay` | number | sí | Precio por día en Bs |
| `maxSlots` | integer | no | Cupos simultáneos (null u omitido = sin límite) — puede ser `null` |
| `minDays` | integer | no | por defecto `1` |
| `maxDays` | integer | no | por defecto `30` |
| `isActive` | boolean | no | por defecto `true` |

<a id="upsertintercityratedto"></a>

## UpsertIntercityRateDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `shippingFee` | number | sí | Transporte entre ciudades (Bs) |
| `extraDeliveryFee` | number | sí | Delivery extra en la ciudad destino (Bs) |
| `estimatedDays` | integer | no | por defecto `2` |
| `isActive` | boolean | no | por defecto `true` |

<a id="userdeviceentity"></a>

## UserDeviceEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `token` | string | sí |  |
| `platform` | `ANDROID` \| `IOS` \| `WEB` | sí |  |
| `lastSeenAt` | string (fecha ISO) | sí |  |
| `createdAt` | string (fecha ISO) | sí |  |

<a id="useremaildto"></a>

## UserEmailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |

<a id="userexportdto"></a>

## UserExportDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `email` | string | sí |  |
| `displayName` | string | sí | Nombre visible. Las cuentas antiguas se completan con el derivado del correo — puede ser `null` |
| `phone` | string | sí |  |
| `roles` | `ADMIN` \| `SUPPORT` \| `SELLER` \| `BUYER` \| `DELIVERY` \| `STORE_MANAGER`[] | sí |  |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |
| `profilePictureUrl` | string | sí | puede ser `null` |
| `strikes` | integer | sí | Infracciones del filtro de chat. 3 = baneo automático |
| `isTwoFactorEnabled` | boolean | sí |  |
| `failedLoginAttempts` | integer | sí |  |
| `lockedUntil` | string (fecha ISO) | sí | puede ser `null` |
| `createdAt` | string (fecha ISO) | sí |  |
| `updatedAt` | string (fecha ISO) | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `buyerProfile` | [ExportBuyerProfileDto](esquemas.md#exportbuyerprofiledto) | sí | puede ser `null` |
| `sellerProfile` | [ExportSellerProfileDto](esquemas.md#exportsellerprofiledto) | sí | puede ser `null` |
| `notifications` | [NotificationEntity](esquemas.md#notificationentity)[] | sí |  |

<a id="usernamedto"></a>

## UserNameDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | User.id |
| `displayName` | string | sí |  |

<a id="verifypaymentdto"></a>

## VerifyPaymentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reference` | string | sí | Referencia del pago tal como figura en la pasarela |
| `amount` | number | sí | Monto que muestra la pasarela (Bs) |
| `note` | string | no |  |
| `refundOnly` | boolean | no | true = no recuperar la compra: devolver el dinero directamente — por defecto `false` |

<a id="verifypaymentresponsedto"></a>

## VerifyPaymentResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `paymentIntentId` | string | sí |  |
| `result` | `CONFIRMED` \| `RECOVERED` \| `REFUNDED` \| `REFUND_FAILED` \| `ALREADY_PROCESSED` | sí |  |
| `message` | string | sí |  |
| `intent` | [PaymentIntentEntity](esquemas.md#paymentintententity) | sí | Estado del QR después de verificar |

<a id="webhookackdto"></a>

## WebhookAckDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `received` | boolean | sí |  |

<a id="webhookpaymentdto"></a>

## WebhookPaymentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `eventType` | string | sí | QR_PAYMENT_COMPLETED \| PAYOUT_ACCEPTED \| PAYOUT_REJECTED (otros se ignoran) |
| `transactionId` | string | sí | Pago QR: id del PaymentIntent (checkout o destacado) o transactionId de la suscripción. Payout: `payout-{orderId}` |
| `bankReference` | string | sí |  |
| `status` | string | sí | Para QR_PAYMENT_COMPLETED solo se procesa si es "EXITO" |
| `details` | object | no |  |
| `amount` | number | sí | Debe coincidir EXACTAMENTE con totalAmount del PaymentIntent / costo del plan; si no, se ignora |
