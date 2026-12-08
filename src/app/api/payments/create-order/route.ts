import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { ensureLandingDefaults } from '@/lib/landing-data'
import {
  createRazorpayOrder,
  createRazorpayPlan,
  createRazorpaySubscription,
  getRazorpayConfig,
} from '@/lib/razorpay'
import { createPaymentOrderSchema } from '@/lib/validators/payment'
import { normalizePlanCode } from '@/lib/subscription'
import { errorResponse, successResponse } from '@/lib/api-response'

// POST /api/payments/create-order — Initialize a Razorpay Subscription (recurring) or Order (one-time)
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session) {
      return errorResponse('Authentication required. Please sign in to subscribe.', 401)
    }

    const body = await request.json()
    const parsed = createPaymentOrderSchema.safeParse(body)
    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {}
      for (const issue of parsed.error.issues) {
        const field = issue.path.join('.')
        if (!fieldErrors[field]) fieldErrors[field] = []
        fieldErrors[field].push(issue.message)
      }
      return errorResponse('Invalid subscription request', 422, fieldErrors)
    }

    const planCode = normalizePlanCode(parsed.data.planCode)
    const billingCycle = parsed.data.billingCycle
    const paymentMode = parsed.data.paymentMode

    await ensureLandingDefaults()

    // Fetch authoritative plan pricing from database
    const plan = await prisma.subscriptionPlan.findUnique({
      where: { code: planCode },
    })

    if (!plan || !plan.isActive) {
      return errorResponse('Selected subscription plan is not available.', 404)
    }

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      include: {
        gym: true,
        ownedGyms: true,
      },
    })

    if (!user || user.isDeleted) {
      return errorResponse('User account not found', 404)
    }

    const targetGym =
      (parsed.data.gymId
        ? user.ownedGyms.find((g) => g.id === parsed.data.gymId) ||
          (user.gym?.id === parsed.data.gymId ? user.gym : null)
        : null) ||
      user.ownedGyms[0] ||
      user.gym

    if (!targetGym) {
      return errorResponse(
        'Please complete gym onboarding before purchasing a subscription.',
        400
      )
    }

    const amountInr =
      billingCycle === 'ANNUAL' ? plan.annualPrice * 12 : plan.monthlyPrice
    const amountPaise = Math.round(amountInr * 100)

    if (amountPaise <= 0) {
      return errorResponse('Invalid subscription amount', 400)
    }

    let keyId: string
    try {
      keyId = getRazorpayConfig().keyId
    } catch (configError: unknown) {
      const msg =
        configError instanceof Error
          ? configError.message
          : 'Razorpay credentials missing'
      return errorResponse(msg, 503)
    }

    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000)

    // Recurring subscription flow using Razorpay Plans + Razorpay Subscriptions
    if (paymentMode === 'SUBSCRIPTION') {
      const existingPendingSub = await prisma.subscriptionPayment.findFirst({
        where: {
          gymId: targetGym.id,
          userId: user.id,
          planCode: plan.code,
          billingCycle,
          paymentType: 'SUBSCRIPTION',
          amountPaise,
          status: 'CREATED',
          razorpaySubscriptionId: { not: null },
          createdAt: { gte: tenMinutesAgo },
        },
        orderBy: { createdAt: 'desc' },
      })

      if (existingPendingSub?.razorpaySubscriptionId) {
        return successResponse(
          {
            paymentMode: 'SUBSCRIPTION',
            subscriptionId: existingPendingSub.razorpaySubscriptionId,
            orderId: existingPendingSub.razorpayOrderId,
            amount: existingPendingSub.amountPaise,
            amountInr: existingPendingSub.amount,
            currency: existingPendingSub.currency,
            keyId,
            paymentRecordId: existingPendingSub.id,
            planCode: plan.code,
            planName: plan.name,
            billingCycle,
            gymId: targetGym.id,
            gymName: targetGym.name,
            prefill: {
              name: user.name,
              email: user.email,
              contact: user.phone || targetGym.phone || '',
            },
          },
          'Existing pending subscription ready'
        )
      }

      // Ensure a Razorpay Plan exists for this tier & billing interval
      let razorpayPlanId =
        billingCycle === 'ANNUAL' ? plan.razorpayAnnualPlanId : plan.razorpayMonthlyPlanId

      if (!razorpayPlanId) {
        const createdRzpPlan = await createRazorpayPlan({
          planName: plan.name,
          description: plan.tagline,
          billingCycle,
          amountPaise,
          notes: {
            planCode: plan.code,
            billingCycle,
          },
        })
        razorpayPlanId = createdRzpPlan.id

        await prisma.subscriptionPlan.update({
          where: { id: plan.id },
          data:
            billingCycle === 'ANNUAL'
              ? { razorpayAnnualPlanId: razorpayPlanId }
              : { razorpayMonthlyPlanId: razorpayPlanId },
        })
      }

      const rzpSubscription = await createRazorpaySubscription({
        razorpayPlanId,
        billingCycle,
        notes: {
          gymId: targetGym.id,
          userId: user.id,
          planCode: plan.code,
          billingCycle,
        },
      })

      const paymentRecord = await prisma.subscriptionPayment.create({
        data: {
          gymId: targetGym.id,
          userId: user.id,
          planCode: plan.code,
          planName: plan.name,
          billingCycle,
          paymentType: 'SUBSCRIPTION',
          amount: amountInr,
          amountPaise,
          currency: 'INR',
          razorpaySubscriptionId: rzpSubscription.id,
          status: 'CREATED',
        },
      })

      return successResponse(
        {
          paymentMode: 'SUBSCRIPTION',
          subscriptionId: rzpSubscription.id,
          orderId: null,
          amount: amountPaise,
          amountInr,
          currency: 'INR',
          keyId,
          paymentRecordId: paymentRecord.id,
          planCode: plan.code,
          planName: plan.name,
          billingCycle,
          gymId: targetGym.id,
          gymName: targetGym.name,
          prefill: {
            name: user.name,
            email: user.email,
            contact: user.phone || targetGym.phone || '',
          },
        },
        'Razorpay subscription created',
        201
      )
    }

    // One-time Razorpay Order flow (e.g. manual one-time renewal)
    const existingPendingOrder = await prisma.subscriptionPayment.findFirst({
      where: {
        gymId: targetGym.id,
        userId: user.id,
        planCode: plan.code,
        billingCycle,
        paymentType: 'ORDER',
        amountPaise,
        status: 'CREATED',
        razorpayOrderId: { not: null },
        createdAt: { gte: tenMinutesAgo },
      },
      orderBy: { createdAt: 'desc' },
    })

    if (existingPendingOrder?.razorpayOrderId) {
      return successResponse(
        {
          paymentMode: 'ORDER',
          subscriptionId: null,
          orderId: existingPendingOrder.razorpayOrderId,
          amount: existingPendingOrder.amountPaise,
          amountInr: existingPendingOrder.amount,
          currency: existingPendingOrder.currency,
          keyId,
          paymentRecordId: existingPendingOrder.id,
          planCode: plan.code,
          planName: plan.name,
          billingCycle,
          gymId: targetGym.id,
          gymName: targetGym.name,
          prefill: {
            name: user.name,
            email: user.email,
            contact: user.phone || targetGym.phone || '',
          },
        },
        'Existing pending order ready'
      )
    }

    const receipt = `gym_${targetGym.id.slice(-8)}_${Date.now()}`
    const razorpayOrder = await createRazorpayOrder({
      amountPaise,
      currency: 'INR',
      receipt,
      notes: {
        gymId: targetGym.id,
        userId: user.id,
        planCode: plan.code,
        billingCycle,
      },
    })

    const paymentRecord = await prisma.subscriptionPayment.create({
      data: {
        gymId: targetGym.id,
        userId: user.id,
        planCode: plan.code,
        planName: plan.name,
        billingCycle,
        paymentType: 'ORDER',
        amount: amountInr,
        amountPaise,
        currency: razorpayOrder.currency || 'INR',
        razorpayOrderId: razorpayOrder.id,
        status: 'CREATED',
      },
    })

    return successResponse(
      {
        paymentMode: 'ORDER',
        subscriptionId: null,
        orderId: razorpayOrder.id,
        amount: Number(razorpayOrder.amount),
        amountInr,
        currency: razorpayOrder.currency,
        keyId,
        paymentRecordId: paymentRecord.id,
        planCode: plan.code,
        planName: plan.name,
        billingCycle,
        gymId: targetGym.id,
        gymName: targetGym.name,
        prefill: {
          name: user.name,
          email: user.email,
          contact: user.phone || targetGym.phone || '',
        },
      },
      'Razorpay order created',
      201
    )
  } catch (error: unknown) {
    console.error('POST /api/payments/create-order error:', error)
    const msg =
      error instanceof Error ? error.message : 'Failed to create payment initialization'
    return errorResponse(msg, 500)
  }
}
