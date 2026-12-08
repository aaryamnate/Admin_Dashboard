import { z } from 'zod'

export const createPaymentOrderSchema = z.object({
  planCode: z.enum(['STARTER', 'BASIC', 'PRO', 'ENTERPRISE']),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
  paymentMode: z.enum(['SUBSCRIPTION', 'ORDER']).default('SUBSCRIPTION'),
  gymId: z.string().min(1).optional(),
})

export const verifyPaymentSchema = z
  .object({
    razorpay_payment_id: z.string().min(1, 'Payment ID is required'),
    razorpay_order_id: z.string().min(1).optional(),
    razorpay_subscription_id: z.string().min(1).optional(),
    razorpay_signature: z.string().min(1, 'Signature is required'),
  })
  .refine((data) => Boolean(data.razorpay_order_id || data.razorpay_subscription_id), {
    message: 'Either razorpay_order_id or razorpay_subscription_id is required',
  })

export const updatePaymentStatusSchema = z
  .object({
    razorpay_order_id: z.string().min(1).optional(),
    razorpay_subscription_id: z.string().min(1).optional(),
    status: z.enum(['FAILED', 'CANCELLED', 'PENDING']),
    failureReason: z.string().max(500).optional(),
  })
  .refine((data) => Boolean(data.razorpay_order_id || data.razorpay_subscription_id), {
    message: 'Either razorpay_order_id or razorpay_subscription_id is required',
  })
