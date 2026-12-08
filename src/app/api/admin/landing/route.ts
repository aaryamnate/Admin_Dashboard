import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { ensureLandingDefaults } from '@/lib/landing-data'
import { errorResponse, successResponse } from '@/lib/api-response'

// GET /api/admin/landing — Fetch all landing page plans & testimonials
export async function GET() {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    await ensureLandingDefaults()

    const [plans, testimonials] = await Promise.all([
      prisma.subscriptionPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
      prisma.testimonial.findMany({ orderBy: { sortOrder: 'asc' } }),
    ])

    return successResponse({
      plans: plans.map((p) => ({
        ...p,
        features: (() => {
          try {
            return JSON.parse(p.featuresJson)
          } catch {
            return []
          }
        })(),
      })),
      testimonials,
    })
  } catch (error) {
    console.error('GET /api/admin/landing error:', error)
    return errorResponse('Failed to load landing content', 500)
  }
}

// POST /api/admin/landing — Create a new testimonial
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const body = await request.json()
    if (body.type === 'testimonial') {
      const { quote, author, title, gym, rating } = body
      if (!quote || !author || !title || !gym) {
        return errorResponse('quote, author, title, and gym are required', 422)
      }
      const count = await prisma.testimonial.count()
      const created = await prisma.testimonial.create({
        data: {
          quote: String(quote).trim(),
          author: String(author).trim(),
          title: String(title).trim(),
          gym: String(gym).trim(),
          rating: Number(rating) || 5,
          isFeatured: true,
          sortOrder: count + 1,
        },
      })
      return successResponse(created, 'Testimonial added', 201)
    }

    return errorResponse('Unsupported landing entity type', 422)
  } catch (error) {
    console.error('POST /api/admin/landing error:', error)
    return errorResponse('Failed to create landing item', 500)
  }
}

// PATCH /api/admin/landing — Update a pricing plan or testimonial
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const body = await request.json()
    if (body.type === 'plan') {
      const { id, name, tagline, monthlyPrice, annualPrice, popular, isActive, features } = body
      if (!id) return errorResponse('Plan id is required', 422)
      const updated = await prisma.subscriptionPlan.update({
        where: { id },
        data: {
          ...(name !== undefined && { name }),
          ...(tagline !== undefined && { tagline }),
          ...(monthlyPrice !== undefined && { monthlyPrice: Number(monthlyPrice) }),
          ...(annualPrice !== undefined && { annualPrice: Number(annualPrice) }),
          ...(popular !== undefined && { popular: Boolean(popular) }),
          ...(isActive !== undefined && { isActive: Boolean(isActive) }),
          ...(Array.isArray(features) && { featuresJson: JSON.stringify(features) }),
        },
      })
      return successResponse(updated, 'Plan updated')
    }

    if (body.type === 'testimonial') {
      const { id, isFeatured, quote, author, title, gym, rating } = body
      if (!id) return errorResponse('Testimonial id is required', 422)
      const updated = await prisma.testimonial.update({
        where: { id },
        data: {
          ...(isFeatured !== undefined && { isFeatured: Boolean(isFeatured) }),
          ...(quote !== undefined && { quote }),
          ...(author !== undefined && { author }),
          ...(title !== undefined && { title }),
          ...(gym !== undefined && { gym }),
          ...(rating !== undefined && { rating: Number(rating) }),
        },
      })
      return successResponse(updated, 'Testimonial updated')
    }

    return errorResponse('Invalid entity type', 422)
  } catch (error) {
    console.error('PATCH /api/admin/landing error:', error)
    return errorResponse('Failed to update landing content', 500)
  }
}

// DELETE /api/admin/landing — Delete a testimonial
export async function DELETE(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const id = request.nextUrl.searchParams.get('id')
    const type = request.nextUrl.searchParams.get('type')
    if (!id || type !== 'testimonial') {
      return errorResponse('Valid testimonial id is required', 422)
    }

    await prisma.testimonial.delete({ where: { id } })
    return successResponse(null, 'Testimonial removed')
  } catch (error) {
    console.error('DELETE /api/admin/landing error:', error)
    return errorResponse('Failed to delete testimonial', 500)
  }
}
