import { PrismaClient } from '@prisma/client';

const createClient = () =>
  new PrismaClient({
    log: process.env.PRISMA_LOG_QUERIES ? ['query', 'error', 'warn'] : ['error', 'warn'],
    // A password hash must never leave the server, and `include: { user: true }`
    // used to send it in several API responses. It is now absent from every
    // query unless one asks for it with `omit: { password: false }`.
    omit: { user: { password: true } },
  });

const globalForPrisma = globalThis as unknown as {
  prisma: ReturnType<typeof createClient> | undefined;
};

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
