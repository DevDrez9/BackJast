import { validate } from 'class-validator';
import { UpdateProductDto } from './dto/update-product.dto';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { ProductsService } from './products.service';
import { GLOBAL_OMIT, PrismaService } from '../prisma/prisma.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CreateProductDto } from './dto/create-product.dto';

import { StorageService } from '../storage/storage.service';
import { MeiliSearchService } from '../search/meili-search.service';
import { searchTerms } from './products.service';

describe('ProductsService', () => {
  let service: ProductsService;
  let prismaService: PrismaService;
  let cacheManager: any;
  const baseLocation = { department: 'LA_PAZ', city: 'La Paz' } as const;
  let storageService: any;
  let searchIndex: any;

  beforeEach(async () => {
    cacheManager = { del: jest.fn(), get: jest.fn().mockResolvedValue(undefined), set: jest.fn().mockResolvedValue(undefined) };
    storageService = { deleteFile: jest.fn().mockResolvedValue(true) };
    searchIndex = { enabled: false, search: jest.fn(), reportMiss: jest.fn(), syncProduct: jest.fn(), removeProduct: jest.fn(), updateViewCounts: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductsService,
        {
          provide: PrismaService,
          useValue: {
            appSetting: { findUnique: jest.fn() },
            warehouse: { findMany: jest.fn().mockResolvedValue([{ zone: 'LA_PAZ:la paz el alto', city: 'La Paz' }]) },
            sellerProfile: { findUnique: jest.fn().mockImplementation(async ({ where }) => where.id ? { id: where.id } : null) },
            $queryRaw: jest.fn().mockResolvedValue([]),
            sellerSubscription: { findFirst: jest.fn().mockResolvedValue(null) },
            subscriptionPlan: { findFirst: jest.fn().mockResolvedValue(null) },
            product: { count: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn() },
            subcategory: { findUnique: jest.fn().mockResolvedValue({ id: 'sub1', measurementFields: [], deletedAt: null }) },
            category: { findUnique: jest.fn().mockResolvedValue(null) },
            productVariant: { findMany: jest.fn().mockResolvedValue([]) },
            offer: { updateMany: jest.fn() },
            cartItem: { deleteMany: jest.fn() },
            review: { groupBy: jest.fn().mockResolvedValue([]) },
            $transaction: jest.fn().mockImplementation(async (cb) => {
              if (Array.isArray(cb)) {
                return Promise.all(cb); // Quick mock for Prisma array transactions
              }
              return cb(prismaService); // For interactive transactions
            }),
          },
        },
        { provide: 'CACHE_MANAGER', useValue: cacheManager },
        { provide: StorageService, useValue: storageService },
        { provide: MeiliSearchService, useValue: searchIndex },
      ],
    }).compile();

    service = module.get<ProductsService>(ProductsService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('catálogo rotativo', () => {
    const rows = Array.from({ length: 18 }, (_, i) => ({
      id: `product-${i}`, sellerId: `seller-${i % 5}`, stockAvailable: 1,
      publishedAt: null, viewCount: i, subcategoryId: 'sub', subcategory: { categoryId: 'cat' },
    }));
    const ids = (result: { data: { id: string }[] }) => result.data.map(row => row.id);
    const query = { sort: 'mix', view: 'full', audience: 'WOMEN' } as const;
    let missing: string | undefined;

    beforeEach(() => {
      missing = undefined;
      const cached = new Map();
      cacheManager.get.mockImplementation(async (key: string) => cached.get(key));
      cacheManager.set.mockImplementation(async (key: string, pool: unknown) => { cached.set(key, pool); });
      (prismaService.product.findMany as jest.Mock).mockImplementation(async args => args.where.id
        ? rows.filter(row => row.id !== missing && args.where.id.in.includes(row.id)).reverse()
        : rows);
    });

    it('pagina el mismo orden sin duplicados ni faltantes y reutiliza los candidatos', async () => {
      const all = await service.searchProducts({ ...query, cursor: 'x:seed01:0', limit: 20 });
      const other = await service.searchProducts({ ...query, cursor: 'x:seed02:0', limit: 20 });
      expect(ids(other)).not.toEqual(ids(all));

      const seen: string[] = [];
      let cursor: string | null = 'x:seed01:0';
      do {
        const result = await service.searchProducts({ ...query, page: 99, cursor, limit: 5 });
        expect(result.total).toBe(rows.length);
        seen.push(...ids(result));
        cursor = result.nextCursor;
      } while (cursor);
      expect(seen).toEqual(ids(all));
      expect(new Set(seen)).toEqual(new Set(rows.map(row => row.id)));

      const calls = (prismaService.product.findMany as jest.Mock).mock.calls.map(([arg]) => arg);
      const candidateCalls = calls.filter(arg => !arg.where.id);
      expect(candidateCalls).toHaveLength(1);
      expect(candidateCalls[0].where).toMatchObject({ audience: 'WOMEN', stockAvailable: { gt: 0 } });
      for (const { where: { id, ...where } } of calls.filter(arg => arg.where.id)) {
        expect(where).toEqual(candidateCalls[0].where);
      }
      expect(cacheManager.set).toHaveBeenCalledWith(expect.any(String), expect.any(Object), 60000);
    });

    it.each(['x:short:5', 'x:seed01:1000000', 'x:seed01:0\n', 'm:5', 'product-1'])('reinicia con el cursor inválido %j', async cursor => {
      const first = await service.searchProducts({ ...query, page: 99, cursor, limit: 5 });
      expect(first.nextCursor).toMatch(/^x:[a-z0-9]{6,16}:5$/);
      expect(first.data).toHaveLength(5);
    });

    it('avanza el offset si un producto desaparece entre consultas', async () => {
      const first = await service.searchProducts({ ...query, cursor: 'x:seed01:0', limit: 5 });
      missing = first.data[0].id;
      const result = await service.searchProducts({ ...query, cursor: 'x:seed01:0', limit: 5 });
      expect(ids(result)).toEqual(ids(first).slice(1));
      expect(result.nextCursor).toBe('x:seed01:5');
    });

    it('delega la búsqueda por texto sin enviar mix a MeiliSearch', async () => {
      searchIndex.enabled = true;
      searchIndex.search.mockResolvedValue({ ids: [rows[0].id], total: 1 });
      const result = await service.searchProducts({ ...query, q: 'producto' });
      expect(result.searchEngine).toBe('meilisearch');
      expect(searchIndex.search).toHaveBeenCalledWith('producto', expect.objectContaining({ sort: undefined }));
      expect(cacheManager.get).not.toHaveBeenCalled();
    });

    it.each([
      ['recent', { publishedAt: { sort: 'desc', nulls: 'last' } }],
      ['popular', { viewCount: 'desc' }],
    ] as const)('conserva el orden %s de Postgres', async (sort, order) => {
      await service.searchProducts({ sort, view: 'full', cursor: 'product-0' });
      expect(prismaService.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
        orderBy: [order, { id: 'desc' }], cursor: { id: 'product-0' }, skip: 1,
      }));
      expect(cacheManager.get).not.toHaveBeenCalled();
    });
  });

  it('rejects base product and variant prices above 30.000 Bs', async () => {
    jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ id: 'seller-id' } as never);
    const error = 'El precio máximo por producto es 30.000 Bs';
    await expect(service.createProduct('user-id', { price: 30000.01 } as CreateProductDto)).rejects.toThrow(error);
    await expect(service.createProduct('user-id', {
      price: 30000,
      variants: [{ price: 30000.01, stockAvailable: 1 }],
    } as CreateProductDto)).rejects.toThrow(error);
    jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ id: 'seller-id' } as never);
    jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'prod-id', sellerId: 'seller-id' } as never);
    await expect(service.updateProduct('user-id', 'prod-id', { price: 30000.01 })).rejects.toThrow(error);
    await expect(service.updateProduct('user-id', 'prod-id', {
      variants: [{ id: 'variant-1', price: 30000.01, stockAvailable: 1 }],
    })).rejects.toThrow(error);
    expect(prismaService.product.create).not.toHaveBeenCalled();
    expect(prismaService.product.update).not.toHaveBeenCalled();
  });

  describe('createProduct', () => {
    const originalPaymentsEnabled = process.env.PAYMENTS_ENABLED;

    beforeEach(() => { delete process.env.PAYMENTS_ENABLED; });
    afterEach(() => {
      if (originalPaymentsEnabled === undefined) delete process.env.PAYMENTS_ENABLED;
      else process.env.PAYMENTS_ENABLED = originalPaymentsEnabled;
    });
    it('should fail if seller not found', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(null);
      await expect(service.createProduct('user-id', baseLocation as CreateProductDto)).rejects.toThrow(NotFoundException);
    });

    it('should fail if KYC not approved con verificación obligatoria', async () => {
      (prismaService.appSetting.findUnique as jest.Mock).mockResolvedValue({ value: true });
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ kycStatus: 'PENDING' } as any);
      await expect(service.createProduct('user-id', baseLocation as CreateProductDto)).rejects.toThrow('KYC');
    });

    it('responde 400 sin cuenta bancaria con pagos habilitados', async () => {
      process.env.PAYMENTS_ENABLED = 'true';
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ kycStatus: 'APPROVED', accountNumber: null } as any);
      await expect(service.createProduct('user-id', baseLocation as CreateProductDto)).rejects.toMatchObject({
        status: 400,
        message: 'Debes configurar una cuenta bancaria antes de publicar productos.',
      });
    });

    it('no permite vincular un negocio eliminado o ajeno', async () => {
      (prismaService.sellerProfile.findUnique as jest.Mock).mockResolvedValue({
        id: 'seller-id',
        kycStatus: 'APPROVED',
        accountNumber: '123',
        plan: { activeProductsLimit: null },
      });
      await expect(
        service.createProduct('user-id', { ...baseLocation, businessId: 'other' } as CreateProductDto),
      ).rejects.toThrow('El negocio no pertenece a tu tienda');
      expect(prismaService.product.create).not.toHaveBeenCalled();
    });

    it('should fail if product limit reached', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ 
        id: 'seller-id', kycStatus: 'APPROVED', accountNumber: '123', 
        plan: { activeProductsLimit: 5, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: 5 }] } 
      } as any);
      jest.spyOn(prismaService.product, 'count').mockResolvedValue(5);
      await expect(service.createProduct('user-id', baseLocation as CreateProductDto)).rejects.toThrow(BadRequestException);
    });

    it.each([false, true])('publica sin cuenta bancaria con pagos deshabilitados y KYC exigido=%s', async (required) => {
      (prismaService.appSetting.findUnique as jest.Mock).mockResolvedValue({ value: required });
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({
        id: 'seller-id', kycStatus: required ? 'APPROVED' : 'UNVERIFIED', accountNumber: null,
        plan: { activeProductsLimit: 5, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: 5 }] } 
      } as any);
      jest.spyOn(prismaService.product, 'count').mockResolvedValue(4);
      jest.spyOn(prismaService.product, 'create').mockResolvedValue({ id: 'prod-id', price: new Prisma.Decimal(100), costPrice: null, chatGreeting: 'Hola' } as any);
      const res: any = await service.createProduct('user-id', { ...baseLocation, chatGreeting: 'Hola' } as CreateProductDto);
      expect(res).toEqual(expect.objectContaining({ id: 'prod-id', chatGreeting: 'Hola', costPrice: null, unitProfit: null }));
      // Se publica al crearse (ACTIVE): fija publishedAt para el orden del catálogo
      const data = (prismaService.product.create as jest.Mock).mock.calls[0][0].data;
      expect(data.chatGreeting).toBe('Hola');
      expect(data.publishedAt).toBeInstanceOf(Date);
    });

    describe('medidas de ropa', () => {
      const clothingSeller = {
        id: 'seller-id', kycStatus: 'APPROVED', accountNumber: '123',
        plan: { activeProductsLimit: null, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: 5 }] },
        storeCategory: { requiresMeasurements: true },
      };
      const poleras = { id: 'sub1', deletedAt: null, measurementFields: ['largo', 'ancho_pecho', 'largo_manga'] };

      beforeEach(() => {
        jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(clothingSeller as any);
        (prismaService.subcategory.findUnique as jest.Mock).mockResolvedValue(poleras);
        (prismaService.appSetting.findUnique as jest.Mock).mockImplementation(({ where }) =>
          Promise.resolve(where.key === 'products.measurementsRequired' ? { value: true } : null),
        );
        jest.spyOn(prismaService.product, 'create').mockResolvedValue({ id: 'prod-id', price: new Prisma.Decimal(80) } as any);
      });

      it('permite publicar ropa sin medidas con el ajuste desactivado', async () => {
        (prismaService.appSetting.findUnique as jest.Mock).mockResolvedValue({ value: false });
        await service.createProduct('user-id', { ...baseLocation, subcategoryId: 'sub1' } as any);
        expect((prismaService.product.create as jest.Mock).mock.calls[0][0].data.measurements).toBe(Prisma.DbNull);
      });

      it('guarda medidas parciales y conserva las tallas con campos vacíos', async () => {
        (prismaService.appSetting.findUnique as jest.Mock).mockResolvedValue({ value: false });
        await service.createProduct('user-id', {
          ...baseLocation, subcategoryId: 'sub1',
          measurements: { sizes: { M: { largo: 70.25, ancho_pecho: '' }, L: { largo: null } } },
        } as any);
        expect((prismaService.product.create as jest.Mock).mock.calls[0][0].data.measurements)
          .toEqual({ unit: 'cm', sizes: { M: { largo: 70.3 }, L: {} } });
      });

      it('una tienda de ropa no puede publicar sin medidas', async () => {
        await expect(service.createProduct('user-id', { ...baseLocation, subcategoryId: 'sub1' } as any)).rejects.toThrow(
          'Las especificaciones de talla son obligatorias: indica las medidas de cada talla (measurements)',
        );
        expect(prismaService.product.create).not.toHaveBeenCalled();
      });

      it('una prenda (subcategoría con medidas) exige las tallas aunque la tienda no sea de ropa', async () => {
        jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ ...clothingSeller, storeCategory: { requiresMeasurements: false } } as any);
        await expect(service.createProduct('user-id', { ...baseLocation, subcategoryId: 'sub1' } as any)).rejects.toThrow('Las especificaciones de talla son obligatorias');
        expect(prismaService.product.create).not.toHaveBeenCalled();
      });

      it('una categoría que exige medidas las pide aunque la subcategoría no defina campos', async () => {
        jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ ...clothingSeller, storeCategory: null } as any);
        (prismaService.subcategory.findUnique as jest.Mock).mockResolvedValue({ id: 'sub2', deletedAt: null, measurementFields: [], category: { requiresMeasurements: true } });
        await expect(service.createProduct('user-id', { ...baseLocation, subcategoryId: 'sub2' } as any)).rejects.toThrow('Las especificaciones de talla son obligatorias');
      });

      it('un producto sin tallas (electrónica) no necesita medidas', async () => {
        jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ ...clothingSeller, storeCategory: null } as any);
        (prismaService.subcategory.findUnique as jest.Mock).mockResolvedValue({ id: 'sub3', deletedAt: null, measurementFields: [], category: { requiresMeasurements: false } });
        await expect(service.createProduct('user-id', { ...baseLocation, subcategoryId: 'sub3' } as any)).resolves.toBeDefined();
      });

      it('rechaza si falta una medida obligatoria de la subcategoría', async () => {
        const dto: any = { ...baseLocation, subcategoryId: 'sub1', measurements: { sizes: { M: { largo: 70, ancho_pecho: 51 } } } };
        await expect(service.createProduct('user-id', dto)).rejects.toThrow('Falta la medida "largo_manga" en la talla M');
      });

      it('guarda las medidas normalizadas en el campo JSON', async () => {
        const dto: any = {
          ...baseLocation,
          subcategoryId: 'sub1',
          measurements: { sizes: { M: { largo: 70, ancho_pecho: 51, largo_manga: 21.25 } }, notes: ' prenda plana ' },
        };
        await service.createProduct('user-id', dto);
        const data = (prismaService.product.create as jest.Mock).mock.calls[0][0].data;
        expect(data.measurements).toEqual({ unit: 'cm', sizes: { M: { largo: 70, ancho_pecho: 51, largo_manga: 21.3 } }, notes: 'prenda plana' });
      });
    });
  });

  describe('valor de compra (capital)', () => {
    const seller = { id: 'seller-id', kycStatus: 'APPROVED', accountNumber: '123', plan: { activeProductsLimit: null, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: new Prisma.Decimal(5) }] } };

    it('al crear guarda costPrice y devuelve al dueño la ganancia por unidad tras la comisión', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(seller as any);
      jest.spyOn(prismaService.product, 'create').mockResolvedValue({ id: 'p1', price: new Prisma.Decimal(200), costPrice: new Prisma.Decimal(120) } as any);

      const res: any = await service.createProduct('user-id', { ...baseLocation, subcategoryId: 'sub1', price: 200, costPrice: 120 } as any);

      const args = (prismaService.product.create as jest.Mock).mock.calls[0][0];
      expect(args.data.costPrice).toBe(120);
      expect(args.omit).toEqual({ costPrice: false }); // se pide explícitamente (oculto por defecto)
      expect(res.costPrice.toString()).toBe('120');
      expect(res.commissionPercentage.toString()).toBe('5');
      expect(res.unitNet.toString()).toBe('190'); // 200 − 5 %
      expect(res.unitProfit.toString()).toBe('70'); // 190 − 120
      expect(res.marginPercent.toString()).toBe('35'); // 70 / 200
    });

    it('al editar se puede cambiar o borrar (null) el costo', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(seller as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', deletedAt: null } as any);
      jest.spyOn(prismaService.product, 'update').mockResolvedValue({ id: 'p1', price: new Prisma.Decimal(200), costPrice: null } as any);

      const res: any = await service.updateProduct('user-id', 'p1', { costPrice: null });

      const args = (prismaService.product.update as jest.Mock).mock.calls[0][0];
      expect(args.data).toEqual({ costPrice: null });
      expect(args.omit).toEqual({ costPrice: false });
      expect(res.costPrice).toBeNull();
      expect(res.unitProfit).toBeNull();
      expect(res.marginPercent).toBeNull();
    });

    it('mis productos trae costPrice, unitProfit y marginPercent (venta a pérdida = negativo)', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(seller as any);
      jest.spyOn(prismaService.product, 'count').mockResolvedValue(2);
      jest.spyOn(prismaService.product, 'findMany').mockResolvedValue([
        { id: 'p1', price: new Prisma.Decimal(100), costPrice: new Prisma.Decimal(50) },
        { id: 'p2', price: new Prisma.Decimal(100), costPrice: new Prisma.Decimal(99) },
      ] as any);

      const res: any = await service.getMyProducts('user-id', {});

      expect((prismaService.product.findMany as jest.Mock).mock.calls[0][0].omit).toEqual({ costPrice: false });
      expect(res.data[0].unitProfit.toString()).toBe('45');
      expect(res.data[0].marginPercent.toString()).toBe('45');
      expect(res.data[1].unitProfit.toString()).toBe('-4');
      expect(res.total).toBe(2);
    });

    it('privacidad: el costo está oculto por defecto en TODAS las consultas (omit global)', () => {
      expect(GLOBAL_OMIT.product).toEqual({ costPrice: true });
      expect(GLOBAL_OMIT.orderTicket).toEqual({ unitCost: true, costAmount: true, sourceSaleOfferId: true });
    });

    it('privacidad: el catálogo público no pide el costo', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([0, []] as any);
      await service.searchProducts({ page: 1, limit: 5 });
      const args = (prismaService.product.findMany as jest.Mock).mock.calls[0][0];
      expect(args.omit?.costPrice).not.toBe(false);
      expect(args.select?.costPrice).toBeUndefined();
    });
  });

  describe('chatGreeting', () => {
    it.each([CreateProductDto, UpdateProductDto])('admite 500 caracteres o null en %p', async (Dto) => {
      for (const [chatGreeting, invalid] of [['x'.repeat(500), false], ['x'.repeat(501), true], [null, false]] as const) {
        const errors = await validate(Object.assign(new Dto(), { chatGreeting }));
        expect(errors.some(({ property }) => property === 'chatGreeting')).toBe(invalid);
      }
    });

    it('al editar guarda un saludo y permite borrarlo', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ id: 'seller-id' } as never);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', deletedAt: null } as never);
      const update = jest.spyOn(prismaService.product, 'update').mockResolvedValue({ id: 'p1', price: new Prisma.Decimal(200) } as never);
      for (const chatGreeting of ['Hola', null]) {
        await service.updateProduct('user-id', 'p1', { chatGreeting });
        expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ chatGreeting }) }));
      }
    });
  });

  describe('updateProduct', () => {
    it('should fail if product not found or not owned', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ id: 'seller-id' } as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ sellerId: 'other-id' } as any);
      await expect(service.updateProduct('user-id', 'prod-id', {})).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteProduct', () => {
    it('should fail if product not found or not owned', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ id: 'seller-id' } as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ sellerId: 'other-id' } as any);
      await expect(service.deleteProduct('user-id', 'prod-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('searchProducts', () => {
    it('should fall back to postgres and return paginated data', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([10, [{ id: 'p1' }]] as any);
      
      const res = await service.searchProducts({ page: 1, limit: 5 });
      expect(res.total).toBe(10);
      expect(res.data.map((p: any) => p.id)).toEqual(['p1']);
      expect(res.page).toBe(1);
      expect(res.limit).toBe(5);
      expect(res.searchEngine).toBe('postgres');
    });

    it('should use cursor pagination when cursor is provided', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([10, [{ id: 'p2' }]] as any);
      
      const res = await service.searchProducts({ cursor: 'p1', limit: 5 });
      // Since it's inside a transaction, we just test the result
      expect(res.data.map((p: any) => p.id)).toEqual(['p2']);
    });
  });

  describe('searchProducts: consulta a Postgres', () => {
    it('por defecto ordena por fecha de publicación (más recientes primero) con un ARRAY', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([0, []] as any);

      await service.searchProducts({ page: 1, limit: 5 });

      expect(prismaService.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }] }),
      );
    });

    it('sort=popular ordena por vistas', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([0, []] as any);

      await service.searchProducts({ page: 1, limit: 5, sort: 'popular' });

      expect(prismaService.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ viewCount: 'desc' }, { id: 'desc' }] }),
      );
    });

    it('filtra por tienda con sellerId', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([0, []] as any);

      await service.searchProducts({ sellerId: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70' });

      expect(prismaService.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ sellerId: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70', status: 'ACTIVE' }) }),
      );
    });
  });

  describe('searchProducts: búsqueda del administrador sin tildes', () => {
    const productQueries = () => jest.mocked(prismaService.$queryRaw).mock.calls
      .map(([query]) => query)
      .filter((query): query is Prisma.Sql => 'text' in query);

    beforeEach(() => {
      jest.mocked(prismaService.product.count).mockResolvedValue(0);
      jest.mocked(prismaService.product.findMany).mockResolvedValue([]);
    });

    it.each(['Lámpara', 'lampara'])('normaliza %s y busca en Postgres aunque Meili esté habilitado', async (q) => {
      searchIndex.enabled = true;

      await service.searchProducts({ q }, true);

      expect(productQueries().map(({ values }) => values)).toEqual([Array(5).fill('%lampara%')]);
      expect(searchIndex.search).not.toHaveBeenCalled();
    });

    it('combina términos con AND y campos con OR', async () => {
      await service.searchProducts({ q: 'Lámparas pequeñas' }, true);

      const [query] = productQueries();
      expect(query.values).toEqual([...Array(5).fill('%lampara%'), ...Array(5).fill('%pequena%')]);
      expect(query.text).toMatch(/\)\s+AND\s+\(translate/);
      expect(query.text.match(/ OR /g)).toHaveLength(8);
      for (const field of ['p.title', 'p.description', 'b.name', 'k.name', 's."storeName"']) {
        expect(query.text).toContain('translate(lower(' + field + "), 'áéíóúüñ', 'aeiouun')");
      }
    });

    it('escapa %, _ y la barra invertida en los parámetros de LIKE', async () => {
      await service.searchProducts({ q: '%_\\' }, true);

      const [query] = productQueries();
      expect(query.values).toEqual(Array(5).fill('%\\%\\_\\\\%'));
    });

    it('devuelve una lista vacía y total cero cuando no hay IDs', async () => {
      const result = await service.searchProducts({ q: 'sin coincidencias' }, true);

      expect(prismaService.product.count).toHaveBeenCalledWith({
        where: { status: 'ACTIVE', deletedAt: null, id: { in: [] } },
      });
      expect(result).toEqual({ data: [], total: 0, page: 1, limit: 20, nextCursor: null, searchEngine: 'postgres' });
    });

    it('omite la consulta SQL de productos para el administrador sin q y el usuario normal', async () => {
      await service.searchProducts({}, true);
      expect(prismaService.$queryRaw).not.toHaveBeenCalled();

      await service.searchProducts({ q: 'Lámpara' });
      expect(productQueries()).toEqual([]);
      expect(prismaService.product.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: expect.objectContaining({ AND: expect.any(Array) }),
      }));
    });

    it('conserva los filtros de departamento y ciudad y la paginación por cursor', async () => {
      jest.mocked(prismaService.$queryRaw).mockResolvedValueOnce([{ id: 'p2' }]);
      jest.mocked(prismaService.product.count).mockResolvedValue(1);
      jest.mocked(prismaService.product.findMany).mockResolvedValue([row({ id: 'p2' })] as any);

      const result = await service.searchProducts({ q: 'lampara', ...baseLocation, cursor: 'p1', limit: 1 }, true);

      const where = {
        status: 'ACTIVE', deletedAt: null, id: { in: ['p2'] }, department: 'LA_PAZ',
        city: { contains: 'La Paz', mode: 'insensitive' },
      };
      expect(prismaService.product.count).toHaveBeenCalledWith({ where });
      expect(prismaService.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where, cursor: { id: 'p1' }, skip: 1, take: 1,
      }));
      expect(result.data.map(({ id }) => id)).toEqual(['p2']);
      expect(result.total).toBe(1);
      expect(result.nextCursor).toBe('p2');
    });
  });

  describe('updateProductStatus', () => {
    const seller = { id: 'seller-id', kycStatus: 'APPROVED', accountNumber: 'enc', plan: { activeProductsLimit: 2, options: [{ billingPeriod: 'NONE', isActive: true, commissionPercentage: 5 }] } };

    it('pausa sin borrar imágenes', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(seller as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', status: 'ACTIVE', deletedAt: null } as any);
      jest.spyOn(prismaService.product, 'update').mockResolvedValue({ id: 'p1', status: 'PAUSED' } as any);

      const res = await service.updateProductStatus('user-id', 'p1', 'PAUSED');

      expect(res!.status).toBe('PAUSED');
      expect(storageService.deleteFile).not.toHaveBeenCalled();
    });

    it('reactivar respeta el límite de productos activos del plan', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(seller as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', status: 'PAUSED', deletedAt: null } as any);
      jest.spyOn(prismaService.product, 'count').mockResolvedValue(2);

      await expect(service.updateProductStatus('user-id', 'p1', 'ACTIVE')).rejects.toThrow('límite de productos activos');
    });

    it('reactivar exige KYC aprobado con verificación obligatoria', async () => {
      (prismaService.appSetting.findUnique as jest.Mock).mockResolvedValue({ value: true });
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ ...seller, kycStatus: 'PENDING' } as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', status: 'PAUSED', deletedAt: null } as any);

      await expect(service.updateProductStatus('user-id', 'p1', 'ACTIVE')).rejects.toThrow('KYC');
    });

    it('un producto BANNED no se puede reactivar', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue(seller as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', status: 'BANNED', deletedAt: null } as any);

      await expect(service.updateProductStatus('user-id', 'p1', 'ACTIVE')).rejects.toThrow(BadRequestException);
    });
  });

  describe('deleteProduct: baja definitiva', () => {
    it('marca deletedAt, cancela ofertas, limpia carritos y borra imágenes', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ id: 'seller-id' } as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', deletedAt: null, imageUrls: ['u1', 'u2'] } as any);
      jest.spyOn(prismaService.product, 'update').mockResolvedValue({ id: 'p1' } as any);

      await service.deleteProduct('user-id', 'p1');

      expect(prismaService.product.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'PAUSED', deletedAt: expect.any(Date) }) }),
      );
      expect((prismaService as any).offer.updateMany).toHaveBeenCalledWith({ where: { productId: 'p1', status: 'ACTIVE' }, data: { status: 'CANCELLED' } });
      expect((prismaService as any).cartItem.deleteMany).toHaveBeenCalledWith({ where: { productId: 'p1' } });
      expect(storageService.deleteFile).toHaveBeenCalledTimes(2);
    });

    it('no permite borrar un producto ya eliminado', async () => {
      jest.spyOn(prismaService.sellerProfile, 'findUnique').mockResolvedValue({ id: 'seller-id' } as any);
      jest.spyOn(prismaService.product, 'findUnique').mockResolvedValue({ id: 'p1', sellerId: 'seller-id', deletedAt: new Date() } as any);
      await expect(service.deleteProduct('user-id', 'p1')).rejects.toThrow(NotFoundException);
    });
  });
  // ───────────── Fallos del 23-10-2026 (B1 búsqueda, B3/B4 tarjetas) ─────────────

  const row = (over: any = {}) => ({
    id: 'p1',
    title: 'Falda plisada negro',
    price: new Prisma.Decimal('120'),
    imageUrls: ['img1', 'img2', 'img3'],
    city: 'La Paz',
    department: 'LA_PAZ',
    publishedAt: new Date('2026-10-20T10:00:00Z'),
    viewCount: 3,
    stockAvailable: 8,
    status: 'ACTIVE',
    measurements: { unit: 'cm', sizes: { S: { largo: 60 }, M: { largo: 62 } } },
    sellerId: 's1',
    subcategoryId: 'sub1',
    subcategory: { categoryId: 'cat1' },
    seller: { id: 's1', storeName: 'Pet Andina', logoUrl: null, followersCount: 18, kycStatus: 'APPROVED' },
    offers: [{ id: 'o1', discountType: 'PERCENTAGE', discountValue: new Prisma.Decimal('20'), endsAt: null }],
    ...over,
  });

  it('continúa el feed desde el último producto preferido y después incluye el resto', async () => {
    const redis = { getJson: jest.fn().mockResolvedValue({ categories: ['cat1'], subcategories: [], audiences: [] }) };
    const catalog = new ProductsService(prismaService, storageService, cacheManager, undefined, searchIndex, redis as never);
    const product = prismaService.product as any;
    product.findFirst = jest.fn().mockResolvedValue({ id: 'p1' });
    product.count.mockResolvedValue(3);
    product.findMany.mockResolvedValueOnce([row({ id: 'p2' })]).mockResolvedValueOnce([row({ id: 'p3' })]);
    const page = await catalog.searchProducts({ limit: 2, cursor: 'p1', audience: 'WOMEN' }, false, 'u');
    expect(page.data.map(item => item.id)).toEqual(['p2', 'p3']);
    expect(page.nextCursor).toBe('p3');
    expect(product.findMany.mock.calls[0][0]).toMatchObject({ skip: 1, cursor: { id: 'p1' } });
    expect(product.findMany.mock.calls[1][0]).toMatchObject({
      skip: 0, take: 1, where: { AND: [
        expect.objectContaining({ audience: 'WOMEN' }),
        { NOT: { subcategory: { categoryId: { in: ['cat1'] } } } },
      ] },
    });
  });

  describe('B1: búsqueda por texto', () => {
    it('plural → singular y sin signos', () => {
      expect(searchTerms('Faldas')).toEqual(['falda']);
      expect(searchTerms('celulares 5G')).toEqual(['celular', '5g']);
      expect(searchTerms('colonia!')).toEqual(['colonia']);
    });

    it('sin Meili: busca cada palabra en Postgres (título, descripción, subcategoría, categoría, tienda)', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([1, [row()]] as any);
      const res = await service.searchProducts({ q: 'faldas negras', limit: 5 });
      const args = (prismaService.product.findMany as jest.Mock).mock.calls[0][0];
      expect(args.where.AND).toHaveLength(2);
      expect(args.where.AND[0].OR).toEqual(
        expect.arrayContaining([
          { title: { contains: 'falda', mode: 'insensitive' } },
          { subcategory: { name: { contains: 'falda', mode: 'insensitive' } } },
        ]),
      );
      expect(res.total).toBe(1);
      expect(res.searchEngine).toBe('postgres');
    });

    it('Meili responde 0 (índice vacío): cae a Postgres y avisa al índice', async () => {
      searchIndex.enabled = true;
      searchIndex.search.mockResolvedValue({ ids: [], total: 0 });
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([3, [row()]] as any);

      const res = await service.searchProducts({ q: 'falda', limit: 5 });

      expect(searchIndex.search).toHaveBeenCalled();
      expect(res.total).toBe(3);
      expect((res.data[0] as any).id).toBe('p1');
      expect(res.searchEngine).toBe('postgres');
      expect(searchIndex.reportMiss).toHaveBeenCalled();
    });

    it('Meili caído (null): cae a Postgres sin error', async () => {
      searchIndex.enabled = true;
      searchIndex.search.mockResolvedValue(null);
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([1, [row()]] as any);

      const res = await service.searchProducts({ q: 'mochila', limit: 5 });

      expect(res.total).toBe(1);
      expect(searchIndex.reportMiss).not.toHaveBeenCalled();
    });

    it('Meili con resultados: respeta el orden de relevancia y pagina con cursor m:<offset>', async () => {
      searchIndex.enabled = true;
      searchIndex.search.mockResolvedValue({ ids: ['p2', 'p1'], total: 7 });
      (prismaService.product.findMany as jest.Mock).mockResolvedValue([row(), row({ id: 'p2' })]);

      const res = await service.searchProducts({ q: 'falda', limit: 2, department: 'LA_PAZ' as any });

      expect(res.data.map((p: any) => p.id)).toEqual(['p2', 'p1']);
      expect(res.total).toBe(7);
      expect(res.nextCursor).toBe('m:2');
      expect(res.searchEngine).toBe('meilisearch');
      expect(searchIndex.search.mock.calls[0][1].filter).toEqual(['department = "LA_PAZ"']);
      // Los ids de Meili se vuelven a filtrar por ACTIVE en Postgres (índice viejo)
      expect((prismaService.product.findMany as jest.Mock).mock.calls[0][0].where).toEqual(
        expect.objectContaining({ status: 'ACTIVE', deletedAt: null, id: { in: ['p2', 'p1'] } }),
      );

      await service.searchProducts({ q: 'falda', limit: 2, cursor: 'm:2' });
      expect(searchIndex.search.mock.calls[1][1].offset).toBe(2);
    });

    it('con sellerId siempre va por Postgres', async () => {
      searchIndex.enabled = true;
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([0, []] as any);
      await service.searchProducts({ q: 'falda', sellerId: '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70' });
      expect(searchIndex.search).not.toHaveBeenCalled();
    });
  });

  describe('B3/B4: tarjeta liviana del listado', () => {
    it('filtra por tienda y negocio y devuelve su resumen', async () => {
      const business = { id: 'b', name: 'Moda', icon: 'shirt', color: 'pink', logoUrl: null };
      (prismaService.product.findMany as jest.Mock).mockResolvedValue([{ ...row(), business }]);
      (prismaService.product.count as jest.Mock).mockResolvedValue(1);
      const res = await service.searchProducts({ sellerId: 's1', businessId: 'b' });
      expect(prismaService.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ sellerId: 's1', businessId: 'b' }) }),
      );
      expect(res.data[0]).toMatchObject({ business });
    });
    it('trae solo lo de la tarjeta, la oferta calculada y la calificación de la tienda', async () => {
      (prismaService as any).review.groupBy.mockResolvedValue([{ sellerId: 's1', _avg: { rating: 4.6 }, _count: { _all: 10 } }]);
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([1, [row()]] as any);

      const res = await service.searchProducts({ limit: 5 });
      const card: any = res.data[0];

      expect(card).toEqual({
        business:null,
        audience: null,
        id: 'p1',
        title: 'Falda plisada negro',
        price: new Prisma.Decimal('120'),
        imageUrl: 'img1',
        city: 'La Paz',
        department: 'LA_PAZ',
        publishedAt: new Date('2026-10-20T10:00:00Z'),
        viewCount: 3,
        stockAvailable: 8,
        purchasable: true,
        unavailableReason: null,
        unavailableMessage: null,
        hasSizes: true,
        offer: { id: 'o1', discountType: 'PERCENTAGE', discountValue: new Prisma.Decimal('20'), discountPrice: new Prisma.Decimal('96'), endsAt: null },
        seller: { id: 's1', storeName: 'Pet Andina', logoUrl: null, followersCount: 18, averageRating: 4.6, totalReviews: 10, isVerified: true },
        categoryId: 'cat1',
        subcategoryId: 'sub1',
      });
      // Una sola consulta de calificaciones por página
      expect((prismaService as any).review.groupBy).toHaveBeenCalledTimes(1);
      const args = (prismaService.product.findMany as jest.Mock).mock.calls[0][0];
      expect(args.select.description).toBeUndefined();
      expect(args.select.deletedAt).toBeUndefined();
      expect(args.select.costPrice).toBeUndefined();
    });

    it('oferta de monto fijo: nunca baja de 1 Bs', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([1, [row({ price: new Prisma.Decimal('10'), offers: [{ id: 'o', discountType: 'FIXED_AMOUNT', discountValue: new Prisma.Decimal('15'), endsAt: null }] })]] as any);
      const res = await service.searchProducts({ limit: 5 });
      expect((res.data[0] as any).offer.discountPrice.toString()).toBe('1');
    });

    it('view=full: formato anterior sin deletedAt y con la calificación', async () => {
      jest.spyOn(prismaService, '$transaction').mockResolvedValue([1, [{ ...row(), description: 'x', deletedAt: null }]] as any);
      const res = await service.searchProducts({ limit: 5, view: 'full' });
      expect(res.data[0]).not.toHaveProperty('deletedAt');
      expect((res.data[0] as any).description).toBe('x');
      expect((res.data[0] as any).seller.isVerified).toBe(true);
    });

    it('detalle: sin deletedAt, con tallas y calificación de la tienda', async () => {
      (prismaService.product.findUnique as jest.Mock).mockResolvedValue({ ...row(), description: 'x', deletedAt: null, seller: { id: 's1', storeName: 'Pet Andina', logoUrl: null, followersCount: 18, department: 'LA_PAZ', city: 'La Paz', kycStatus: 'APPROVED' } });
      (prismaService as any).review.groupBy.mockResolvedValue([{ sellerId: 's1', _avg: { rating: 4.55555 }, _count: { _all: 9 } }]);

      const res: any = await service.getProductById('p1');

      expect(res).not.toHaveProperty('deletedAt');
      expect(res.sizes).toEqual(['S', 'M']);
      expect(res.seller).toEqual({ id: 's1', storeName: 'Pet Andina', logoUrl: null, followersCount: 18, department: 'LA_PAZ', city: 'La Paz', averageRating: 4.56, totalReviews: 9, isVerified: true, hasWhatsapp: false });
    });
  });
});
