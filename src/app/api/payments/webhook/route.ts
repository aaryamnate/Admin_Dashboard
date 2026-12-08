import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { verifyRazorpayWebhookSignature } from '@/lib/razorpay'
import { activatePaidSubscription } from '@/lib/subscription'
import { completeOnboardingFromPending } from '@/lib/pending-onboarding'

// POST /api/payments/webhook — Razorpay Webhook for Order & Subscription reconciliation
export async function POST(request: NextRequest) {
  try {
    const signature = request.headers.get('x-razorpay-signature')
    if (!signature) {
      return NextResponse.json(
        { success: false, message: 'Missing Razorpay webhook signature' },
        { status: 400 }
      )
    }

    const rawBody = await request.text()

    let isValid = false
    try {
      isValid = verifyRazorpayWebhookSignature({ rawBody, signature })
    } catch (err: unknown) {
      console.error('Webhook signature config error:', err)
      return NextResponse.json(
        { success: false, message: 'Webhook secret not configured' },
        { status: 503 }
      )
    }

    if (!isValid) {
      return NextResponse.json(
        { success: false, message: 'Invalid webhook signature' },
        { status: 401 }
      )
    }

    const event = JSON.parse(rawBody) as {
      event?: string
      payload?: {
        payment?: {
          entity?: {
            id?: string
            order_id?: string
            status?: string
            error_description?: string
            error_reason?: string
          }
        }
        order?: {
          entity?: {
            id?: string
          }
        }
        subscription?: {
          entity?: {
            id?: string
            status?: string
          }
        }
      }
    }

    const eventType = event.event || ''
    const paymentEntity = event.payload?.payment?.entity
    const subscriptionEntity = event.payload?.subscription?.entity
    const orderId = paymentEntity?.order_id || event.payload?.order?.entity?.id || null
    const subscriptionId = subscriptionEntity?.id || null

    if (!orderId && !subscriptionId) {
      return NextResponse.json({ success: true, message: 'Event ignored (no order/subscription id)' })
    }

    if (
      eventType === 'payment.captured' ||
      eventType === 'order.paid' ||
      eventType === 'subscription.charged' ||
      eventType === 'subscription.authenticated' ||
      eventType === 'subscription.activated'
    ) {
      if (paymentEntity?.id) {
        const activation = await activatePaidSubscription({
          razorpayOrderId: orderId,
          razorpaySubscriptionId: subscriptionId,
          razorpayPaymentId: paymentEntity.id,
        })
        if (!activation.notFound && activation.pendingOnboardingId && !activation.gym) {
          await completeOnboardingFromPending(activation.pendingOnboardingId).catch((err) => {
            console.error('Webhook onboarding completion error:', err)
          })
        }
      }
    } else if (eventType === 'payment.authorized' || eventType === 'subscription.pending') {
      const existing = orderId
        ? await prisma.subscriptionPayment.findUnique({
            where: { razorpayOrderId: orderId },
            include: { gym: true },
          })
        : subscriptionId
          ? await prisma.subscriptionPayment.findFirst({
              where: { razorpaySubscriptionId: subscriptionId },
              orderBy: { createdAt: 'desc' },
              include: { gym: true },
            })
          : null

      if (existing && existing.status === 'CREATED') {
        await prisma.subscriptionPayment.update({
          where: { id: existing.id },
          data: {
            status: 'PENDING',
            ...(paymentEntity?.id ? { razorpayPaymentId: paymentEntity.id } : {}),
          },
        })
        if (existing.gymId && existing.gym && existing.gym.subscriptionStatus !== 'ACTIVE') {
          await prisma.gym.update({
            where: { id: existing.gymId },
            data: { subscriptionStatus: 'PENDING' },
          })
        }
        if (existing.pendingOnboardingId) {
          await prisma.pendingOnboarding.updateMany({
            where: { id: existing.pendingOnboardingId, paymentStatus: { not: 'PAID' } },
            data: { paymentStatus: 'PENDING' },
          })
        }
      }
    } else if (
      eventType === 'payment.failed' ||
      eventType === 'subscription.halted' ||
      eventType === 'subscription.cancelled'
    ) {
      const existing = orderId
        ? await prisma.subscriptionPayment.findUnique({
            where: { razorpayOrderId: orderId },
            include: { gym: true },
          })
        : subscriptionId
          ? await prisma.subscriptionPayment.findFirst({
              where: { razorpaySubscriptionId: subscriptionId },
              orderBy: { createdAt: 'desc' },
              include: { gym: true },
            })
          : null

      const nextStatus = eventType === 'subscription.cancelled' ? 'CANCELLED' : 'FAILED'
      if (existing && existing.status !== 'PAID') {
        const reason =
          paymentEntity?.error_description ||
          paymentEntity?.error_reason ||
          `Event: ${eventType}`
        await prisma.subscriptionPayment.update({
          where: { id: existing.id },
          data: {
            status: nextStatus,
            ...(paymentEntity?.id ? { razorpayPaymentId: paymentEntity.id } : {}),
            failureReason: reason,
          },
        })
        if (existing.pendingOnboardingId) {
          await prisma.pendingOnboarding.updateMany({
            where: { id: existing.pendingOnboardingId, paymentStatus: { not: 'PAID' } },
            data: { paymentStatus: nextStatus },
          })
        }
      }

      if (
        existing?.gymId &&
        existing.gym &&
        (eventType === 'subscription.cancelled' || existing.gym.subscriptionStatus !== 'ACTIVE')
      ) {
        await prisma.gym.update({
          where: { id: existing.gymId },
          data: { subscriptionStatus: nextStatus },
        })
      }
    }

    return NextResponse.json({ success: true, received: true })
  } catch (error) {
    console.error('POST /api/payments/webhook error:', error)
    return NextResponse.json(
      { success: false, message: 'Webhook processing error' },
      { status: 500 }
    )
  }
}
