import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpaySubscriptionSignature,
} from '@/lib/razorpay'
import { activatePaidSubscription } from '@/lib/subscription'
import { verifyPaymentSchema } from '@/lib/validators/payment'
import { errorResponse, successResponse } from '@/lib/api-response'

// POST /api/payments/verify — Verify Razorpay Order or Subscription signature server-side & activate
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session) {
      return errorResponse('Authentication required', 401)
    }

    const body = await request.json()
    const parsed = verifyPaymentSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse('Invalid payment verification payload', 422)
    }

    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_subscription_id,
      razorpay_signature,
    } = parsed.data

    const existingPayment = razorpay_order_id
      ? await prisma.subscriptionPayment.findUnique({
          where: { razorpayOrderId: razorpay_order_id },
          include: { gym: true },
        })
      : await prisma.subscriptionPayment.findFirst({
          where: { razorpaySubscriptionId: razorpay_subscription_id },
          orderBy: { createdAt: 'desc' },
          include: { gym: true },
        })

    if (!existingPayment) {
      return errorResponse('Payment record not found', 404)
    }

    if (
      existingPayment.userId !== session.userId &&
      existingPayment.gym?.ownerId !== session.userId &&
      session.role !== 'ADMIN'
    ) {
      return errorResponse('Unauthorized to verify this payment', 403)
    }

    // Idempotency guard: prevent duplicate payment processing
    if (existingPayment.status === 'PAID') {
      return successResponse(
        {
          alreadyProcessed: true,
          payment: existingPayment,
          gym: existingPayment.gym,
        },
        'Payment already verified and subscription active.'
      )
    }

    let isSignatureValid = false
    try {
      if (razorpay_subscription_id) {
        isSignatureValid = verifyRazorpaySubscriptionSignature({
          paymentId: razorpay_payment_id,
          subscriptionId: razorpay_subscription_id,
          signature: razorpay_signature,
        })
      } else if (razorpay_order_id) {
        isSignatureValid = verifyRazorpayPaymentSignature({
          orderId: razorpay_order_id,
          paymentId: razorpay_payment_id,
          signature: razorpay_signature,
        })
      }
    } catch (configError: unknown) {
      const msg =
        configError instanceof Error
          ? configError.message
          : 'Razorpay configuration error'
      return errorResponse(msg, 503)
    }

    if (!isSignatureValid) {
      await prisma.subscriptionPayment.update({
        where: { id: existingPayment.id },
        data: {
          status: 'FAILED',
          razorpayPaymentId: razorpay_payment_id,
          failureReason: 'Invalid Razorpay payment signature',
        },
      })
      return errorResponse(
        'Payment verification failed: invalid signature. Subscription was not activated.',
        400
      )
    }

    const result = await activatePaidSubscription({
      razorpayOrderId: razorpay_order_id || null,
      razorpaySubscriptionId: razorpay_subscription_id || null,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
    })

    if (result.notFound) {
      return errorResponse('Payment record not found', 404)
    }

    return successResponse(
      {
        alreadyProcessed: result.alreadyPaid,
        payment: result.payment,
        gym: result.gym,
      },
      'Payment verified! Your gym subscription is now active.'
    )
  } catch (error: unknown) {
    console.error('POST /api/payments/verify error:', error)
    const msg =
      error instanceof Error ? error.message : 'Failed to verify payment'
    return errorResponse(msg, 500)
  }
}
