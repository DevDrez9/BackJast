import { VideoCleanupModule } from '../videos/video-media';
import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { AddressesService } from './addresses/addresses.service';
import { AddressesController } from './addresses/addresses.controller';
import { FavoritesService } from './favorites/favorites.service';
import { FavoritesController } from './favorites/favorites.controller';
import { DevicesService } from './devices/devices.service';
import { DevicesController } from './devices/devices.controller';

@Module({
  imports: [VideoCleanupModule],
  providers: [UsersService, AddressesService, FavoritesService, DevicesService],
  exports: [UsersService, AddressesService, FavoritesService, DevicesService],
  // Controladores de /users/me/* primero: no deben chocar con rutas ':id' de UsersController
  controllers: [AddressesController, FavoritesController, DevicesController, UsersController],
})
export class UsersModule {}
