import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { contactSchema } from '@/lib/validators/auth'
import { sendContactInquiryEmail } from '@/lib/email'
import { errorResponse, successResponse } from '@/lib/api-response'

const ALLOWED_STATUSES = ['NEW', 'CONTACTED', 'RESOLVED'] as const

// GET /api/contact — Admin-only list of landing page contact inquiries
export async function GET(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const status = request.nextUrl.searchParams.get('status') || undefined
    const search = request.nextUrl.searchParams.get('search')?.trim() || undefined

    const where = {
      ...(status && status !== 'ALL' && { status }),
      ...(search && {
        OR: [
          { name: { contains: search } },
          { email: { contains: search } },
          { subject: { contains: search } },
          { message: { contains: search } },
        ],
      }),
    }

    const inquiries = await prisma.contactInquiry.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    })

    return successResponse(inquiries)
  } catch (error) {
    console.error('GET /api/contact error:', error)
    return errorResponse('Failed to fetch contact inquiries', 500)
  }
}

// POST /api/contact — Public endpoint for landing page contact form submissions
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const parsed = contactSchema.safeParse(body)

    if (!parsed.success) {
      const fieldErrors: Record<string, string[]> = {}
      for (const issue of parsed.error.issues) {
        const field = issue.path.join('.')
        if (!fieldErrors[field]) fieldErrors[field] = []
        fieldErrors[field].push(issue.message)
      }
      return errorResponse('Validation failed', 422, fieldErrors)
    }

    const { name, email, phone, subject, message } = parsed.data

    const inquiry = await prisma.contactInquiry.create({
      data: {
        name: name.trim(),
        email: email.toLowerCase().trim(),
        phone: phone?.trim() || null,
        subject: subject.trim(),
        message: message.trim(),
        status: 'NEW',
      },
    })

    await sendContactInquiryEmail({
      name: inquiry.name,
      email: inquiry.email,
      phone: inquiry.phone,
      subject: inquiry.subject,
      message: inquiry.message,
    })

    return successResponse(
      { id: inquiry.id, received: true },
      'Thank you for reaching out! Our gym enterprise specialist will connect with you shortly.',
      201
    )
  } catch (error) {
    console.error('Contact API error:', error)
    return errorResponse('Failed to submit message. Please try again.', 500)
  }
}

// PATCH /api/contact — Admin-only status update for contact inquiry
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const body = await request.json()
    const { id, status } = body as { id?: string; status?: string }

    if (!id || !status || !ALLOWED_STATUSES.includes(status as (typeof ALLOWED_STATUSES)[number])) {
      return errorResponse('Valid inquiry id and status (NEW, CONTACTED, RESOLVED) are required.', 422)
    }

    const updated = await prisma.contactInquiry.update({
      where: { id },
      data: { status },
    })

    return successResponse(updated, 'Inquiry status updated')
  } catch (error) {
    console.error('PATCH /api/contact error:', error)
    return errorResponse('Failed to update inquiry status', 500)
  }
}

// DELETE /api/contact — Admin-only deletion of a contact inquiry
export async function DELETE(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const id = request.nextUrl.searchParams.get('id')
    if (!id) {
      return errorResponse('Inquiry id is required', 422)
    }

    await prisma.contactInquiry.delete({ where: { id } })
    return successResponse(null, 'Inquiry deleted')
  } catch (error) {
    console.error('DELETE /api/contact error:', error)
    return errorResponse('Failed to delete inquiry', 500)
  }
}
