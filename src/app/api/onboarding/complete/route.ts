import { NextRequest, NextResponse } from 'next/server'
import { COOKIE_NAME, signToken } from '@/lib/auth'
import {
  PENDING_ONBOARDING_COOKIE,
  completeOnboardingFromPending,
  resolvePendingOnboarding,
} from '@/lib/pending-onboarding'
import { errorResponse } from '@/lib/api-response'
import { Role } from '@/types'

// POST /api/onboarding/complete — Idempotent completion if payment succeeded (e.g. via webhook) or retry after error
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { sessionToken?: string }
    const pending = await resolvePendingOnboarding(request, body.sessionToken)

    if (!pending) {
      return errorResponse('Onboarding session not found.', 404)
    }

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
          alreadyCompleted: completion.alreadyCompleted,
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
        message: 'Onboarding completed successfully!',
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
    console.error('POST /api/onboarding/complete error:', error)
    const msg =
      error instanceof Error ? error.message : 'Unable to complete onboarding.'
    return errorResponse(msg, 400)
  }
}
