import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { updatePaymentStatusSchema } from '@/lib/validators/payment'
import { errorResponse, successResponse } from '@/lib/api-response'

// POST /api/payments/status — Record failed, cancelled, or pending checkout attempts (never marks PAID)
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session) {
      return errorResponse('Authentication required', 401)
    }

    const body = await request.json()
    const parsed = updatePaymentStatusSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse('Invalid status update payload', 422)
    }

    const { razorpay_order_id, razorpay_subscription_id, status, failureReason } = parsed.data

    const existing = razorpay_order_id
      ? await prisma.subscriptionPayment.findUnique({
          where: { razorpayOrderId: razorpay_order_id },
          include: { gym: true },
        })
      : await prisma.subscriptionPayment.findFirst({
          where: { razorpaySubscriptionId: razorpay_subscription_id },
          orderBy: { createdAt: 'desc' },
          include: { gym: true },
        })

    if (!existing) {
      return errorResponse('Payment record not found', 404)
    }

    if (
      existing.userId !== session.userId &&
      existing.gym?.ownerId !== session.userId &&
      session.role !== 'ADMIN'
    ) {
      return errorResponse('Unauthorized', 403)
    }

    // Never overwrite a verified PAID transaction
    if (existing.status === 'PAID') {
      return successResponse({ payment: existing }, 'Payment already completed')
    }

    const updated = await prisma.subscriptionPayment.update({
      where: { id: existing.id },
      data: {
        status,
        ...(failureReason && { failureReason }),
      },
    })

    if (existing.gymId && existing.gym && existing.gym.subscriptionStatus !== 'ACTIVE') {
      await prisma.gym.update({
        where: { id: existing.gymId },
        data: {
          subscriptionStatus: status === 'CANCELLED' ? 'INACTIVE' : status,
        },
      })
    }

    return successResponse({ payment: updated }, `Payment marked as ${status}`)
  } catch (error) {
    console.error('POST /api/payments/status error:', error)
    return errorResponse('Failed to update payment status', 500)
  }
}
