import { IsString, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateBankDetailsDto {
  @ApiProperty({ example: 'Banco Nacional de Bolivia' })
  @IsString()
  @IsNotEmpty()
  bankName: string;

  @ApiProperty({ example: '1000123456789', description: 'Se guarda cifrado' })
  @IsString()
  @IsNotEmpty()
  bankAccount: string;

  @ApiProperty({ example: '1001', description: 'Código del banco para la transferencia. Se guarda cifrado' })
  @IsString()
  @IsNotEmpty()
  bankCode: string;

  @ApiProperty({ example: '1000123456789', description: 'Cuenta destino de los payouts. Obligatoria antes de publicar productos. Se guarda cifrada' })
  @IsString()
  @IsNotEmpty()
  accountNumber: string;
}
