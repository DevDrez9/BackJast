import { invalidateSellerTerms } from './commission.util';
import { resetSalesLimitCache } from './sales-limit.util';
import { invalidatePausedStores } from './store-availability';

/** Despu?s del commit. Un cambio del cat?logo de planes puede afectar a cualquier tienda. */
export function invalidateStore(db: object, sellerId?: string) {
  invalidateSellerTerms(db, sellerId);
  invalidatePausedStores(db);
  resetSalesLimitCache();
}
