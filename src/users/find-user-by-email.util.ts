import type { PrismaService } from '../prisma/prisma.service';

export async function findUserByEmail(prisma: PrismaService, input: string) {
  const email = input.trim().toLowerCase();
  const exact = await prisma.user.findUnique({ where: { email } });
  return exact ?? prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
}
