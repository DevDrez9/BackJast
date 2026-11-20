import { ApiProperty } from '@nestjs/swagger';
import { AccountStatus, KycStatus } from '@prisma/client';

/**
 * Bodies de endpoints que leen campos sueltos con @Body('campo') en vez de un
 * DTO. Estas clases existen SOLO para documentarlos en Swagger: no validan
 * nada (la validación real es la que hace cada controller).
 */

export class KycUploadBody {
  @ApiProperty({ type: 'string', format: 'binary', description: 'Foto del carnet (máx. 5 MB)' })
  file: any;
  @ApiProperty({ example: '1234567', description: 'Número de CI que debe leerse en la foto' })
  ci: string;
}

export class UploadSingleBody {
  @ApiProperty({ type: 'string', format: 'binary', description: 'Archivo (máx. 5 MB)' })
  file: any;
  @ApiProperty({ enum: ['products', 'profiles', 'chat', 'documents', 'categories'], example: 'products' })
  context: string;
}

export class UploadMultipleBody {
  @ApiProperty({ type: 'array', items: { type: 'string', format: 'binary' }, description: 'Hasta 5 archivos, máx. 5 MB cada uno. Campo repetido "files"' })
  files: any[];
  @ApiProperty({ enum: ['products', 'profiles', 'chat', 'documents', 'categories'], example: 'products' })
  context: string;
}

export class AdminKycStatusBody {
  @ApiProperty({ enum: KycStatus, example: 'APPROVED' })
  status: KycStatus;
}


export class AdminUserStatusBody {
  @ApiProperty({ enum: AccountStatus, example: 'BANNED', description: 'Cualquier valor distinto de ACTIVE bloquea el acceso (401) en ≤ 60 s' })
  status: AccountStatus;
}

export class AdminResolveDisputeBody {
  @ApiProperty({ enum: ['REFUND_BUYER', 'RELEASE_TO_SELLER'], example: 'RELEASE_TO_SELLER' })
  action: 'REFUND_BUYER' | 'RELEASE_TO_SELLER';
}

