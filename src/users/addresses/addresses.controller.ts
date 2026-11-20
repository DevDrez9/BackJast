import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApiEndpoint, BuyerAddressEntity, MessageResponseDto } from '../../swagger';
import { AddressesService } from './addresses.service';
import { CreateAddressDto, UpdateAddressDto } from './address.dto';

@ApiTags('Users - Direcciones')
@Controller('users/me/addresses')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.BUYER)
export class AddressesController {
  constructor(private readonly service: AddressesService) {}

  @Get()
  @ApiEndpoint({ summary: 'Mis direcciones de entrega', auth: ['BUYER'] })
  @ApiOkResponse({ type: [BuyerAddressEntity] })
  list(@CurrentUser() user: any) {
    return this.service.list(user.userId);
  }

  @Post()
  @ApiEndpoint({ summary: 'Agregar dirección de entrega', auth: ['BUYER'], validation: true, errors: { 400: 'Máximo 10 direcciones guardadas' } })
  @ApiCreatedResponse({ type: BuyerAddressEntity })
  create(@CurrentUser() user: any, @Body() dto: CreateAddressDto) {
    return this.service.create(user.userId, dto);
  }

  @Patch(':id')
  @ApiEndpoint({ summary: 'Editar dirección', auth: ['BUYER'], validation: true, errors: { 404: 'Dirección no encontrada' } })
  @ApiOkResponse({ type: BuyerAddressEntity })
  update(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: UpdateAddressDto) {
    return this.service.update(user.userId, id, dto);
  }

  @Delete(':id')
  @ApiEndpoint({ summary: 'Eliminar dirección', auth: ['BUYER'], errors: { 404: 'Dirección no encontrada' } })
  @ApiOkResponse({ type: MessageResponseDto, example: { message: 'Dirección eliminada' } })
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.remove(user.userId, id);
  }
}
