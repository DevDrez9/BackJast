import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let controller: UsersController;
  let usersService: Partial<UsersService>;

  beforeEach(async () => {
    usersService = {
      exportUserData: jest.fn().mockResolvedValue({ id: '1', email: 'test' }),
      deleteAccount: jest.fn().mockResolvedValue({ status: 'BANNED' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    controller = module.get<UsersController>(UsersController);
  });

  it('should export user data', async () => {
    const res = await controller.exportData({ userId: '1' });
    expect(res).toEqual({ id: '1', email: 'test' });
    expect(usersService.exportUserData).toHaveBeenCalledWith('1');
  });

  it('should delete account', async () => {
    const res = await controller.deleteAccount({ userId: '1' });
    expect(res).toEqual({ status: 'BANNED' });
    expect(usersService.deleteAccount).toHaveBeenCalledWith('1');
  });
});
