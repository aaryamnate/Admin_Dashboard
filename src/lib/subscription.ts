import prisma from '@/lib/prisma'
import { sendSubscriptionPaymentEmail, sendSubscriptionRenewalEmail } from '@/lib/email'

export const PLAN_DURATION_DAYS: Record<string, number> = {
  MONTHLY: 30,
  ANNUAL: 365,
}

/**
 * Normalizes plan code aliases (e.g. BASIC -> STARTER) so backend queries match consistently.
 */
export function normalizePlanCode(code: string): string {
  const upper = code.toUpperCase().trim()
  if (upper === 'BASIC') return 'STARTER'
  return upper
}

/**
 * Computes subscription start & expiry dates based on billing cycle.
 * If the gym already has an active unexpired subscription, extends from current expiry.
 */
export function computeSubscriptionWindow(params: {
  billingCycle: string
  currentExpiry?: Date | null
  currentStatus?: string
}): { startDate: Date; expiryDate: Date } {
  const now = new Date()
  const days = PLAN_DURATION_DAYS[params.billingCycle] || 30

  const hasActiveWindow =
    params.currentStatus === 'ACTIVE' &&
    params.currentExpiry &&
    params.currentExpiry.getTime() > now.getTime()

  const anchor = hasActiveWindow ? params.currentExpiry! : now
  const expiryDate = new Date(anchor.getTime() + days * 24 * 60 * 60 * 1000)

  return { startDate: now, expiryDate }
}

/**
 * Idempotently marks a SubscriptionPayment as PAID and activates the associated Gym subscription.
 * Supports both Razorpay Orders (razorpayOrderId) and Razorpay Subscriptions (razorpaySubscriptionId).
 * Used by both /api/payments/verify and /api/payments/webhook.
 */
export async function activatePaidSubscription(params: {
  razorpayOrderId?: string | null
  razorpaySubscriptionId?: string | null
  razorpayPaymentId: string
  razorpaySignature?: string | null
  sendReceiptEmail?: boolean
}) {
  const result = await prisma.$transaction(async (tx) => {
    const payment = params.razorpayOrderId
      ? await tx.subscriptionPayment.findUnique({
          where: { razorpayOrderId: params.razorpayOrderId },
          include: {
            gym: true,
            user: { select: { name: true, email: true } },
          },
        })
      : params.razorpaySubscriptionId
        ? await tx.subscriptionPayment.findFirst({
            where: { razorpaySubscriptionId: params.razorpaySubscriptionId },
            orderBy: { createdAt: 'desc' },
            include: {
              gym: true,
              user: { select: { name: true, email: true } },
            },
          })
        : null

    if (!payment) {
      return {
        notFound: true as const,
        alreadyPaid: false as const,
        payment: null,
        gym: null,
        user: null,
      }
    }

    // Prevent duplicate payment processing by payment record status
    if (payment.status === 'PAID' && (!params.razorpayPaymentId || payment.razorpayPaymentId === params.razorpayPaymentId)) {
      return {
        notFound: false as const,
        alreadyPaid: true as const,
        payment,
        gym: payment.gym,
        user: payment.user,
      }
    }

    // Prevent duplicate payment processing by razorpayPaymentId
    const existingByPaymentId = await tx.subscriptionPayment.findUnique({
      where: { razorpayPaymentId: params.razorpayPaymentId },
    })
    if (existingByPaymentId) {
      return {
        notFound: false as const,
        alreadyPaid: true as const,
        payment: existingByPaymentId,
        gym: payment.gym,
        user: payment.user,
      }
    }

    const { startDate, expiryDate } = computeSubscriptionWindow({
      billingCycle: payment.billingCycle,
      currentExpiry: payment.gym?.subscriptionExpiryDate,
      currentStatus: payment.gym?.subscriptionStatus,
    })

    // If this is a recurring subscription renewal charge (webhook subscription.charged after initial payment was already PAID)
    const isRenewal = payment.status === 'PAID' && Boolean(payment.razorpaySubscriptionId)
    const targetPayment = isRenewal
      ? await tx.subscriptionPayment.create({
          data: {
            gymId: payment.gymId,
            userId: payment.userId,
            pendingOnboardingId: payment.pendingOnboardingId,
            planCode: payment.planCode,
            planName: payment.planName,
            billingCycle: payment.billingCycle,
            paymentType: 'SUBSCRIPTION',
            amount: payment.amount,
            amountPaise: payment.amountPaise,
            currency: payment.currency,
            razorpayOrderId: params.razorpayOrderId || null,
            razorpaySubscriptionId: payment.razorpaySubscriptionId,
            razorpayPaymentId: params.razorpayPaymentId,
            razorpaySignature: params.razorpaySignature || null,
            status: 'PAID',
            paidAt: new Date(),
            subscriptionStartDate: startDate,
            subscriptionExpiryDate: expiryDate,
          },
        })
      : await tx.subscriptionPayment.update({
          where: { id: payment.id },
          data: {
            status: 'PAID',
            razorpayPaymentId: params.razorpayPaymentId,
            ...(params.razorpayOrderId && !payment.razorpayOrderId
              ? { razorpayOrderId: params.razorpayOrderId }
              : {}),
            ...(params.razorpaySignature ? { razorpaySignature: params.razorpaySignature } : {}),
            failureReason: null,
            paidAt: new Date(),
            subscriptionStartDate: startDate,
            subscriptionExpiryDate: expiryDate,
          },
        })

    if (payment.pendingOnboardingId && !payment.gymId) {
      await tx.pendingOnboarding.update({
        where: { id: payment.pendingOnboardingId },
        data: {
          paymentStatus: 'PAID',
          status: 'PAYMENT_VERIFIED',
          ...(params.razorpayOrderId ? { razorpayOrderId: params.razorpayOrderId } : {}),
          ...(params.razorpaySubscriptionId
            ? { razorpaySubscriptionId: params.razorpaySubscriptionId }
            : {}),
        },
      })
    }

    const updatedGym = payment.gymId && payment.gym
      ? await tx.gym.update({
          where: { id: payment.gymId },
          data: {
            plan: payment.planCode,
            status: 'ACTIVE',
            subscriptionStatus: 'ACTIVE',
            ...(payment.razorpaySubscriptionId || params.razorpaySubscriptionId
              ? {
                  razorpaySubscriptionId:
                    payment.razorpaySubscriptionId || params.razorpaySubscriptionId || undefined,
                }
              : {}),
            subscriptionStartDate: payment.gym.subscriptionStartDate || startDate,
            subscriptionExpiryDate: expiryDate,
          },
        })
      : null

    return {
      notFound: false as const,
      alreadyPaid: false as const,
      isRenewal,
      pendingOnboardingId: payment.pendingOnboardingId,
      payment: targetPayment,
      gym: updatedGym,
      user: payment.user,
    }
  })

  if (
    params.sendReceiptEmail !== false &&
    !result.notFound &&
    !result.alreadyPaid &&
    result.payment &&
    result.gym &&
    result.user?.email
  ) {
    if (result.isRenewal) {
      await sendSubscriptionRenewalEmail({
        email: result.user.email,
        name: result.user.name,
        gymName: result.gym.name,
        planName: result.payment.planName,
        amountInr: result.payment.amount,
        paymentId: result.payment.razorpayPaymentId || params.razorpayPaymentId,
        nextExpiryDate: result.payment.subscriptionExpiryDate || new Date(),
      })
    } else {
      await sendSubscriptionPaymentEmail({
        email: result.user.email,
        name: result.user.name,
        gymName: result.gym.name,
        planName: result.payment.planName,
        billingCycle: result.payment.billingCycle,
        amountInr: result.payment.amount,
        paymentId: result.payment.razorpayPaymentId || params.razorpayPaymentId,
        orderId: result.payment.razorpayOrderId,
        subscriptionId: result.payment.razorpaySubscriptionId,
        expiryDate: result.payment.subscriptionExpiryDate || new Date(),
      })
    }
  }

  return result
}
