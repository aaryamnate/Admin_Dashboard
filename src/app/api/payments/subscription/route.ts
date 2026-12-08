import prisma from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { ensureLandingDefaults } from '@/lib/landing-data'
import { errorResponse, successResponse } from '@/lib/api-response'

// GET /api/payments/subscription — Fetch current gym subscription, payment history, and available plans
export async function GET() {
  try {
    const session = await getSession()
    if (!session) {
      return errorResponse('Authentication required', 401)
    }

    await ensureLandingDefaults()

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      include: {
        gym: true,
        ownedGyms: true,
      },
    })

    if (!user) {
      return errorResponse('User not found', 404)
    }

    let activeGym = user.ownedGyms[0] || user.gym || null

    if (
      activeGym &&
      activeGym.subscriptionStatus === 'ACTIVE' &&
      activeGym.subscriptionExpiryDate &&
      activeGym.subscriptionExpiryDate.getTime() < Date.now()
    ) {
      activeGym = await prisma.gym.update({
        where: { id: activeGym.id },
        data: { subscriptionStatus: 'EXPIRED' },
      })
    }

    const [payments, planRows] = await Promise.all([
      activeGym
        ? prisma.subscriptionPayment.findMany({
            where: { gymId: activeGym.id },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      prisma.subscriptionPlan.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
    ])

    const plans = planRows.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      tagline: p.tagline,
      monthlyPrice: p.monthlyPrice,
      annualPrice: p.annualPrice,
      popular: p.popular,
      features: (() => {
        try {
          return JSON.parse(p.featuresJson)
        } catch {
          return []
        }
      })(),
    }))

    return successResponse({
      gym: activeGym
        ? {
            id: activeGym.id,
            name: activeGym.name,
            plan: activeGym.plan,
            status: activeGym.status,
            subscriptionStatus: activeGym.subscriptionStatus,
            razorpaySubscriptionId: activeGym.razorpaySubscriptionId,
            subscriptionStartDate: activeGym.subscriptionStartDate,
            subscriptionExpiryDate: activeGym.subscriptionExpiryDate,
          }
        : null,
      payments,
      plans,
    })
  } catch (error) {
    console.error('GET /api/payments/subscription error:', error)
    return errorResponse('Failed to load subscription details', 500)
  }
}
