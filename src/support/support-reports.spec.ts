import { validate } from 'class-validator';
import { Prisma } from '@prisma/client';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { ListTicketsQueryDto } from './dto/list-tickets.dto';
import { SupportService } from './support.service';

describe('Reportes de contenido', () => {
  const targets = [['USER', 'user'], ['PRODUCT', 'product'], ['LIVE', 'live']] as const;
  const dto = { relatedEntityId: 'target', reason: 'SPAM: enlaces engañosos' };
  const prisma = {
    user: { findUnique: jest.fn() },
    product: { findUnique: jest.fn() },
    live: { findUnique: jest.fn() },
    supportTicket: { findFirst: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  };
  const notifications = { createNotification: jest.fn() };
  const service = new SupportService(prisma as never, null!, null!, null!, notifications as never, null!, null!);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
  });

  it.each(targets)('crea un reporte %s y permite filtrar por tipo', async (entityType, table) => {
    const input = Object.assign(new CreateTicketDto(), { ...dto, entityType });
    expect(await validate(input)).toEqual([]);
    expect(await validate(Object.assign(new ListTicketsQueryDto(), { entityType }))).toEqual([]);
    prisma[table].findUnique.mockResolvedValue({ id: dto.relatedEntityId });
    prisma.supportTicket.create.mockImplementation(({ data }) => ({ id: 'ticket', status: 'OPEN', ...data }));

    await expect(service.createTicket(input, 'reporter')).resolves.toMatchObject({ ...dto, entityType, status: 'OPEN' });
    expect(prisma.supportTicket.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { entityType, relatedEntityId: dto.relatedEntityId, creatorId: 'reporter', status: { in: ['OPEN', 'IN_PROGRESS'] }, deletedAt: null },
    }));
  });

  it.each(targets)('rechaza un reporte %s duplicado', async (entityType, table) => {
    prisma[table].findUnique.mockResolvedValue({ id: dto.relatedEntityId });
    prisma.supportTicket.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(service.createTicket({ ...dto, entityType }, 'reporter')).rejects.toMatchObject({
      status: 400, message: 'Ya reportaste esto; soporte lo está revisando',
    });
    expect(prisma.supportTicket.create).not.toHaveBeenCalled();
  });

  it.each(targets)('responde 404 cuando falta la entidad %s', async (entityType, table) => {
    prisma[table].findUnique.mockResolvedValue(null);
    await expect(service.createTicket({ ...dto, entityType }, 'reporter')).rejects.toMatchObject({ status: 404 });
  });

  it('rechaza un autorreporte', async () => {
    await expect(service.createTicket({ ...dto, entityType: 'USER' }, dto.relatedEntityId)).rejects.toMatchObject({ status: 400 });
    expect(prisma.supportTicket.create).not.toHaveBeenCalled();
  });

  it('rechaza un motivo vacío o fuera de las categorías', async () => {
    await expect(service.createTicket({ ...dto, entityType: 'LIVE', reason: ' ' }, 'reporter')).rejects.toMatchObject({ status: 400 });
  });

  it('reintenta un conflicto concurrente y devuelve el error de duplicado', async () => {
    prisma.$transaction.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Conflicto', {
      code: 'P2034', clientVersion: 'test',
    }));
    prisma.live.findUnique.mockResolvedValue({ id: dto.relatedEntityId });
    prisma.supportTicket.findFirst.mockResolvedValue({ id: 'existing' });
    await expect(service.createTicket({ ...dto, entityType: 'LIVE' }, 'reporter')).rejects.toMatchObject({
      status: 400, message: 'Ya reportaste esto; soporte lo está revisando',
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
});
