import { NextRequest } from 'next/server'
import { getSession } from '@/lib/auth'
import { sendWelcomeEmail } from '@/lib/email'
import { errorResponse, successResponse } from '@/lib/api-response'

// POST /api/email/test — Admin-only endpoint to verify Resend configuration locally
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const body = (await request.json().catch(() => ({}))) as { to?: string }
    const targetEmail = (body.to || session.email || '').trim()
    if (!targetEmail) {
      return errorResponse('Recipient email is required', 422)
    }

    const result = await sendWelcomeEmail({
      email: targetEmail,
      name: session.name,
    })

    if (!result.sent) {
      return errorResponse(
        result.error || 'RESEND_API_KEY is not configured in .env',
        result.provider === 'unconfigured' ? 503 : 500
      )
    }

    return successResponse(result, `Test email sent via Resend to ${targetEmail}`)
  } catch (error) {
    console.error('POST /api/email/test error:', error)
    return errorResponse('Failed to send test email', 500)
  }
}
