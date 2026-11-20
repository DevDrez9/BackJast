import { Test, TestingModule } from '@nestjs/testing';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

describe('SupportController', () => {
  let controller: SupportController;
  let service: SupportService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SupportController],
      providers: [
        {
          provide: SupportService,
          useValue: {
            createTicket: jest.fn(),
            getTickets: jest.fn(),
            resolveTicket: jest.fn(),
            getAdminStats: jest.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<SupportController>(SupportController);
    service = module.get<SupportService>(SupportService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should call createTicket on service', () => {
    controller.createTicket({ entityType: 'ORDER' } as any, { userId: 'user1' });
    expect(service.createTicket).toHaveBeenCalledWith({ entityType: 'ORDER' }, 'user1');
  });

  it('getAllTickets (ADMIN) pasa los filtros sin restringir por creador y con los datos relacionados', () => {
    controller.getAllTickets({ status: 'OPEN' } as any);
    expect(service.getTickets).toHaveBeenCalledWith({ status: 'OPEN' }, undefined, true);
  });

  it('getMyTickets filtra por el usuario autenticado', () => {
    controller.getMyTickets({ userId: 'u1' }, {} as any);
    expect(service.getTickets).toHaveBeenCalledWith({}, 'u1');
  });

  it('should call resolveTicket on service, incluyendo las nuevas acciones REMOVE_REVIEW/DISMISS', () => {
    controller.resolveTicket('ticket1', { resolutionAction: 'REMOVE_REVIEW' as any }, { userId: 'admin1' });
    expect(service.resolveTicket).toHaveBeenCalledWith('ticket1', 'admin1', { resolutionAction: 'REMOVE_REVIEW' });

    controller.resolveTicket('ticket2', { resolutionAction: 'DISMISS' as any }, { userId: 'admin1' });
    expect(service.resolveTicket).toHaveBeenCalledWith('ticket2', 'admin1', { resolutionAction: 'DISMISS' });
  });

  it('should call getAdminStats on service', () => {
    controller.getAdminStats();
    expect(service.getAdminStats).toHaveBeenCalled();
  });
});
