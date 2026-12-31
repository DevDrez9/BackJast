import { Test, TestingModule } from '@nestjs/testing';
import { StoresController } from './stores.controller';
import { StoresService } from './stores.service';
import { EarningsService } from './earnings.service';
import { ThrottlerModule } from '@nestjs/throttler';

describe('StoresController', () => {
  let controller: StoresController;
  let service: StoresService;

  const mockStoresService = {
    updateBankDetails: jest.fn(),
    getBankDetails: jest.fn(),
    getCatalog: jest.fn(),
  };
  const mockEarningsService = { getEarnings: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 300, ttl: 60000 }])],
      controllers: [StoresController],
      providers: [
        {
          provide: StoresService,
          useValue: mockStoresService,
        },
        { provide: EarningsService, useValue: mockEarningsService },
      ],
    }).compile();

    controller = module.get<StoresController>(StoresController);
    service = module.get<StoresService>(StoresService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('GET /stores/me/earnings llama al resumen de ingresos del dueño', async () => {
    const query: any = { from: '2026-10-01', groupBy: 'month' };
    await controller.getEarnings({ userId: 'u1' }, query);
    expect(mockEarningsService.getEarnings).toHaveBeenCalledWith('u1', query);
  });

  it('should call updateBankDetails', async () => {
    const dto: any = { bankName: 'Bank' };
    await controller.updateBankDetails({ userId: 'u1' }, dto);
    expect(service.updateBankDetails).toHaveBeenCalledWith('u1', dto);
  });

  it('should call getBankDetails', async () => {
    await controller.getBankDetails({ userId: 'u1' });
    expect(service.getBankDetails).toHaveBeenCalledWith('u1');
  });

  it('should call getCatalog', async () => {
    await controller.getCatalog('seller1', { groupBy: 'day' });
    expect(service.getCatalog).toHaveBeenCalledWith('seller1', { groupBy: 'day' }, undefined);
  });
});
