import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { errorResponse, successResponse } from '@/lib/api-response'

// GET /api/admin/onboarded — List all users who registered/onboarded via landing page & their gyms
export async function GET(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const search = request.nextUrl.searchParams.get('search')?.trim() || undefined
    const plan = request.nextUrl.searchParams.get('plan') || undefined
    const onboarding = request.nextUrl.searchParams.get('onboarding') || undefined

    const owners = await prisma.user.findMany({
      where: {
        role: 'ADMIN',
        isDeleted: false,
        ...(onboarding === 'COMPLETED' && { onboardingCompleted: true }),
        ...(onboarding === 'INCOMPLETE' && { onboardingCompleted: false }),
        ...(search && {
          OR: [
            { name: { contains: search } },
            { email: { contains: search } },
            { phone: { contains: search } },
            { ownedGyms: { some: { name: { contains: search } } } },
            { ownedGyms: { some: { city: { contains: search } } } },
          ],
        }),
        ...(plan &&
          plan !== 'ALL' && {
            ownedGyms: { some: { plan } },
          }),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        approvalStatus: true,
        onboardingCompleted: true,
        isEmailVerified: true,
        emailVerifiedAt: true,
        createdAt: true,
        updatedAt: true,
        ownedGyms: {
          include: {
            _count: {
              select: {
                users: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        gym: {
          select: {
            id: true,
            name: true,
            plan: true,
            city: true,
            status: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    // Enrich with client & trainer counts per gym
    const gymIds = owners.flatMap((o) => o.ownedGyms.map((g) => g.id))
    const gymRoleCounts =
      gymIds.length > 0
        ? await prisma.user.groupBy({
            by: ['gymId', 'role'],
            where: {
              gymId: { in: gymIds },
              isDeleted: false,
            },
            _count: { _all: true },
          })
        : []

    const countsMap: Record<string, { clients: number; trainers: number }> = {}
    for (const row of gymRoleCounts) {
      if (!row.gymId) continue
      if (!countsMap[row.gymId]) countsMap[row.gymId] = { clients: 0, trainers: 0 }
      if (row.role === 'CLIENT') countsMap[row.gymId].clients = row._count._all
      if (row.role === 'TRAINER') countsMap[row.gymId].trainers = row._count._all
    }

    const enriched = owners.map((owner) => ({
      ...owner,
      ownedGyms: owner.ownedGyms.map((g) => ({
        ...g,
        memberCount: countsMap[g.id]?.clients ?? 0,
        trainerCount: countsMap[g.id]?.trainers ?? 0,
      })),
    }))

    return successResponse(enriched)
  } catch (error) {
    console.error('GET /api/admin/onboarded error:', error)
    return errorResponse('Failed to fetch onboarded users and gyms', 500)
  }
}

// PATCH /api/admin/onboarded — Update user approval/status or gym status/plan
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSession()
    if (!session || session.role !== 'ADMIN') {
      return errorResponse('Unauthorized. Admin access only.', 401)
    }

    const body = (await request.json()) as {
      userId?: string
      gymId?: string
      approvalStatus?: 'APPROVED' | 'PENDING' | 'REJECTED'
      userStatus?: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'
      gymStatus?: 'ACTIVE' | 'PENDING' | 'SUSPENDED'
      gymPlan?: 'STARTER' | 'PRO' | 'ENTERPRISE'
    }

    if (!body.userId && !body.gymId) {
      return errorResponse('userId or gymId is required', 422)
    }

    if (body.userId && (body.approvalStatus || body.userStatus)) {
      await prisma.user.update({
        where: { id: body.userId },
        data: {
          ...(body.approvalStatus && { approvalStatus: body.approvalStatus }),
          ...(body.userStatus && { status: body.userStatus }),
        },
      })
    }

    if (body.gymId && (body.gymStatus || body.gymPlan)) {
      await prisma.gym.update({
        where: { id: body.gymId },
        data: {
          ...(body.gymStatus && { status: body.gymStatus }),
          ...(body.gymPlan && { plan: body.gymPlan }),
        },
      })
    }

    return successResponse({ updated: true }, 'Record updated successfully')
  } catch (error) {
    console.error('PATCH /api/admin/onboarded error:', error)
    return errorResponse('Failed to update record', 500)
  }
}
