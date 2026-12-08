import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { sendSubscriptionPaymentEmail } from '@/lib/email'
import { computeSubscriptionWindow, normalizePlanCode } from '@/lib/subscription'
import { Role } from '@/types'

export const PENDING_ONBOARDING_COOKIE = 'pending-onboarding'
export const PENDING_EXPIRY_HOURS = 48

export function generateSessionToken(): { rawSessionToken: string; sessionTokenHash: string } {
  const rawSessionToken = crypto.randomBytes(32).toString('hex')
  const sessionTokenHash = hashSessionToken(rawSessionToken)
  return { rawSessionToken, sessionTokenHash }
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

/**
 * Removes abandoned expired pending onboarding sessions that have not completed payment.
 */
export async function cleanupExpiredPendingOnboardings(): Promise<void> {
  try {
    await prisma.pendingOnboarding.deleteMany({
      where: {
        expiresAt: { lt: new Date() },
        paymentStatus: { not: 'PAID' },
        createdUserId: null,
      },
    })
  } catch (err) {
    console.error('[PendingOnboarding] Cleanup error:', err)
  }
}

/**
 * Looks up a PendingOnboarding session from either a provided token or the HTTP-only cookie.
 */
export async function resolvePendingOnboarding(
  request: NextRequest,
  explicitToken?: string | null
) {
  const token =
    explicitToken?.trim() ||
    request.cookies.get(PENDING_ONBOARDING_COOKIE)?.value?.trim() ||
    ''

  if (!token) return null

  const tokenHash = hashSessionToken(token)
  return prisma.pendingOnboarding.findUnique({
    where: { sessionTokenHash: tokenHash },
    include: {
      payments: {
        orderBy: { createdAt: 'desc' },
      },
    },
  })
}

/**
 * Idempotently creates the User, Gym, and links the verified SubscriptionPayment
 * ONLY AFTER payment has been verified on the server.
 */
export async function completeOnboardingFromPending(pendingOnboardingId: string) {
  const txResult = await prisma.$transaction(async (tx) => {
    const pending = await tx.pendingOnboarding.findUnique({
      where: { id: pendingOnboardingId },
      include: {
        payments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    })

    if (!pending) {
      throw new Error('Pending onboarding session not found.')
    }

    // Idempotent replay check: if account & gym already created for this pending record
    if (pending.createdUserId && pending.createdGymId) {
      const [existingUser, existingGym] = await Promise.all([
        tx.user.findUnique({ where: { id: pending.createdUserId } }),
        tx.gym.findUnique({ where: { id: pending.createdGymId } }),
      ])
      if (existingUser && existingGym) {
        const paidPayment = pending.payments.find((p) => p.status === 'PAID') || pending.payments[0] || null
        return {
          alreadyCompleted: true as const,
          user: existingUser,
          gym: existingGym,
          payment: paidPayment,
        }
      }
    }

    const paidPayment = pending.payments.find((p) => p.status === 'PAID')
    if (pending.paymentStatus !== 'PAID' && !paidPayment) {
      throw new Error('Verified payment is required before creating your gym account.')
    }

    // Prevent duplicate user creation by email or phone
    const existingEmailUser = await tx.user.findUnique({
      where: { email: pending.email },
    })
    if (existingEmailUser && !existingEmailUser.isDeleted) {
      throw new Error('An account with this email already exists.')
    }

    const existingPhoneUser = await tx.user.findFirst({
      where: { phone: pending.phone, isDeleted: false },
    })
    if (existingPhoneUser) {
      throw new Error('An account with this phone number already exists.')
    }

    const planCode = normalizePlanCode(pending.planCode)
    const { startDate, expiryDate } =
      paidPayment?.subscriptionStartDate && paidPayment?.subscriptionExpiryDate
        ? {
            startDate: paidPayment.subscriptionStartDate,
            expiryDate: paidPayment.subscriptionExpiryDate,
          }
        : computeSubscriptionWindow({
            billingCycle: pending.billingCycle,
            currentStatus: 'INACTIVE',
          })

    // 1. Create the Gym Owner User (ADMIN role, password already hashed)
    const user = await tx.user.create({
      data: {
        name: pending.ownerName,
        email: pending.email,
        passwordHash: pending.passwordHash,
        phone: pending.phone,
        role: Role.ADMIN,
        status: 'ACTIVE',
        approvalStatus: 'APPROVED',
        onboardingCompleted: true,
        isEmailVerified: true,
        isPhoneVerified: false, // Phone OTP verification tracked separately from email verification
        emailVerifiedAt: pending.emailVerifiedAt || new Date(),
      },
    })

    // 2. Create the Gym record with active subscription
    const slugBase = pending.gymName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
    const slug = `${slugBase || 'gym'}-${Math.random().toString(36).substring(2, 6)}`

    const gym = await tx.gym.create({
      data: {
        name: pending.gymName,
        slug,
        ownerId: user.id,
        email: pending.email,
        phone: pending.phone,
        address: pending.address,
        city: pending.city,
        state: pending.state || '',
        pincode: pending.pincode || '',
        estimatedMembers: pending.estimatedMembers || null,
        logoUrl: pending.logoUrl || null,
        plan: planCode,
        status: 'ACTIVE',
        subscriptionStatus: 'ACTIVE',
        razorpaySubscriptionId:
          paidPayment?.razorpaySubscriptionId || pending.razorpaySubscriptionId || null,
        subscriptionStartDate: startDate,
        subscriptionExpiryDate: expiryDate,
      },
    })

    // 3. Associate user with gym
    const updatedUser = await tx.user.update({
      where: { id: user.id },
      data: { gymId: gym.id },
    })

    // 4. Link all onboarding payments to the created gym and user
    await tx.subscriptionPayment.updateMany({
      where: { pendingOnboardingId: pending.id },
      data: {
        gymId: gym.id,
        userId: user.id,
      },
    })

    if (paidPayment) {
      await tx.subscriptionPayment.update({
        where: { id: paidPayment.id },
        data: {
          subscriptionStartDate: startDate,
          subscriptionExpiryDate: expiryDate,
        },
      })
    }

    // 5. Mark PendingOnboarding completed
    await tx.pendingOnboarding.update({
      where: { id: pending.id },
      data: {
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        createdUserId: user.id,
        createdGymId: gym.id,
        completedAt: new Date(),
      },
    })

    return {
      alreadyCompleted: false as const,
      user: updatedUser,
      gym,
      payment: paidPayment || null,
      startDate,
      expiryDate,
    }
  })

  // Send confirmation email once after account & gym creation
  if (!txResult.alreadyCompleted && txResult.payment && txResult.user.email) {
    await sendSubscriptionPaymentEmail({
      email: txResult.user.email,
      name: txResult.user.name,
      gymName: txResult.gym.name,
      planName: txResult.payment.planName,
      billingCycle: txResult.payment.billingCycle,
      amountInr: txResult.payment.amount,
      paymentId: txResult.payment.razorpayPaymentId || txResult.payment.id,
      orderId: txResult.payment.razorpayOrderId,
      subscriptionId: txResult.payment.razorpaySubscriptionId,
      expiryDate: txResult.expiryDate,
    }).catch(() => {})
  }

  return txResult
}
