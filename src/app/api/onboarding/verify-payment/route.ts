import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { COOKIE_NAME, signToken } from '@/lib/auth'
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpaySubscriptionSignature,
} from '@/lib/razorpay'
import { activatePaidSubscription } from '@/lib/subscription'
import {
  PENDING_ONBOARDING_COOKIE,
  completeOnboardingFromPending,
  resolvePendingOnboarding,
} from '@/lib/pending-onboarding'
import { verifyPaymentSchema } from '@/lib/validators/payment'
import { errorResponse } from '@/lib/api-response'
import { Role } from '@/types'

// POST /api/onboarding/verify-payment — Verify Razorpay signature server-side, then create User + Gym + Subscription
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      sessionToken?: string
      razorpay_payment_id?: string
      razorpay_order_id?: string
      razorpay_subscription_id?: string
      razorpay_signature?: string
    }

    const parsed = verifyPaymentSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse('Invalid payment verification payload', 422)
    }

    const pending = await resolvePendingOnboarding(request, body.sessionToken)
    if (!pending) {
      return errorResponse('Onboarding session not found.', 404)
    }

    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_subscription_id,
      razorpay_signature,
    } = parsed.data

    // Verify ownership of the payment record against this PendingOnboarding session
    const paymentRecord = razorpay_order_id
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

    if (!paymentRecord || paymentRecord.pendingOnboardingId !== pending.id) {
      return errorResponse('Payment order does not belong to this onboarding session.', 403)
    }

    // Verify HMAC-SHA256 signature server-side (never trust frontend callback alone)
    if (paymentRecord.status !== 'PAID') {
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
      } catch (configErr: unknown) {
        const msg =
          configErr instanceof Error ? configErr.message : 'Razorpay configuration error'
        return errorResponse(msg, 503)
      }

      if (!isSignatureValid) {
        await prisma.$transaction([
          prisma.subscriptionPayment.update({
            where: { id: paymentRecord.id },
            data: {
              status: 'FAILED',
              razorpayPaymentId: razorpay_payment_id,
              failureReason: 'Invalid Razorpay payment signature',
            },
          }),
          prisma.pendingOnboarding.update({
            where: { id: pending.id },
            data: { paymentStatus: 'FAILED' },
          }),
        ])
        return errorResponse(
          'Payment verification failed: invalid signature. No account was created.',
          400
        )
      }

      const activation = await activatePaidSubscription({
        razorpayOrderId: razorpay_order_id || null,
        razorpaySubscriptionId: razorpay_subscription_id || null,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        sendReceiptEmail: false, // completeOnboardingFromPending sends the receipt once Gym + User exist
      })

      if (activation.notFound) {
        return errorResponse('Payment record not found.', 404)
      }
    }

    // Create User, Gym, and Subscription atomically & idempotently ONLY AFTER verified payment
    const completion = await completeOnboardingFromPending(pending.id)

    const token = await signToken({
      userId: completion.user.id,
      email: completion.user.email,
      role: completion.user.role as Role,
      name: completion.user.name,
      gymId: completion.gym.id,
      onboardingCompleted: true,
      isEmailVerified: true,
      approvalStatus: completion.user.approvalStatus,
      status: completion.user.status,
    })

    const isHttps =
      request.nextUrl.protocol === 'https:' ||
      request.headers.get('x-forwarded-proto') === 'https'

    const response = NextResponse.json(
      {
        success: true,
        data: {
          user: {
            id: completion.user.id,
            name: completion.user.name,
            email: completion.user.email,
            phone: completion.user.phone,
            role: completion.user.role,
          },
          gym: {
            id: completion.gym.id,
            name: completion.gym.name,
            plan: completion.gym.plan,
            subscriptionStatus: completion.gym.subscriptionStatus,
            subscriptionStartDate: completion.gym.subscriptionStartDate,
            subscriptionExpiryDate: completion.gym.subscriptionExpiryDate,
          },
          payment: completion.payment,
          redirectUrl: '/dashboard',
        },
        message: 'Payment verified and gym account created successfully!',
      },
      { status: 200 }
    )

    response.cookies.set(COOKIE_NAME, token, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24,
      path: '/',
    })
    response.cookies.delete(PENDING_ONBOARDING_COOKIE)

    return response
  } catch (error: unknown) {
    console.error('POST /api/onboarding/verify-payment error:', error)
    const msg =
      error instanceof Error ? error.message : 'Payment verified, but account creation failed.'
    return errorResponse(msg, 500)
  }
}
