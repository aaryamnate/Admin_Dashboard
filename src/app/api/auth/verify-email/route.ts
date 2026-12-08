import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getAppBaseUrl, hashVerificationToken, sendWelcomeEmail } from '@/lib/email'
import { errorResponse, successResponse } from '@/lib/api-response'

async function verifyUserEmailByToken(params: { token: string; email?: string | null }) {
  const token = params.token.trim()
  const normalizedEmail = params.email?.toLowerCase().trim()

  if (!token) {
    return { status: 'invalid' as const, email: normalizedEmail || '' }
  }

  const tokenHash = hashVerificationToken(token)

  const user = await prisma.user.findFirst({
    where: {
      verificationTokenHash: tokenHash,
      isDeleted: false,
      ...(normalizedEmail ? { email: normalizedEmail } : {}),
    },
  })

  if (!user) {
    // Check if the user already verified their email previously
    if (normalizedEmail) {
      const existing = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { isEmailVerified: true },
      })
      if (existing?.isEmailVerified) {
        return { status: 'already_verified' as const, email: normalizedEmail }
      }
    }
    return { status: 'invalid' as const, email: normalizedEmail || '' }
  }

  if (user.isEmailVerified) {
    return { status: 'already_verified' as const, email: user.email }
  }

  if (!user.verificationTokenExpires || user.verificationTokenExpires < new Date()) {
    return { status: 'expired' as const, email: user.email }
  }

  // Atomic single-use update preventing concurrent/duplicate token reuse
  const updated = await prisma.user.updateMany({
    where: {
      id: user.id,
      verificationTokenHash: tokenHash,
      isEmailVerified: false,
    },
    data: {
      isEmailVerified: true,
      emailVerifiedAt: new Date(),
      verificationTokenHash: null,
      verificationTokenExpires: null,
    },
  })

  if (updated.count === 0) {
    return { status: 'already_verified' as const, email: user.email }
  }

  // Send welcome email asynchronously (non-blocking for user verification redirect)
  await sendWelcomeEmail({ email: user.email, name: user.name }).catch(() => {})

  return { status: 'verified' as const, email: user.email }
}

// GET /api/auth/verify-email — Clickable verification link target from Resend email
export async function GET(request: NextRequest) {
  const baseUrl = getAppBaseUrl()

  try {
    const token = request.nextUrl.searchParams.get('token') || ''
    const email = request.nextUrl.searchParams.get('email')

    const result = await verifyUserEmailByToken({ token, email })

    if (result.status === 'verified') {
      return NextResponse.redirect(`${baseUrl}/login?verified=1`)
    }

    if (result.status === 'already_verified') {
      return NextResponse.redirect(`${baseUrl}/login?verified=already`)
    }

    const params = new URLSearchParams({ status: result.status })
    if (result.email) params.set('email', result.email)
    return NextResponse.redirect(`${baseUrl}/verify-email?${params.toString()}`)
  } catch (error) {
    console.error('GET /api/auth/verify-email error:', error)
    return NextResponse.redirect(`${baseUrl}/verify-email?status=error`)
  }
}

// POST /api/auth/verify-email — JSON API verification support
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      token?: string
      email?: string
    }

    const result = await verifyUserEmailByToken({
      token: body.token || '',
      email: body.email,
    })

    if (result.status === 'verified') {
      return successResponse(
        { email: result.email, redirectUrl: '/login?verified=1' },
        'Your email has been verified successfully! You can now sign in.'
      )
    }

    if (result.status === 'already_verified') {
      return successResponse(
        { email: result.email, redirectUrl: '/login?verified=already' },
        'Your email is already verified. Please sign in.'
      )
    }

    if (result.status === 'expired') {
      return errorResponse(
        'This verification link has expired. Please request a new verification email.',
        400
      )
    }

    return errorResponse('Invalid or already used verification link.', 400)
  } catch (error) {
    console.error('POST /api/auth/verify-email error:', error)
    return errorResponse('Unable to verify email. Please try again.', 500)
  }
}
