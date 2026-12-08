import { z } from 'zod'
import type { CountryCode } from 'libphonenumber-js'
import { ALLOWED_COUNTRY_CODES, validateAndNormalizePhone } from '@/lib/phone'

export const loginSchema = z.object({
  email: z
    .string()
    .min(1, 'Email is required')
    .email('Please enter a valid email address'),
  password: z
    .string()
    .min(6, 'Password must be at least 6 characters'),
})

export const registerSchema = z
  .object({
    name: z
      .string()
      .min(2, 'Name must be at least 2 characters')
      .max(100, 'Name is too long'),
    email: z
      .string()
      .min(1, 'Email is required')
      .email('Please enter a valid email address'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Password must contain at least one number'),
    confirmPassword: z
      .string()
      .min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

export const onboardingSchema = z.object({
  gymName: z
    .string()
    .min(2, 'Gym name must be at least 2 characters')
    .max(120, 'Gym name is too long'),
  ownerName: z
    .string()
    .min(2, 'Owner name must be at least 2 characters')
    .max(100, 'Owner name is too long'),
  email: z
    .string()
    .min(1, 'Email is required')
    .email('Please enter a valid email address'),
  phone: z
    .string()
    .min(7, 'Please enter a valid phone number')
    .max(20, 'Phone number is too long'),
  address: z
    .string()
    .min(3, 'Address must be at least 3 characters'),
  city: z
    .string()
    .min(2, 'City is required'),
  state: z
    .string()
    .optional(),
  pincode: z
    .string()
    .optional(),
  plan: z.enum(['STARTER', 'PRO', 'ENTERPRISE']),
  logoUrl: z
    .string()
    .optional(),
  estimatedMembers: z
    .string()
    .optional(),
})

export const contactSchema = z.object({
  name: z
    .string()
    .min(2, 'Name must be at least 2 characters'),
  email: z
    .string()
    .min(1, 'Email is required')
    .email('Please enter a valid email address'),
  phone: z
    .string()
    .optional(),
  subject: z
    .string()
    .min(3, 'Subject must be at least 3 characters'),
  message: z
    .string()
    .min(10, 'Message must be at least 10 characters')
    .max(2000, 'Message is too long'),
})

export type LoginInput = z.infer<typeof loginSchema>
export type RegisterInput = z.infer<typeof registerSchema>
export type OnboardingInput = z.infer<typeof onboardingSchema>
export type ContactInput = z.infer<typeof contactSchema>

export const paymentFirstOnboardingSchema = z
  .object({
    planCode: z.enum(['STARTER', 'BASIC', 'PRO', 'ENTERPRISE']),
    billingCycle: z.enum(['MONTHLY', 'ANNUAL']),
    gymName: z
      .string()
      .min(2, 'Gym name must be at least 2 characters')
      .max(120, 'Gym name is too long'),
    ownerName: z
      .string()
      .min(2, 'Owner name must be at least 2 characters')
      .max(100, 'Owner name is too long'),
    email: z
      .string()
      .min(1, 'Email is required')
      .email('Please enter a valid email address'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
      .regex(/[0-9]/, 'Password must contain at least one number'),
    confirmPassword: z.string().min(1, 'Please confirm your password'),
    phoneCountry: z
      .string()
      .refine(
        (val) => ALLOWED_COUNTRY_CODES.includes(val as CountryCode),
        'Unsupported country code'
      ),
    phone: z.string().min(1, 'Phone number is required'),
    address: z.string().min(3, 'Address must be at least 3 characters'),
    city: z.string().min(2, 'City is required'),
    state: z.string().optional(),
    pincode: z.string().optional(),
    estimatedMembers: z.string().optional(),
    logoUrl: z.string().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .superRefine((data, ctx) => {
    const phoneCheck = validateAndNormalizePhone(
      data.phone,
      (data.phoneCountry || 'IN') as CountryCode
    )
    if (!phoneCheck.isValid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: phoneCheck.error || 'Invalid phone number',
        path: ['phone'],
      })
    }
  })

export type PaymentFirstOnboardingInput = z.infer<typeof paymentFirstOnboardingSchema>
