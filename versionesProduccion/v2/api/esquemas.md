# Esquemas (modelos de request y response)

Todos los objetos que aparecen en la referencia. Los montos llegan como **string** decimal (`"120.5"`) y se envían como **number**.

<a id="addcartitemdto"></a>

## AddCartItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí | Id del producto (debe estar ACTIVE) |
| `quantity` | number | sí | Unidades a sumar. Si el producto ya está en el carrito, se SUMA a la cantidad existente — mín. 1 |

<a id="adminfailshipmentdto"></a>

## AdminFailShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

<a id="adminkycstatusbody"></a>

## AdminKycStatusBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |

<a id="adminresolvedisputebody"></a>

## AdminResolveDisputeBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `action` | `REFUND_BUYER` \| `RELEASE_TO_SELLER` | sí |  |

<a id="adminstatsdto"></a>

## AdminStatsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `totalUsers` | number | sí |  |
| `totalOrders` | number | sí |  |
| `fundsInEscrow` | string \| number | sí | Suma de órdenes HELD_IN_ESCROW. String (Decimal) o el número 0 si no hay ninguna |

<a id="adminuserlistitemdto"></a>

## AdminUserListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `email` | string | sí |  |
| `phone` | string | sí |  |
| `roles` | `ADMIN` \| `SUPPORT` \| `SELLER` \| `BUYER` \| `DELIVERY` \| `STORE_MANAGER`[] | sí |  |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |
| `strikes` | number | sí |  |
| `createdAt` | string | sí |  |

<a id="adminuserstatusbody"></a>

## AdminUserStatusBody

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí | Cualquier valor distinto de ACTIVE bloquea el acceso (401) en ≤ 60 s |

<a id="apierrorresponsedto"></a>

## ApiErrorResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `statusCode` | number | sí | Código HTTP (igual al status de la respuesta) |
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
| `createdAt` | string | sí |  |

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
| `count` | number | sí | Cantidad de filas afectadas |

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
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |

<a id="cartitemdetaildto"></a>

## CartItemDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `cartId` | string | sí |  |
| `productId` | string | sí |  |
| `quantity` | number | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `product` | [CartProductDto](esquemas.md#cartproductdto) | sí |  |

<a id="cartitementity"></a>

## CartItemEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `cartId` | string | sí |  |
| `productId` | string | sí |  |
| `quantity` | number | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |

<a id="cartproductdto"></a>

## CartProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | number | sí |  |
| `stockReserved` | number | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | number | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `seller` | [SellerWithPlanDto](esquemas.md#sellerwithplandto) | sí |  |

<a id="categoryentity"></a>

## CategoryEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `requiresMeasurements` | boolean | sí | Si los productos de tiendas de esta categoría deben traer medidas |
| `name` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="categorywithsubcategoriesdto"></a>

## CategoryWithSubcategoriesDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `requiresMeasurements` | boolean | sí | Si los productos de tiendas de esta categoría deben traer medidas |
| `name` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `subcategories` | [SubcategoryEntity](esquemas.md#subcategoryentity)[] | sí | Solo subcategorías no eliminadas |

<a id="chatbuyerdto"></a>

## ChatBuyerDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `user` | [ProfilePictureDto](esquemas.md#profilepicturedto) | sí |  |

<a id="chatsessioncountsdto"></a>

## ChatSessionCountsDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `CONSULTA_NUEVA` | number | sí |  |
| `POR_CONCRETAR` | number | sí |  |
| `VENTA_CONCLUIDA` | number | sí |  |
| `CERRADO_DISPUTA` | number | sí |  |

<a id="chatsessionentity"></a>

## ChatSessionEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `stage` | `CONSULTA_NUEVA` \| `POR_CONCRETAR` \| `VENTA_CONCLUIDA` \| `CERRADO_DISPUTA` | sí |  |
| `messageCount` | number | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `sellerId` | string | sí | SellerProfile.id |
| `productId` | string | sí |  |
| `orderId` | string | sí | Primera orden ligada a la conversación — puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `assignedStaffId` | string | sí | Encargado que atiende la conversación (User.id) — puede ser `null` |
| `firstUnansweredAt` | string (fecha ISO) | sí | Primer mensaje del comprador aún sin responder — puede ser `null` |

<a id="chatsessionlistitemdto"></a>

## ChatSessionListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `stage` | `CONSULTA_NUEVA` \| `POR_CONCRETAR` \| `VENTA_CONCLUIDA` \| `CERRADO_DISPUTA` | sí |  |
| `messageCount` | number | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `sellerId` | string | sí | SellerProfile.id |
| `productId` | string | sí |  |
| `orderId` | string | sí | Primera orden ligada a la conversación — puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `assignedStaffId` | string | sí | Encargado que atiende la conversación (User.id) — puede ser `null` |
| `firstUnansweredAt` | string (fecha ISO) | sí | Primer mensaje del comprador aún sin responder — puede ser `null` |
| `product` | [ProductTitleDto](esquemas.md#producttitledto) | sí |  |
| `buyer` | [ChatBuyerDto](esquemas.md#chatbuyerdto) | sí |  |
| `seller` | [SellerNameDto](esquemas.md#sellernamedto) | sí |  |

<a id="checkoutcartdto"></a>

## CheckoutCartDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses). Todo el carrito se paga con un solo QR (productos + envío). |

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
| `discountValue` | number | sí | PERCENTAGE: 1–90 (%) · FIXED_AMOUNT: Bs a descontar, menor al precio — mín. 0.01 |
| `endsAt` | string | no | Fecha de fin (ISO-8601). Se exige endsAt y/o salesLimit |
| `salesLimit` | number | no | Límite de unidades vendidas con descuento. Al alcanzarlo la oferta pasa a SOLD_OUT — mín. 1 |

<a id="createorderdto"></a>

## CreateOrderDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `productId` | string | sí |  |
| `quantity` | number | sí |  |
| `addressId` | string | sí | BuyerAddress.id (GET /users/me/addresses) donde se entrega el pedido |

<a id="createplacementdto"></a>

## CreatePlacementDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `target` | `PRODUCT` \| `STORE` | sí | STORE = destacar la tienda; PRODUCT = destacar un producto |
| `productId` | string | no | Obligatorio si target=PRODUCT |
| `startsAt` | string | no | Inicio del destacado (por defecto: apenas se confirme el pago) |
| `days` | number | sí |  |

<a id="createproductdto"></a>

## CreateProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | number | sí |  |
| `stockAvailable` | number | sí |  |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | no | Medidas de ropa por talla, en cm. OBLIGATORIO si la categoría de la tienda requiere medidas (p. ej. Ropa). Las medidas exigidas dependen de la subcategoría: `GET /categories/subcategories/:id/measurement-fields`. |

<a id="createreviewdto"></a>

## CreateReviewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `rating` | number | sí | Calificación de 1 a 5 estrellas |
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

<a id="createstaffdto"></a>

## CreateStaffDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí | Si ya existe una cuenta con este correo, se vincula como encargado |
| `phone` | string | no | Obligatorio si la cuenta es nueva |
| `password` | string | no | Contraseña inicial (obligatoria si la cuenta es nueva). El encargado debería cambiarla |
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
| `salesLimitPerPeriod` | number | sí | Ventas pagadas permitidas por mes calendario |
| `activeProductsLimit` | number | no | Productos ACTIVE simultáneos. Omitir = ilimitado |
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
| `createdAt` | string | sí |  |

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
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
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
| `storeCategoryId` | string | sí | puede ser `null` |
| `storeSubcategoryId` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycCiNumber` | string | sí | CI cifrado (no legible) — puede ser `null` |
| `kycPhotoUrl` | string | sí | puede ser `null` |
| `kycOcrFails` | number | sí |  |
| `bankName` | string | sí | puede ser `null` |
| `bankAccount` | string | sí | Cifrado — puede ser `null` |
| `bankCode` | string | sí | Cifrado — puede ser `null` |
| `accountNumber` | string | sí | Cifrado — puede ser `null` |
| `subscriptionId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `products` | [ProductEntity](esquemas.md#productentity)[] | sí |  |

<a id="failshipmentdto"></a>

## FailShipmentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

<a id="forgotpassworddto"></a>

## ForgotPasswordDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |

<a id="idnamedto"></a>

## IdNameDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `name` | string | sí |  |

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

<a id="logindto"></a>

## LoginDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `phone` | string | sí | El login es por celular, no por email |
| `password` | string | sí |  |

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
| `phone` | string | sí |  |
| `roles` | `ADMIN` \| `SUPPORT` \| `SELLER` \| `BUYER` \| `DELIVERY` \| `STORE_MANAGER`[] | sí |  |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |
| `profilePictureUrl` | string | sí | puede ser `null` |
| `strikes` | number | sí | Infracciones del chat (3 = baneo) |
| `isTwoFactorEnabled` | boolean | sí |  |
| `createdAt` | string | sí |  |
| `buyerProfile` | [MeBuyerProfileDto](esquemas.md#mebuyerprofiledto) | sí | puede ser `null` |
| `sellerProfile` | [MeSellerProfileDto](esquemas.md#mesellerprofiledto) | sí | puede ser `null` |
| `deliveryProfile` | [DeliveryProfileEntity](esquemas.md#deliveryprofileentity) | sí | Solo repartidores — puede ser `null` |
| `staffMembership` | [MeStaffMembershipDto](esquemas.md#mestaffmembershipdto) | sí | Solo encargados de tienda — puede ser `null` |

<a id="mesellerprofiledto"></a>

## MeSellerProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycOcrFails` | number | sí |  |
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

<a id="messageentity"></a>

## MessageEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `content` | string | sí | Si flaggedByFilter=true el contenido real se reemplaza por "[MENSAJE OCULTO: Infracción de políticas de seguridad detectada]" |
| `flaggedByFilter` | boolean | sí |  |
| `createdAt` | string | sí |  |
| `chatSessionId` | string | sí |  |
| `senderId` | string | sí | User.id del remitente (null en AUTO_REPLY) — puede ser `null` |
| `kind` | `BUYER` \| `SELLER` \| `STAFF` \| `AUTO_REPLY` \| `SYSTEM` | sí | AUTO_REPLY = respuesta automática (senderId null) |
| `responseTimeSec` | number | sí | Segundos que tardó la tienda en responder (solo respuestas que atendieron una cola del comprador) — puede ser `null` |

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
| `total` | number | sí |  |
| `page` | number | sí |  |
| `limit` | number | sí |  |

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
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |

<a id="notificationpagedto"></a>

## NotificationPageDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `items` | [NotificationEntity](esquemas.md#notificationentity)[] | sí |  |
| `page` | number | sí |  |
| `limit` | number | sí |  |
| `total` | number | sí |  |

<a id="offerentity"></a>

## OfferEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `productId` | string | sí |  |
| `sellerId` | string | sí |  |
| `discountType` | `PERCENTAGE` \| `FIXED_AMOUNT` | sí |  |
| `discountValue` | string | sí | Porcentaje (1–90) o monto fijo en Bs, según discountType |
| `startsAt` | string | sí |  |
| `endsAt` | string (fecha ISO) | sí | puede ser `null` |
| `salesLimit` | number | sí | puede ser `null` |
| `unitsSold` | number | sí |  |
| `status` | `ACTIVE` \| `EXPIRED` \| `SOLD_OUT` \| `CANCELLED` | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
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
| `quantity` | number | sí |  |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [OrderProductDto](esquemas.md#orderproductdto) | sí |  |
| `buyer` | [OrderBuyerDto](esquemas.md#orderbuyerdto) | sí |  |
| `shipment` | [ShipmentEntity](esquemas.md#shipmententity) | sí | Incluye pickupDelivery / dropoffDelivery (repartidores) |
| `paymentIntent` | [PaymentIntentEntity](esquemas.md#paymentintententity) | sí | qrCodeUrl solo para el comprador |

<a id="orderproductdto"></a>

## OrderProductDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | number | sí |  |
| `stockReserved` | number | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | number | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `seller` | [PublicSellerDto](esquemas.md#publicsellerdto) | sí |  |

<a id="orderticketentity"></a>

## OrderTicketEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí | Solo el producto: precio efectivo × cantidad. El envío está en shipment |
| `quantity` | number | sí |  |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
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
| `stockAvailable` | number | sí |  |
| `stockReserved` | number | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | number | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `subcategory` | [SubcategoryWithCategoryDto](esquemas.md#subcategorywithcategorydto) | sí |  |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | sí | Oferta ACTIVE (0 o 1) |

<a id="paymentintententity"></a>

## PaymentIntentEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | transactionId del QR (un QR por checkout o por compra de destacado) |
| `purpose` | `CHECKOUT` \| `FEATURED` | sí |  |
| `itemsAmount` | string | sí | Suma de productos |
| `deliveryAmount` | string | sí | Suma de envíos |
| `totalAmount` | string | sí | Total del QR |
| `status` | `AWAITING_PAYMENT` \| `PAID` \| `EXPIRED` \| `CANCELLED` \| `PARTIALLY_REFUNDED` \| `REFUNDED` | sí |  |
| `qrCodeUrl` | string | sí |  |
| `qrExpiresAt` | string | sí | Vence a los 15 min: el checkout queda EXPIRED y el stock se libera. Un pago que llegue después puede recuperar la compra (ver /payment-intents) |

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
| `createdAt` | string | sí |  |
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
| `storeCategoryId` | string | sí | puede ser `null` |
| `storeSubcategoryId` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycCiNumber` | string | sí | CI cifrado (no legible) — puede ser `null` |
| `kycPhotoUrl` | string | sí | puede ser `null` |
| `kycOcrFails` | number | sí |  |
| `bankName` | string | sí | puede ser `null` |
| `bankAccount` | string | sí | Cifrado — puede ser `null` |
| `bankCode` | string | sí | Cifrado — puede ser `null` |
| `accountNumber` | string | sí | Cifrado — puede ser `null` |
| `subscriptionId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `user` | [UserEmailDto](esquemas.md#useremaildto) | sí |  |

<a id="productdetaildto"></a>

## ProductDetailDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | number | sí |  |
| `stockReserved` | number | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | number | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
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
| `stockAvailable` | number | sí |  |
| `stockReserved` | number | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | number | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

<a id="productlistitemdto"></a>

## ProductListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | number | sí |  |
| `stockReserved` | number | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | number | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `seller` | [SellerNameDto](esquemas.md#sellernamedto) | sí |  |
| `subcategory` | [SubcategoryWithCategoryDto](esquemas.md#subcategorywithcategorydto) | sí |  |
| `offers` | [OfferEntity](esquemas.md#offerentity)[] | sí | Oferta activa vigente: array de 0 o 1 elemento |

<a id="productsearchresponsedto"></a>

## ProductSearchResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `data` | [ProductListItemDto](esquemas.md#productlistitemdto)[] | sí |  |
| `total` | number | sí | Total de resultados que cumplen los filtros (estimado si responde MeiliSearch) |
| `page` | number | sí | Eco del page pedido (1 por defecto; no tiene significado cuando se usa cursor) |
| `limit` | number | sí |  |

<a id="producttitledto"></a>

## ProductTitleDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |

<a id="producttitlepricedto"></a>

## ProductTitlePriceDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `title` | string | sí |  |
| `imageUrls` | string[] | sí |  |
| `price` | string | sí |  |

<a id="productwithsubcategorydto"></a>

## ProductWithSubcategoryDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `title` | string | sí |  |
| `description` | string | sí |  |
| `price` | string | sí | Precio base en Bs (Decimal como string). Si hay oferta activa, el precio final se calcula con offers[0] |
| `stockAvailable` | number | sí |  |
| `stockReserved` | number | sí | Unidades apartadas por órdenes esperando pago (AWAITING_QR) |
| `imageUrls` | string[] | sí |  |
| `measurements` | object | sí | Medidas de ropa por talla (obligatorio si la categoría de la tienda requiere medidas) — puede ser `null` |
| `publishedAt` | string (fecha ISO) | sí | Primera vez que quedó ACTIVE; ordena el catálogo — puede ser `null` |
| `viewCount` | number | sí | Vistas acumuladas |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `city` | string | sí |  |
| `status` | `ACTIVE` \| `PAUSED` \| `BANNED` | sí |  |
| `sellerId` | string | sí |  |
| `subcategoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `subcategory` | [SubcategoryEntity](esquemas.md#subcategoryentity) | sí |  |

<a id="profilepicturedto"></a>

## ProfilePictureDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `profilePictureUrl` | string | sí | puede ser `null` |

<a id="publicreviewdto"></a>

## PublicReviewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `rating` | number | sí |  |
| `comment` | string | sí | puede ser `null` |
| `createdAt` | string | sí |  |
| `sellerReply` | string | sí | puede ser `null` |
| `sellerRepliedAt` | string (fecha ISO) | sí | puede ser `null` |
| `buyer` | [ChatBuyerDto](esquemas.md#chatbuyerdto) | sí | Datos públicos del autor (solo foto) |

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
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `createdAt` | string | sí |  |
| `storeCategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `storeSubcategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `isVerified` | boolean | sí | KYC aprobado (identidad verificada) |
| `averageRating` | number | sí |  |
| `totalReviews` | number | sí |  |
| `activeProducts` | number | sí |  |
| `viewCount` | number | sí | Vistas acumuladas de la tienda |

<a id="publicsubscriptionplandto"></a>

## PublicSubscriptionPlanDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí |  |
| `salesLimitPerPeriod` | number | sí |  |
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
| `quantity` | number | sí |  |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [ProductTitlePriceDto](esquemas.md#producttitlepricedto) | sí |  |
| `shipment` | [ShipmentEntity](esquemas.md#shipmententity) | sí |  |

<a id="qrdatadto"></a>

## QrDataDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `qrImageBase64` | string | sí | Imagen PNG del QR en base64 (puede venir sin prefijo data:) |
| `expirationDate` | string | sí | Vencimiento del QR (15 min) |

<a id="recordviewdto"></a>

## RecordViewDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `type` | `PRODUCT` \| `STORE` | sí |  |
| `id` | string | sí | Product.id o SellerProfile.id |

<a id="registerdto"></a>

## RegisterDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `email` | string | sí |  |
| `phone` | string | sí | Celular en formato internacional (+591...). Es el usuario para el login |
| `password` | string | sí | Mínimo 8 caracteres, con mayúscula, minúscula y al menos un número o símbolo — largo mín. 8 |
| `ci` | string | no | Carnet de identidad. Si se envía, la cuenta se crea con roles BUYER + SELLER y una tienda con nombre provisional |

<a id="rejectpaymentreportdto"></a>

## RejectPaymentReportDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reason` | string | sí |  |

<a id="reportpaymentdto"></a>

## ReportPaymentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reference` | string | no | Número de operación / referencia del comprobante del banco |
| `receiptUrl` | string | no | Foto del comprobante (subir antes con POST /storage/upload) |
| `note` | string | no |  |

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

<a id="reviewentity"></a>

## ReviewEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `rating` | number | sí | mín. 1, máx. 5 |
| `comment` | string | sí | puede ser `null` |
| `sellerReply` | string | sí | puede ser `null` |
| `sellerRepliedAt` | string (fecha ISO) | sí | puede ser `null` |
| `orderId` | string | sí |  |
| `buyerId` | string | sí |  |
| `sellerId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | No null = reseña eliminada/oculta — puede ser `null` |

<a id="reviewlistresponsedto"></a>

## ReviewListResponseDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `items` | [PublicReviewDto](esquemas.md#publicreviewdto)[] | sí |  |
| `page` | number | sí |  |
| `limit` | number | sí | Límite efectivo aplicado (1–50) |
| `averageRating` | number | sí | Promedio (number); 0 si no hay reseñas |
| `totalReviews` | number | sí |  |

<a id="salelistitemdto"></a>

## SaleListItemDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `totalAmount` | string | sí | Solo el producto: precio efectivo × cantidad. El envío está en shipment |
| `quantity` | number | sí |  |
| `deliveryStatus` | `AWAITING_STORE` \| `READY_FOR_PICKUP` \| `ASSIGNED` \| `PICKED_UP` \| `WITH_CARRIER` \| `AT_DEST_CITY` \| `IN_TRANSIT` \| `DELIVERED` \| `FAILED_DELIVERY` \| `RETURNED_TO_STORE` | sí |  |
| `paymentStatus` | `AWAITING_QR` \| `HELD_IN_ESCROW` \| `PROCESSING_PAYOUT` \| `RELEASED_TO_SELLER` \| `REFUNDED` \| `DISPUTED` | sí |  |
| `confirmationDeadline` | string (fecha ISO) | sí | Se fija al entregar (+24 h). Al vencer, el escrow libera el pago al vendedor — puede ser `null` |
| `readyAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `paymentIntentId` | string | sí | QR con el que se paga (compartido por todo el checkout) |
| `shipmentId` | string | sí |  |
| `buyerId` | string | sí | BuyerProfile.id |
| `productId` | string | sí |  |
| `offerId` | string | sí | Oferta aplicada al precio (si había una activa al comprar) — puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `product` | [ProductTitleDto](esquemas.md#producttitledto) | sí |  |
| `shipment` | [ShipmentEntity](esquemas.md#shipmententity) | sí |  |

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
| `salesLimitPerPeriod` | number | sí |  |

<a id="sellerprofileentity"></a>

## SellerProfileEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId — es el id que usan /reviews/seller/:sellerId, /stores/pickup/seller/:sellerId, etc. |
| `userId` | string | sí | id del User dueño |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `storeCategoryId` | string | sí | puede ser `null` |
| `storeSubcategoryId` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `kycCiNumber` | string | sí | CI cifrado (no legible) — puede ser `null` |
| `kycPhotoUrl` | string | sí | puede ser `null` |
| `kycOcrFails` | number | sí |  |
| `bankName` | string | sí | puede ser `null` |
| `bankAccount` | string | sí | Cifrado — puede ser `null` |
| `bankCode` | string | sí | Cifrado — puede ser `null` |
| `accountNumber` | string | sí | Cifrado — puede ser `null` |
| `subscriptionId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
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
| `dropoffPhone` | string | sí |  |
| `pickupDeliveryId` | string | sí | puede ser `null` |
| `dropoffDeliveryId` | string | sí | puede ser `null` |
| `carrierName` | string | sí | puede ser `null` |
| `carrierTrackingCode` | string | sí | puede ser `null` |
| `deliveryFee` | string | sí | Costo fijo de delivery |
| `intercityFee` | string | sí | Interciudad: envío + delivery extra |
| `estimatedDays` | number | sí | Días estimados del transporte interciudad (0 = local) |
| `codeAttempts` | number | sí | Intentos de PIN usados (máx. 5) |
| `assignedAt` | string (fecha ISO) | sí | puede ser `null` |
| `pickedUpAt` | string (fecha ISO) | sí | puede ser `null` |
| `dispatchedAt` | string (fecha ISO) | sí | puede ser `null` |
| `arrivedAt` | string (fecha ISO) | sí | puede ser `null` |
| `deliveredAt` | string (fecha ISO) | sí | puede ser `null` |
| `failedReason` | string | sí | puede ser `null` |

<a id="storeprofiledto"></a>

## StoreProfileDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí | sellerId |
| `storeName` | string | sí |  |
| `logoUrl` | string | sí | puede ser `null` |
| `bannerUrl` | string | sí | puede ser `null` |
| `department` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí | puede ser `null` |
| `city` | string | sí | puede ser `null` |
| `kycStatus` | `UNVERIFIED` \| `PENDING` \| `APPROVED` \| `REJECTED` \| `MANUAL_REVIEW` | sí |  |
| `createdAt` | string | sí |  |
| `storeCategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |
| `storeSubcategory` | [IdNameDto](esquemas.md#idnamedto) | sí | puede ser `null` |

<a id="subcategoryentity"></a>

## SubcategoryEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `measurementFields` | string[] | sí | Medidas de ropa obligatorias |
| `name` | string | sí |  |
| `imageUrl` | string | sí | puede ser `null` |
| `categoryId` | string | sí |  |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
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
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `category` | [CategoryEntity](esquemas.md#categoryentity) | sí |  |

<a id="subscriptionplanentity"></a>

## SubscriptionPlanEntity

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | string | sí |  |
| `tierName` | `PARTICULAR` \| `SEGUNDA_MANO` \| `OFICIAL` | sí |  |
| `salesLimitPerPeriod` | number | sí | Ventas (órdenes pagadas) permitidas por mes calendario |
| `activeProductsLimit` | number | sí | null = ilimitado — puede ser `null` |
| `commissionPercentage` | string | sí | Porcentaje de comisión (Decimal como string) |
| `monthlyCost` | string | sí | Decimal serializado como string |
| `annualCost` | string | sí | Decimal serializado como string |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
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
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |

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
| `totalReviews` | number | sí | Solo aparecen tiendas con ≥ 3 reseñas |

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
| `stockAvailable` | number | no |  |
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
| `rating` | number | no | Calificación de 1 a 5 estrellas |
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
| `salesLimitPerPeriod` | number | no |  |
| `activeProductsLimit` | number | no |  |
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
| `maxSlots` | object | no | Cupos simultáneos (vacío = sin límite) |
| `minDays` | number | no | por defecto `1` |
| `maxDays` | number | no | por defecto `30` |
| `isActive` | boolean | no | por defecto `true` |

<a id="upsertintercityratedto"></a>

## UpsertIntercityRateDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `originDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `destDepartment` | `LA_PAZ` \| `COCHABAMBA` \| `SANTA_CRUZ` \| `ORURO` \| `POTOSI` \| `TARIJA` \| `CHUQUISACA` \| `BENI` \| `PANDO` | sí |  |
| `shippingFee` | number | sí | Transporte entre ciudades (Bs) |
| `extraDeliveryFee` | number | sí | Delivery extra en la ciudad destino (Bs) |
| `estimatedDays` | number | no | por defecto `2` |
| `isActive` | boolean | no | por defecto `true` |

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
| `phone` | string | sí |  |
| `roles` | `ADMIN` \| `SUPPORT` \| `SELLER` \| `BUYER` \| `DELIVERY` \| `STORE_MANAGER`[] | sí |  |
| `status` | `PENDING_VERIFICATION` \| `ACTIVE` \| `SUSPENDED` \| `BANNED` | sí |  |
| `profilePictureUrl` | string | sí | puede ser `null` |
| `strikes` | number | sí | Infracciones del filtro de chat. 3 = baneo automático |
| `isTwoFactorEnabled` | boolean | sí |  |
| `failedLoginAttempts` | number | sí |  |
| `lockedUntil` | string (fecha ISO) | sí | puede ser `null` |
| `createdAt` | string | sí |  |
| `updatedAt` | string | sí |  |
| `deletedAt` | string (fecha ISO) | sí | puede ser `null` |
| `buyerProfile` | [ExportBuyerProfileDto](esquemas.md#exportbuyerprofiledto) | sí | puede ser `null` |
| `sellerProfile` | [ExportSellerProfileDto](esquemas.md#exportsellerprofiledto) | sí | puede ser `null` |
| `notifications` | [NotificationEntity](esquemas.md#notificationentity)[] | sí |  |

<a id="verifypaymentdto"></a>

## VerifyPaymentDto

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `reference` | string | sí | Referencia del pago tal como figura en la pasarela |
| `amount` | number | sí | Monto que muestra la pasarela (Bs) |
| `note` | string | no |  |
| `refundOnly` | boolean | no | true = no recuperar la compra: devolver el dinero directamente — por defecto `false` |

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
