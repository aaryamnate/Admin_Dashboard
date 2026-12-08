import { NextRequest, NextResponse } from 'next/server'
import type { CountryCode } from 'libphonenumber-js'
import prisma from '@/lib/prisma'
import { hashPassword } from '@/lib/auth'
import { validateAndNormalizePhone } from '@/lib/phone'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import {
  PENDING_EXPIRY_HOURS,
  PENDING_ONBOARDING_COOKIE,
  cleanupExpiredPendingOnboardings,
  generateSessionToken,
} from '@/lib/pending-onboarding'
import { normalizePlanCode } from '@/lib/subscription'
import { paymentFirstOnboardingSchema } from '@/lib/validators/auth'
import { errorResponse } from '@/lib/api-response'

// POST /api/onboarding/start — Create/update PendingOnboarding (no User/Gym created yet) and proceed directly to payment
export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request.headers)
    const rateCheck = checkRateLimit({
      key: `onboarding-start:${clientIp}`,
      maxRequests: 12,
      windowMs: 15 * 60 * 1000,
    })

    if (!rateCheck.allowed) {
      return errorResponse(
        `Too many onboarding attempts. Please try again in ${rateCheck.retryAfterSeconds} seconds.`,
        429
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return errorResponse('Invalid JSON request payload.', 400)
    }

    const parsed = paymentFirstOnboardingSchema.safeParse(body)
    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {}
      for (const issue of parsed.error.issues) {
        const field = issue.path.join('.')
        if (!fieldErrors[field]) fieldErrors[field] = []
        fieldErrors[field].push(issue.message)
      }
      return errorResponse('Please correct the highlighted fields.', 422, fieldErrors)
    }

    const data = parsed.data
    const normalizedEmail = data.email.toLowerCase().trim()
    const planCode = normalizePlanCode(data.planCode)

    const phoneResult = validateAndNormalizePhone(
      data.phone,
      (data.phoneCountry || 'IN') as CountryCode
    )
    if (!phoneResult.isValid || !phoneResult.e164) {
      return errorResponse(phoneResult.error || 'Invalid phone number.', 422, {
        phone: [phoneResult.error || 'Invalid phone number.'],
      })
    }
    const normalizedPhone = phoneResult.e164

    await cleanupExpiredPendingOnboardings()

    // Ensure selected plan exists & is active
    const plan = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } })
    if (!plan || !plan.isActive) {
      return errorResponse('Selected subscription plan is not available.', 404)
    }

    // Check duplicate email or phone in permanent User records
    const [existingEmailUser, existingPhoneUser] = await Promise.all([
      prisma.user.findUnique({ where: { email: normalizedEmail } }),
      prisma.user.findFirst({ where: { phone: normalizedPhone, isDeleted: false } }),
    ])

    if (existingEmailUser && !existingEmailUser.isDeleted) {
      return errorResponse('An account with this email already exists. Please sign in.', 409)
    }

    if (existingPhoneUser) {
      return errorResponse('This phone number is already registered with another gym account.', 409, {
        phone: ['This phone number is already registered.'],
      })
    }

    // Check if an already-paid PendingOnboarding exists for this email (don't overwrite paid state!)
    const existingPending = await prisma.pendingOnboarding.findUnique({
      where: { email: normalizedEmail },
    })

    if (existingPending && existingPending.paymentStatus === 'PAID') {
      return errorResponse(
        'A verified payment already exists for this email. Please complete your pending setup.',
        409
      )
    }

    const passwordHash = await hashPassword(data.password)
    const { rawSessionToken, sessionTokenHash } = generateSessionToken()
    const expiresAt = new Date(Date.now() + PENDING_EXPIRY_HOURS * 60 * 60 * 1000)

    const pending = await prisma.pendingOnboarding.upsert({
      where: { email: normalizedEmail },
      update: {
        sessionTokenHash,
        planCode,
        billingCycle: data.billingCycle,
        gymName: data.gymName.trim(),
        ownerName: data.ownerName.trim(),
        passwordHash,
        phone: normalizedPhone,
        phoneCountry: phoneResult.country,
        address: data.address.trim(),
        city: data.city.trim(),
        state: data.state?.trim() || '',
        pincode: data.pincode?.trim() || '',
        estimatedMembers: data.estimatedMembers || null,
        logoUrl: data.logoUrl || null,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        verificationTokenHash: null,
        verificationTokenExpires: null,
        status: 'PAYMENT_PENDING',
        paymentStatus: 'UNPAID',
        expiresAt,
      },
      create: {
        sessionTokenHash,
        planCode,
        billingCycle: data.billingCycle,
        gymName: data.gymName.trim(),
        ownerName: data.ownerName.trim(),
        email: normalizedEmail,
        passwordHash,
        phone: normalizedPhone,
        phoneCountry: phoneResult.country,
        address: data.address.trim(),
        city: data.city.trim(),
        state: data.state?.trim() || '',
        pincode: data.pincode?.trim() || '',
        estimatedMembers: data.estimatedMembers || null,
        logoUrl: data.logoUrl || null,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        verificationTokenHash: null,
        verificationTokenExpires: null,
        status: 'PAYMENT_PENDING',
        paymentStatus: 'UNPAID',
        expiresAt,
      },
    })

    const isHttps =
      request.nextUrl.protocol === 'https:' ||
      request.headers.get('x-forwarded-proto') === 'https'

    const response = NextResponse.json(
      {
        success: true,
        data: {
          pendingId: pending.id,
          sessionToken: rawSessionToken,
          email: normalizedEmail,
          phone: normalizedPhone,
          expiresAt: pending.expiresAt,
        },
        message: 'Details saved! Proceed to complete payment.',
      },
      { status: 201 }
    )

    response.cookies.set(PENDING_ONBOARDING_COOKIE, rawSessionToken, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      maxAge: PENDING_EXPIRY_HOURS * 60 * 60,
      path: '/',
    })

    return response
  } catch (error) {
    console.error('POST /api/onboarding/start error:', error)
    return errorResponse('Failed to save pending onboarding details.', 500)
  }
}
