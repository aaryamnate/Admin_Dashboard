import { NextRequest } from 'next/server'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { generateVerificationToken, sendVerificationEmail } from '@/lib/email'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { errorResponse, successResponse } from '@/lib/api-response'

const resendSchema = z.object({
  email: z.string().min(1, 'Email is required').email('Please enter a valid email address'),
})

const COOLDOWN_MS = 60 * 1000 // 60 seconds between verification emails per account

// POST /api/auth/resend-verification — Rate-limited resend verification endpoint
export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request.headers)
    const ipLimit = checkRateLimit({
      key: `resend-ip:${clientIp}`,
      maxRequests: 5,
      windowMs: 15 * 60 * 1000,
    })

    if (!ipLimit.allowed) {
      return errorResponse(
        `Too many verification requests. Please wait ${ipLimit.retryAfterSeconds} seconds and try again.`,
        429
      )
    }

    const body = await request.json()
    const parsed = resendSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(
        parsed.error.issues[0]?.message || 'Please enter a valid email address.',
        422
      )
    }

    const normalizedEmail = parsed.data.email.toLowerCase().trim()

    const emailLimit = checkRateLimit({
      key: `resend-email:${normalizedEmail}`,
      maxRequests: 3,
      windowMs: 15 * 60 * 1000,
    })

    if (!emailLimit.allowed) {
      return errorResponse(
        `Too many emails sent to this address. Please try again in ${emailLimit.retryAfterSeconds} seconds.`,
        429
      )
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    })

    if (!user || user.isDeleted) {
      return errorResponse('No account found with this email address.', 404)
    }

    if (user.isEmailVerified) {
      return successResponse(
        { alreadyVerified: true },
        'Your email is already verified. You can sign in now.'
      )
    }

    // Enforce per-user cooldown stored in DB to prevent duplicate sends across instances
    if (user.lastVerificationEmailSentAt) {
      const elapsed = Date.now() - user.lastVerificationEmailSentAt.getTime()
      if (elapsed < COOLDOWN_MS) {
        const waitSec = Math.ceil((COOLDOWN_MS - elapsed) / 1000)
        return errorResponse(
          `Please wait ${waitSec} seconds before requesting another verification email.`,
          429
        )
      }
    }

    const { rawToken, tokenHash } = generateVerificationToken()
    const verificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000)

    await prisma.user.update({
      where: { id: user.id },
      data: {
        verificationTokenHash: tokenHash,
        verificationTokenExpires,
      },
    })

    const emailResult = await sendVerificationEmail({
      email: normalizedEmail,
      name: user.name,
      rawToken,
      expiresHours: 24,
    })

    if (!emailResult.sent) {
      return errorResponse(
        emailResult.error || 'Failed to send verification email. Please try again.',
        emailResult.statusCode || 502
      )
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        lastVerificationEmailSentAt: new Date(),
      },
    })

    return successResponse(
      { sent: true, email: normalizedEmail },
      'A fresh verification link has been sent to your email address.'
    )
  } catch (error) {
    console.error('POST /api/auth/resend-verification error:', error)
    return errorResponse('Failed to resend verification email. Please try again.', 500)
  }
}
