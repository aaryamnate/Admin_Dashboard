import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { ensureLandingDefaults } from '@/lib/landing-data'
import { cleanupExpiredPendingOnboardings, resolvePendingOnboarding } from '@/lib/pending-onboarding'
import { errorResponse, successResponse } from '@/lib/api-response'

// GET /api/onboarding/session — Load plans and current PendingOnboarding state
export async function GET(request: NextRequest) {
  try {
    await cleanupExpiredPendingOnboardings()
    await ensureLandingDefaults()

    const sessionParam = request.nextUrl.searchParams.get('session')
    const [planRows, pending] = await Promise.all([
      prisma.subscriptionPlan.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      resolvePendingOnboarding(request, sessionParam),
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
          return JSON.parse(p.featuresJson) as string[]
        } catch {
          return []
        }
      })(),
    }))

    if (!pending) {
      return successResponse({ plans, pending: null })
    }

    const isExpired = pending.expiresAt.getTime() < Date.now() && pending.paymentStatus !== 'PAID'
    const paidPayment = pending.payments.find((p) => p.status === 'PAID') || null

    return successResponse({
      plans,
      pending: isExpired
        ? null
        : {
            id: pending.id,
            planCode: pending.planCode,
            billingCycle: pending.billingCycle,
            gymName: pending.gymName,
            ownerName: pending.ownerName,
            email: pending.email,
            phone: pending.phone,
            phoneCountry: pending.phoneCountry,
            address: pending.address,
            city: pending.city,
            state: pending.state,
            pincode: pending.pincode,
            estimatedMembers: pending.estimatedMembers,
            isEmailVerified: pending.isEmailVerified,
            status: pending.status,
            paymentStatus: pending.paymentStatus,
            completed: Boolean(pending.createdUserId && pending.createdGymId),
            paidPayment: paidPayment
              ? {
                  id: paidPayment.id,
                  planName: paidPayment.planName,
                  billingCycle: paidPayment.billingCycle,
                  amount: paidPayment.amount,
                  razorpayPaymentId: paidPayment.razorpayPaymentId,
                  razorpaySubscriptionId: paidPayment.razorpaySubscriptionId,
                  subscriptionExpiryDate: paidPayment.subscriptionExpiryDate,
                }
              : null,
            expiresAt: pending.expiresAt,
          },
    })
  } catch (error) {
    console.error('GET /api/onboarding/session error:', error)
    return errorResponse('Failed to load onboarding session', 500)
  }
}
