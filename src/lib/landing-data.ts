import prisma from '@/lib/prisma'

export interface LandingPlanDTO {
  id: string
  code: string
  name: string
  tagline: string
  monthlyPrice: number
  annualPrice: number
  popular: boolean
  features: string[]
  sortOrder: number
  isActive: boolean
}

export interface LandingTestimonialDTO {
  id: string
  quote: string
  author: string
  title: string
  gym: string
  rating: number
  isFeatured: boolean
  sortOrder: number
}

export interface LandingStatsDTO {
  totalGyms: number
  totalMembers: number
  totalTrainers: number
}

export interface LandingContactInfoDTO {
  email: string
  phone: string
  location: string
  hours: string
}

export interface LandingPageData {
  plans: LandingPlanDTO[]
  testimonials: LandingTestimonialDTO[]
  stats: LandingStatsDTO
  contactInfo: LandingContactInfoDTO
}

export const DEFAULT_SUBSCRIPTION_PLANS = [
  {
    code: 'STARTER',
    name: 'Basic',
    tagline: 'Ideal for independent boutique gyms and fitness studios.',
    monthlyPrice: 3999,
    annualPrice: 3199,
    popular: false,
    sortOrder: 1,
    features: [
      'Up to 250 Active Members',
      'Up to 5 Trainer Accounts',
      'Basic Health & BMI Tracking',
      'Membership Expiry Notifications',
      'Daily Revenue & Attendance Log',
      'Standard Email & In-App Support',
    ],
  },
  {
    code: 'PRO',
    name: 'Pro',
    tagline: 'The ultimate power suite for growing commercial gyms.',
    monthlyPrice: 7999,
    annualPrice: 6399,
    popular: true,
    sortOrder: 2,
    features: [
      'Up to 1,500 Active Members',
      'Unlimited Trainer Accounts',
      'Smart Algorithmic Trainer Allocation Engine',
      'AI Food Vision & Macro Nutrient Logging',
      'Comprehensive Biometric Analytics & Reports',
      'Revenue Forecasting & Retention Alerts',
      'Automated WhatsApp & Push Broadcasts',
      'Priority 24/7 Support with 1-Hour SLA',
    ],
  },
  {
    code: 'ENTERPRISE',
    name: 'Enterprise',
    tagline: 'Engineered for gym chains and enterprise fitness brands.',
    monthlyPrice: 15999,
    annualPrice: 12799,
    popular: false,
    sortOrder: 3,
    features: [
      'Unlimited Members & Unlimited Branches',
      'Centralized Multi-Location Master Dashboard',
      'Tenant-Level Strict Data Isolation',
      'Custom Gym Logo & Theme Customization',
      'Direct API Access & Hardware Integration',
      'Dedicated Account Manager & Training Team',
      'Enterprise Uptime SLA',
    ],
  },
]

export const DEFAULT_TESTIMONIALS = [
  {
    quote:
      'VYAYAM AI revolutionized how we manage our personal trainers and gym members. The smart allocation engine eliminated manual scheduling friction and keeps our entire team aligned.',
    author: 'Vikramaditya Rathore',
    title: 'Founder & Head Coach',
    gym: 'Apex Strength & Conditioning, Mumbai',
    rating: 5,
    sortOrder: 1,
  },
  {
    quote:
      'The member health telemetry and automated food vision give us a huge competitive edge. Our members love seeing their biometrics improve, and our coaches deliver far more personalized guidance.',
    author: 'Sunaina Mehta',
    title: 'Operations Director',
    gym: 'Pulse Elite Fitness, Bengaluru',
    rating: 5,
    sortOrder: 2,
  },
  {
    quote:
      'Managing multiple gym branches has never been smoother. Having isolated branch databases with an executive overview under one master VYAYAM AI login made scaling straightforward.',
    author: 'Kabeer Deshmukh',
    title: 'Managing Partner',
    gym: 'Ironclad Fitness Group, Pune',
    rating: 5,
    sortOrder: 3,
  },
]

function parseFeatures(featuresJson: string): string[] {
  try {
    const parsed = JSON.parse(featuresJson)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

/**
 * Ensures default pricing plans and testimonials exist in SQLite on first run
 * without overwriting any existing customizations or users.
 */
export async function ensureLandingDefaults(): Promise<void> {
  const [planCount, testimonialCount] = await Promise.all([
    prisma.subscriptionPlan.count(),
    prisma.testimonial.count(),
  ])

  if (planCount === 0) {
    await Promise.all(
      DEFAULT_SUBSCRIPTION_PLANS.map((plan) =>
        prisma.subscriptionPlan.upsert({
          where: { code: plan.code },
          update: {},
          create: {
            code: plan.code,
            name: plan.name,
            tagline: plan.tagline,
            monthlyPrice: plan.monthlyPrice,
            annualPrice: plan.annualPrice,
            popular: plan.popular,
            featuresJson: JSON.stringify(plan.features),
            sortOrder: plan.sortOrder,
            isActive: true,
          },
        })
      )
    )
  }

  if (testimonialCount === 0) {
    await prisma.testimonial.createMany({
      data: DEFAULT_TESTIMONIALS.map((t) => ({
        quote: t.quote,
        author: t.author,
        title: t.title,
        gym: t.gym,
        rating: t.rating,
        isFeatured: true,
        sortOrder: t.sortOrder,
      })),
    })
  }
}

/**
 * Loads all dynamic landing page data directly from SQLite via Prisma.
 */
export async function getLandingPageData(): Promise<LandingPageData> {
  await ensureLandingDefaults()

  const [planRows, testimonialRows, totalGyms, totalMembers, totalTrainers, settingsRows] =
    await Promise.all([
      prisma.subscriptionPlan.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.testimonial.findMany({
        where: { isFeatured: true },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.gym.count({ where: { status: 'ACTIVE' } }),
      prisma.user.count({ where: { role: 'CLIENT', isDeleted: false } }),
      prisma.user.count({ where: { role: 'TRAINER', isDeleted: false } }),
      prisma.gymSettings.findMany({
        where: {
          key: {
            in: [
              'landingContactEmail',
              'landingContactPhone',
              'landingContactLocation',
              'landingOperatingHours',
            ],
          },
        },
      }),
    ])

  const settingsMap: Record<string, string> = {}
  for (const s of settingsRows) {
    settingsMap[s.key] = s.value
  }

  return {
    plans: planRows.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      tagline: p.tagline,
      monthlyPrice: p.monthlyPrice,
      annualPrice: p.annualPrice,
      popular: p.popular,
      features: parseFeatures(p.featuresJson),
      sortOrder: p.sortOrder,
      isActive: p.isActive,
    })),
    testimonials: testimonialRows.map((t) => ({
      id: t.id,
      quote: t.quote,
      author: t.author,
      title: t.title,
      gym: t.gym,
      rating: t.rating,
      isFeatured: t.isFeatured,
      sortOrder: t.sortOrder,
    })),
    stats: {
      totalGyms,
      totalMembers,
      totalTrainers,
    },
    contactInfo: {
      email: settingsMap.landingContactEmail || 'contact@vyayam.ai',
      phone: settingsMap.landingContactPhone || '+91 98765 43210',
      location: settingsMap.landingContactLocation || 'Pune, Maharashtra, India',
      hours: settingsMap.landingOperatingHours || 'Mon–Fri: 9:00 AM – 5:00 PM',
    },
  }
}
