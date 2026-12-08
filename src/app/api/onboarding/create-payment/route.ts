import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { ensureLandingDefaults } from '@/lib/landing-data'
import {
  createRazorpayOrder,
  createRazorpayPlan,
  createRazorpaySubscription,
  getRazorpayConfig,
} from '@/lib/razorpay'
import { resolvePendingOnboarding } from '@/lib/pending-onboarding'
import { normalizePlanCode } from '@/lib/subscription'
import { errorResponse, successResponse } from '@/lib/api-response'

// POST /api/onboarding/create-payment — Create Razorpay Subscription/Order for verified PendingOnboarding
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      sessionToken?: string
      paymentMode?: 'SUBSCRIPTION' | 'ORDER'
    }

    const pending = await resolvePendingOnboarding(request, body.sessionToken)
    if (!pending) {
      return errorResponse('Onboarding session not found or expired. Please restart setup.', 404)
    }

    if (pending.expiresAt < new Date() && pending.paymentStatus !== 'PAID') {
      return errorResponse('Your onboarding session has expired. Please restart setup.', 410)
    }

    if (pending.createdUserId && pending.createdGymId) {
      return successResponse(
        { alreadyCompleted: true, alreadyPaid: true },
        'Your gym account is already active!'
      )
    }

    // Prevent double-charging if payment already succeeded
    const existingPaid = pending.payments.find((p) => p.status === 'PAID')
    if (pending.paymentStatus === 'PAID' || existingPaid) {
      return successResponse(
        { alreadyPaid: true, alreadyCompleted: false },
        'Payment already verified. Completing your account setup...'
      )
    }

    await ensureLandingDefaults()

    const planCode = normalizePlanCode(pending.planCode)
    const billingCycle = (pending.billingCycle === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY') as
      | 'MONTHLY'
      | 'ANNUAL'
    const paymentMode = body.paymentMode === 'ORDER' ? 'ORDER' : 'SUBSCRIPTION'

    const plan = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } })
    if (!plan || !plan.isActive) {
      return errorResponse('Selected subscription plan is not available.', 404)
    }

    const amountInr = billingCycle === 'ANNUAL' ? plan.annualPrice * 12 : plan.monthlyPrice
    const amountPaise = Math.round(amountInr * 100)

    let keyId: string
    try {
      keyId = getRazorpayConfig().keyId
    } catch (configError: unknown) {
      const msg =
        configError instanceof Error ? configError.message : 'Razorpay credentials missing'
      return errorResponse(msg, 503)
    }

    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000)

    if (paymentMode === 'SUBSCRIPTION') {
      const existingCreatedSub = pending.payments.find(
        (p) =>
          p.status === 'CREATED' &&
          p.paymentType === 'SUBSCRIPTION' &&
          p.planCode === plan.code &&
          p.billingCycle === billingCycle &&
          p.amountPaise === amountPaise &&
          p.razorpaySubscriptionId &&
          p.createdAt >= tenMinutesAgo
      )

      if (existingCreatedSub?.razorpaySubscriptionId) {
        return successResponse({
          alreadyPaid: false,
          paymentMode: 'SUBSCRIPTION',
          subscriptionId: existingCreatedSub.razorpaySubscriptionId,
          orderId: null,
          amount: existingCreatedSub.amountPaise,
          amountInr: existingCreatedSub.amount,
          currency: 'INR',
          keyId,
          planCode: plan.code,
          planName: plan.name,
          billingCycle,
          gymName: pending.gymName,
          prefill: {
            name: pending.ownerName,
            email: pending.email,
            contact: pending.phone,
          },
        })
      }

      let razorpayPlanId =
        billingCycle === 'ANNUAL' ? plan.razorpayAnnualPlanId : plan.razorpayMonthlyPlanId

      if (!razorpayPlanId) {
        const createdRzpPlan = await createRazorpayPlan({
          planName: plan.name,
          description: plan.tagline,
          billingCycle,
          amountPaise,
          notes: { planCode: plan.code, billingCycle },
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
          pendingOnboardingId: pending.id,
          planCode: plan.code,
          billingCycle,
          email: pending.email,
        },
      })

      await prisma.$transaction([
        prisma.subscriptionPayment.create({
          data: {
            pendingOnboardingId: pending.id,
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
        }),
        prisma.pendingOnboarding.update({
          where: { id: pending.id },
          data: {
            status: 'PAYMENT_PENDING',
            paymentStatus: 'CREATED',
            razorpaySubscriptionId: rzpSubscription.id,
          },
        }),
      ])

      return successResponse(
        {
          alreadyPaid: false,
          paymentMode: 'SUBSCRIPTION',
          subscriptionId: rzpSubscription.id,
          orderId: null,
          amount: amountPaise,
          amountInr,
          currency: 'INR',
          keyId,
          planCode: plan.code,
          planName: plan.name,
          billingCycle,
          gymName: pending.gymName,
          prefill: {
            name: pending.ownerName,
            email: pending.email,
            contact: pending.phone,
          },
        },
        'Razorpay subscription checkout ready',
        201
      )
    }

    // One-time order fallback mode if requested
    const receipt = `onb_${pending.id.slice(-8)}_${Date.now()}`
    const rzpOrder = await createRazorpayOrder({
      amountPaise,
      currency: 'INR',
      receipt,
      notes: {
        pendingOnboardingId: pending.id,
        planCode: plan.code,
        billingCycle,
      },
    })

    await prisma.$transaction([
      prisma.subscriptionPayment.create({
        data: {
          pendingOnboardingId: pending.id,
          planCode: plan.code,
          planName: plan.name,
          billingCycle,
          paymentType: 'ORDER',
          amount: amountInr,
          amountPaise,
          currency: rzpOrder.currency || 'INR',
          razorpayOrderId: rzpOrder.id,
          status: 'CREATED',
        },
      }),
      prisma.pendingOnboarding.update({
        where: { id: pending.id },
        data: {
          status: 'PAYMENT_PENDING',
          paymentStatus: 'CREATED',
          razorpayOrderId: rzpOrder.id,
        },
      }),
    ])

    return successResponse(
      {
        alreadyPaid: false,
        paymentMode: 'ORDER',
        subscriptionId: null,
        orderId: rzpOrder.id,
        amount: Number(rzpOrder.amount),
        amountInr,
        currency: rzpOrder.currency,
        keyId,
        planCode: plan.code,
        planName: plan.name,
        billingCycle,
        gymName: pending.gymName,
        prefill: {
          name: pending.ownerName,
          email: pending.email,
          contact: pending.phone,
        },
      },
      'Razorpay order checkout ready',
      201
    )
  } catch (error: unknown) {
    console.error('POST /api/onboarding/create-payment error:', error)
    const msg = error instanceof Error ? error.message : 'Failed to initialize payment.'
    return errorResponse(msg, 500)
  }
}
