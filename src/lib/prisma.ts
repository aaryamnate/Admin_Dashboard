import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

const cached = globalForPrisma.prisma
const hasLatestModels =
  cached && typeof (cached as unknown as Record<string, unknown>).pendingOnboarding !== 'undefined'

export const prisma = hasLatestModels
  ? cached!
  : new PrismaClient({
      log:
        process.env.NODE_ENV === 'development'
          ? ['query', 'error', 'warn']
          : ['error'],
    })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export default prisma
