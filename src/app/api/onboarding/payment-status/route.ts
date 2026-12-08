import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { resolvePendingOnboarding } from '@/lib/pending-onboarding'
import { updatePaymentStatusSchema } from '@/lib/validators/payment'
import { errorResponse, successResponse } from '@/lib/api-response'

// POST /api/onboarding/payment-status — Record FAILED / CANCELLED / PENDING during onboarding checkout
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      sessionToken?: string
      razorpay_order_id?: string
      razorpay_subscription_id?: string
      status?: string
      failureReason?: string
    }

    const parsed = updatePaymentStatusSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse('Invalid status payload', 422)
    }

    const pending = await resolvePendingOnboarding(request, body.sessionToken)
    if (!pending) {
      return errorResponse('Onboarding session not found.', 404)
    }

    const { razorpay_order_id, razorpay_subscription_id, status, failureReason } = parsed.data

    const existing = razorpay_order_id
      ? await prisma.subscriptionPayment.findUnique({
          where: { razorpayOrderId: razorpay_order_id },
        })
      : await prisma.subscriptionPayment.findFirst({
          where: {
            razorpaySubscriptionId: razorpay_subscription_id,
            pendingOnboardingId: pending.id,
          },
          orderBy: { createdAt: 'desc' },
        })

    if (!existing || existing.pendingOnboardingId !== pending.id) {
      return errorResponse('Payment order not found for this session.', 404)
    }

    // Never overwrite a verified PAID transaction
    if (existing.status === 'PAID' || pending.paymentStatus === 'PAID') {
      return successResponse({ payment: existing }, 'Payment already verified.')
    }

    const [updated] = await prisma.$transaction([
      prisma.subscriptionPayment.update({
        where: { id: existing.id },
        data: {
          status,
          ...(failureReason ? { failureReason } : {}),
        },
      }),
      prisma.pendingOnboarding.update({
        where: { id: pending.id },
        data: {
          paymentStatus: status,
        },
      }),
    ])

    return successResponse({ payment: updated }, `Payment recorded as ${status}`)
  } catch (error) {
    console.error('POST /api/onboarding/payment-status error:', error)
    return errorResponse('Failed to update onboarding payment status.', 500)
  }
}
