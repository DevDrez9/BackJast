import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AccessStatsService } from '../analytics/access-stats.service';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ApiEndpoint } from '../swagger/api-endpoint.decorator';
import { AdminDailyUsersQueryDto } from './dto/admin-daily-users.dto';

@ApiTags('Admin Panel')
@Controller('admin/stats')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminStatsController {
  constructor(private readonly accessStats: AccessStatsService) {}

  @Get('daily-users')
  @Header('Cache-Control', 'no-store')
  @ApiEndpoint({
    summary: 'Consultar accesos diarios y cuentas nuevas',
    description: 'Días calendario de Bolivia, del más antiguo a hoy. Los accesos previos al inicio del seguimiento son null.',
    auth: ['ADMIN'],
    validation: true,
  })
  @ApiOkResponse({
    description: 'Resumen y serie diaria de accesos y cuentas nuevas.',
    example: {
      timezone: 'America/La_Paz',
      trackingSince: '2026-12-26',
      summary: {
        today: 120, yesterday: null, last7Days: 120, last30Days: 120,
        todayBuyers: 90, todaySellers: 30, todayGuests: 45, todayNewAccounts: 12,
      },
      days: [{ day: '2026-12-26', users: 120, buyers: 90, sellers: 30, guests: 45, newAccounts: 12 }],
    },
  })
  dailyUsers(@Query() query: AdminDailyUsersQueryDto) {
    return this.accessStats.dailyUsers(Number(query.days ?? '30'));
  }
}
