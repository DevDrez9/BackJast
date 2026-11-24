import { type ExecutionContext } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { firstValueFrom, of } from 'rxjs';
import { ProductsController } from '../products/products.controller';
import { SearchHistoryInterceptor } from './search-history.interceptor';
import { SearchHistoryService } from './search-history.service';

describe('SearchHistoryInterceptor', () => {
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'buyer' },
        query: { q: 'pelota', categoryId: 'category', subcategoryId: 'subcategory' },
      }),
    }),
  } as unknown as ExecutionContext;

  it('registra antes de consultar el catálogo', async () => {
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, ProductsController.prototype.searchProducts))
      .toEqual([SearchHistoryInterceptor]);

    const record = jest.fn();
    const interceptor = new SearchHistoryInterceptor({ record } as unknown as SearchHistoryService);
    const handler = {
      handle: () => {
        expect(record).toHaveBeenCalledWith('buyer', 'pelota', 'category', 'subcategory');
        return of('consulta');
      },
    };
    await expect(firstValueFrom(interceptor.intercept(context, handler))).resolves.toBe('consulta');
  });

  it('deja pasar la búsqueda si record lanza o rechaza', async () => {
    const record = jest.fn()
      .mockImplementationOnce(() => { throw new Error('historial'); })
      .mockRejectedValueOnce(new Error('historial'));
    const interceptor = new SearchHistoryInterceptor({ record } as unknown as SearchHistoryService);

    for (let i = 0; i < 2; i++) {
      await expect(firstValueFrom(interceptor.intercept(context, { handle: () => of('consulta') })))
        .resolves.toBe('consulta');
    }
  });
});
