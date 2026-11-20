import { PrismaClient } from '@prisma/client';
import { encryptDeterministic } from './src/utils/encryption.util';

const prisma = new PrismaClient();

async function main() {
  console.log('Iniciando migración de datos bancarios...');
  
  const sellers = await prisma.sellerProfile.findMany({
    where: {
      OR: [
        { accountNumber: { not: null } },
        { bankCode: { not: null } }
      ]
    }
  });

  let migrated = 0;

  for (const seller of sellers) {
    // Si la longitud es larga, probablemente ya está cifrado (hex string), pero para estar seguros:
    // Un cifrado AES-256-CBC en hex suele tener > 32 caracteres. Un número de cuenta normal tiene ~10-20.
    const isEncrypted = (str: string) => str && str.length > 30;

    const dataToUpdate: any = {};
    
    if (seller.accountNumber && !isEncrypted(seller.accountNumber)) {
      dataToUpdate.accountNumber = encryptDeterministic(seller.accountNumber);
    }
    
    if (seller.bankCode && !isEncrypted(seller.bankCode)) {
      dataToUpdate.bankCode = encryptDeterministic(seller.bankCode);
    }

    if (Object.keys(dataToUpdate).length > 0) {
      await prisma.sellerProfile.update({
        where: { id: seller.id },
        data: dataToUpdate
      });
      migrated++;
      console.log(`Perfil actualizado: ${seller.id}`);
    }
  }

  console.log(`Migración completada. Se cifraron los datos de ${migrated} vendedores.`);
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
