# Planes (público)

| Método | Ruta | Acceso | Qué hace |
|---|---|---|---|
| `GET` | [`/plans`](#get-plans) | Público | Planes disponibles para las tiendas |

---

<a id="get-plans"></a>

## `GET /plans`

**Planes disponibles para las tiendas**

- **Acceso:** público (sin token).

Cada plan trae sus `options` activas: `NONE` (solo comisión, precio 0), `MONTHLY` y/o `ANNUAL` con su precio y su comisión. Para suscribirse: `POST /stores/me/subscription { planOptionId }`.

### Respuesta `200`

Tipo: [PlanWithBenefitsDto](esquemas.md#planwithbenefitsdto)[]

```json
[
  {
    "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
    "code": "PRO",
    "name": "Tienda Pro",
    "description": null,
    "isActive": true,
    "isPublic": true,
    "isDefault": false,
    "salesLimitPerPeriod": 50,
    "activeProductsLimit": null,
    "fallbackPlanId": null,
    "hasEarningsReport": true,
    "hasLivesWithoutVerification": false,
    "featuredEverySales": 100,
    "featuredRewardDays": 7,
    "sortOrder": 0,
    "options": [
      {
        "id": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "planId": "3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70",
        "billingPeriod": "MONTHLY",
        "price": "49",
        "commissionPercentage": "4",
        "isActive": true,
        "createdAt": "2026-09-30T14:00:00.000Z",
        "updatedAt": "2026-09-30T14:00:00.000Z"
      }
    ],
    "createdAt": "2026-09-30T14:00:00.000Z",
    "updatedAt": "2026-09-30T14:00:00.000Z",
    "deletedAt": null,
    "benefits": [
      {
        "code": "FEATURED_EVERY_SALES",
        "label": "1 producto destacado gratis (7 días) cada 100 ventas",
        "comingSoon": false
      }
    ]
  }
]
```
