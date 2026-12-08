import { errorResponse } from '@/lib/api-response'

// Registration-first flow replaced by payment-first onboarding (/api/onboarding/start -> verify -> pay -> create)
export async function POST() {
  return errorResponse(
    'Direct registration is disabled. Please complete payment-first onboarding at /onboarding.',
    410
  )
}
