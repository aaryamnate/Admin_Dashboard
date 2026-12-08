import crypto from 'crypto'
import { Resend } from 'resend'

export interface EmailSendResult {
  sent: boolean
  provider: 'resend' | 'unconfigured'
  messageId?: string
  error?: string
  statusCode?: number
}

/**
 * Generates a cryptographically secure random verification token and its SHA-256 hash.
 * Only the hash is stored in the database; the raw token is sent exclusively in the email link.
 */
export function generateVerificationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashVerificationToken(rawToken)
  return { rawToken, tokenHash }
}

export function hashVerificationToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

export function getAppBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3001').replace(/\/$/, '')
}

function getResendConfig(): { resend: Resend; fromEmail: string; appUrl: string } | null {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  if (!apiKey) {
    return null
  }

  const rawFrom = process.env.EMAIL_FROM?.trim() || 'onboarding@resend.dev'
  const fromEmail = rawFrom.includes('<') ? rawFrom : `VYAYAM AI <${rawFrom}>`
  const appUrl = getAppBaseUrl()

  return {
    resend: new Resend(apiKey),
    fromEmail,
    appUrl,
  }
}

function sanitizeEmailError(message: string): { userMessage: string; statusCode: number } {
  const lower = message.toLowerCase()
  if (lower.includes('api key') || lower.includes('unauthorized') || lower.includes('invalid_api_key')) {
    return {
      userMessage: 'Email service authentication failed. Please check RESEND_API_KEY in .env.',
      statusCode: 503,
    }
  }
  if (lower.includes('testing email') || lower.includes('example.com')) {
    return {
      userMessage:
        'Please register with a real email address. Test domains like example.com are rejected by the email service.',
      statusCode: 422,
    }
  }
  if (lower.includes('domain') || lower.includes('only send testing emails to your own')) {
    return {
      userMessage:
        'Resend sandbox sender (onboarding@resend.dev) can only deliver to your verified Resend account email until a custom domain is verified.',
      statusCode: 400,
    }
  }
  if (lower.includes('invalid') && (lower.includes('email') || lower.includes('to'))) {
    return {
      userMessage: 'The provided email address is invalid or cannot receive mail.',
      statusCode: 422,
    }
  }
  if (lower.includes('rate') || lower.includes('too many')) {
    return {
      userMessage: 'Email delivery rate limit reached. Please wait a moment and try again.',
      statusCode: 429,
    }
  }
  return {
    userMessage: 'Unable to send verification email right now. You can retry using Resend Verification Email.',
    statusCode: 502,
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderEmailShell(params: {
  appUrl: string
  heading: string
  bodyHtml: string
  footerNote?: string
}): string {
  const logoUrl = `${params.appUrl}/assets/vyayam-ai-logo.png`
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#0b0f17;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f1f5f9;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0b0f17;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#131926;border:1px solid #1e293b;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #1e293b;background-color:#0f172a;">
              <table role="presentation" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;padding-right:12px;">
                    <img src="${logoUrl}" alt="VYAYAM AI" width="38" height="38" style="display:block;border-radius:10px;border:1px solid #334155;background:#20252b;" />
                  </td>
                  <td style="vertical-align:middle;">
                    <span style="font-size:19px;font-weight:800;letter-spacing:-0.4px;color:#ffffff;">VYAYAM <span style="color:#e8e840;">AI</span></span>
                    <div style="font-size:11px;color:#94a3b8;letter-spacing:0.6px;text-transform:uppercase;margin-top:2px;">Gym SaaS Platform</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;font-weight:800;color:#ffffff;">${escapeHtml(params.heading)}</h1>
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;border-top:1px solid #1e293b;background-color:#0f172a;font-size:12px;line-height:1.6;color:#64748b;">
              ${params.footerNote || `© ${new Date().getFullYear()} VYAYAM AI Gym SaaS. All rights reserved.`}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

async function dispatchEmail(params: {
  to: string
  subject: string
  html: string
  text: string
}): Promise<EmailSendResult> {
  const config = getResendConfig()
  if (!config) {
    return {
      sent: false,
      provider: 'unconfigured',
      error: 'Email service is not configured. Please add RESEND_API_KEY in .env.',
      statusCode: 503,
    }
  }

  try {
    const response = await config.resend.emails.send({
      from: config.fromEmail,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
    })

    if (response.error) {
      console.error('[RESEND] Delivery error:', response.error.name, response.error.message)
      const sanitized = sanitizeEmailError(response.error.message)
      return {
        sent: false,
        provider: 'resend',
        error: sanitized.userMessage,
        statusCode: sanitized.statusCode,
      }
    }

    return {
      sent: true,
      provider: 'resend',
      messageId: response.data?.id,
    }
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : 'Unknown delivery error'
    console.error('[RESEND] Exception during send:', rawMsg)
    const sanitized = sanitizeEmailError(rawMsg)
    return {
      sent: false,
      provider: 'resend',
      error: sanitized.userMessage,
      statusCode: sanitized.statusCode,
    }
  }
}

/**
 * 1. Account Verification Email (sent on signup & resend-verification)
 */
export async function sendVerificationEmail(params: {
  email: string
  name: string
  rawToken: string
  expiresHours?: number
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const expiresHours = params.expiresHours ?? 24
  const verificationUrl = `${appUrl}/api/auth/verify-email?token=${encodeURIComponent(
    params.rawToken
  )}&email=${encodeURIComponent(params.email)}`
  const safeName = escapeHtml(params.name || 'Gym Owner')

  const subject = 'Verify Your Email Address – Gym SaaS'
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${safeName}</strong>,</p>
    <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      Welcome to VYAYAM AI! To activate your gym owner account and access your management portal, please confirm your email address by clicking the button below.
    </p>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px 0;">
      <tr>
        <td align="center" style="border-radius:10px;background-color:#e8e840;">
          <a href="${verificationUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 30px;font-size:14px;font-weight:800;color:#111827;text-decoration:none;border-radius:10px;">
            Verify Email
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 16px 0;font-size:13px;line-height:1.6;color:#cbd5e1;">
      <strong>Expiration notice:</strong> This verification link will expire in <strong>${expiresHours} hours</strong> and can only be used once.
    </p>
    <p style="margin:0 0 8px 0;font-size:12px;color:#94a3b8;">
      If the button above does not work, copy and paste or click the fallback URL below:
    </p>
    <div style="background-color:#0b1220;border:1px solid #1e293b;border-radius:8px;padding:12px;word-break:break-all;font-size:12px;">
      <a href="${verificationUrl}" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;text-decoration:underline;">${verificationUrl}</a>
    </div>
  `

  const html = renderEmailShell({
    appUrl,
    heading: 'Welcome to VYAYAM AI — Verify Your Email',
    bodyHtml,
    footerNote: `If you did not create a VYAYAM AI account, you can safely ignore this email. © ${new Date().getFullYear()} VYAYAM AI.`,
  })

  const text = `Welcome to VYAYAM AI, ${params.name || 'Gym Owner'}!\n\nPlease verify your email address by opening this link (expires in ${expiresHours} hours):\n${verificationUrl}\n\nIf you did not create an account, you can ignore this email.`

  return dispatchEmail({ to: params.email, subject, html, text })
}

/**
 * 1b. Pending Onboarding Verification Email (Payment-First Onboarding Step 4)
 */
export async function sendOnboardingVerificationEmail(params: {
  email: string
  name: string
  gymName: string
  rawToken: string
  sessionToken: string
  expiresHours?: number
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const expiresHours = params.expiresHours ?? 24
  const verificationUrl = `${appUrl}/api/onboarding/verify-email?token=${encodeURIComponent(
    params.rawToken
  )}&session=${encodeURIComponent(params.sessionToken)}`
  const safeName = escapeHtml(params.name || 'Gym Owner')
  const safeGym = escapeHtml(params.gymName || 'your gym')

  const subject = 'Verify Your Email Address – Gym SaaS'
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${safeName}</strong>,</p>
    <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      Welcome to VYAYAM AI! Before completing subscription payment for <strong style="color:#ffffff;">${safeGym}</strong>, please confirm your email address by clicking the button below.
    </p>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px 0;">
      <tr>
        <td align="center" style="border-radius:10px;background-color:#e8e840;">
          <a href="${verificationUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 30px;font-size:14px;font-weight:800;color:#111827;text-decoration:none;border-radius:10px;">
            Verify Email
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 16px 0;font-size:13px;line-height:1.6;color:#cbd5e1;">
      <strong>Expiration notice:</strong> This verification link will expire in <strong>${expiresHours} hours</strong> and can only be used once.
    </p>
    <p style="margin:0 0 8px 0;font-size:12px;color:#94a3b8;">
      If the button above does not work, copy and paste or click the fallback URL below:
    </p>
    <div style="background-color:#0b1220;border:1px solid #1e293b;border-radius:8px;padding:12px;word-break:break-all;font-size:12px;">
      <a href="${verificationUrl}" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;text-decoration:underline;">${verificationUrl}</a>
    </div>
  `

  const html = renderEmailShell({
    appUrl,
    heading: 'Welcome to VYAYAM AI — Verify Your Email',
    bodyHtml,
    footerNote: `If you did not initiate gym onboarding on VYAYAM AI, you can safely ignore this email. © ${new Date().getFullYear()} VYAYAM AI.`,
  })

  const text = `Welcome to VYAYAM AI, ${params.name || 'Gym Owner'}!\n\nVerify your email address to continue onboarding for ${params.gymName} (link expires in ${expiresHours} hours):\n${verificationUrl}`

  return dispatchEmail({ to: params.email, subject, html, text })
}

/**
 * 2. Welcome Email (sent after successful email verification)
 */
export async function sendWelcomeEmail(params: {
  email: string
  name: string
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const safeName = escapeHtml(params.name || 'Gym Owner')
  const subject = 'Welcome to VYAYAM AI — Your Account is Verified'
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${safeName}</strong>,</p>
    <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      Your email address is now verified. Sign in to complete your gym onboarding, invite trainers, and manage member analytics.
    </p>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0;">
      <tr>
        <td align="center" style="border-radius:10px;background-color:#e8e840;">
          <a href="${appUrl}/login" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:800;color:#111827;text-decoration:none;border-radius:10px;">
            Sign In to Portal
          </a>
        </td>
      </tr>
    </table>
  `
  const html = renderEmailShell({
    appUrl,
    heading: 'Email Verified — Welcome Aboard!',
    bodyHtml,
  })
  const text = `Hi ${params.name || 'Gym Owner'},\n\nYour email is verified! Sign in at ${appUrl}/login to set up your gym.`
  return dispatchEmail({ to: params.email, subject, html, text })
}

/**
 * 3. Reusable Password Reset Email
 */
export async function sendPasswordResetEmail(params: {
  email: string
  name: string
  resetUrl: string
  expiresMinutes?: number
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const safeName = escapeHtml(params.name || 'Gym Owner')
  const expiresMinutes = params.expiresMinutes ?? 30
  const subject = 'Reset Your Password – VYAYAM AI'
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${safeName}</strong>,</p>
    <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      We received a request to reset your VYAYAM AI account password. This link expires in <strong>${expiresMinutes} minutes</strong>.
    </p>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0;">
      <tr>
        <td align="center" style="border-radius:10px;background-color:#e8e840;">
          <a href="${params.resetUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:800;color:#111827;text-decoration:none;border-radius:10px;">
            Reset Password
          </a>
        </td>
      </tr>
    </table>
  `
  const html = renderEmailShell({
    appUrl,
    heading: 'Password Reset Request',
    bodyHtml,
  })
  const text = `Hi ${params.name || 'Gym Owner'},\n\nReset your password within ${expiresMinutes} minutes: ${params.resetUrl}`
  return dispatchEmail({ to: params.email, subject, html, text })
}

/**
 * 4. Payment Confirmation Email
 */
export async function sendSubscriptionPaymentEmail(params: {
  email: string
  name: string
  gymName: string
  planName: string
  billingCycle: string
  amountInr: number
  paymentId: string
  orderId?: string | null
  subscriptionId?: string | null
  expiryDate: Date
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const safeName = escapeHtml(params.name || 'Gym Owner')
  const safeGym = escapeHtml(params.gymName)
  const formattedExpiry = params.expiryDate.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })

  const subject = `Payment Confirmed: ${params.planName} Plan – VYAYAM AI`
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${safeName}</strong>,</p>
    <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      Your payment for <strong style="color:#ffffff;">${safeGym}</strong> has been verified and your <strong style="color:#e8e840;">${escapeHtml(params.planName)}</strong> (${escapeHtml(params.billingCycle)}) subscription is now active.
    </p>
    <div style="background-color:#0b1220;border:1px solid #1e293b;border-radius:10px;padding:16px;font-size:13px;line-height:1.8;color:#cbd5e1;">
      <div><strong>Amount Paid:</strong> ₹${params.amountInr.toLocaleString('en-IN')}</div>
      <div><strong>Payment ID:</strong> ${escapeHtml(params.paymentId)}</div>
      ${params.subscriptionId ? `<div><strong>Subscription ID:</strong> ${escapeHtml(params.subscriptionId)}</div>` : ''}
      ${params.orderId ? `<div><strong>Order ID:</strong> ${escapeHtml(params.orderId)}</div>` : ''}
      <div><strong>Active Until:</strong> ${formattedExpiry}</div>
    </div>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0;">
      <tr>
        <td align="center" style="border-radius:10px;background-color:#e8e840;">
          <a href="${appUrl}/subscription" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:800;color:#111827;text-decoration:none;border-radius:10px;">
            View Subscription
          </a>
        </td>
      </tr>
    </table>
  `
  const html = renderEmailShell({
    appUrl,
    heading: 'Subscription Payment Confirmed',
    bodyHtml,
  })
  const text = `Payment confirmed for ${params.gymName} (${params.planName} - ${params.billingCycle}). Amount: ₹${params.amountInr}. Payment ID: ${params.paymentId}. Valid until: ${formattedExpiry}.`
  return dispatchEmail({ to: params.email, subject, html, text })
}

/**
 * 5. Subscription Renewal Notification Email
 */
export async function sendSubscriptionRenewalEmail(params: {
  email: string
  name: string
  gymName: string
  planName: string
  amountInr: number
  paymentId: string
  nextExpiryDate: Date
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const formattedExpiry = params.nextExpiryDate.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
  const subject = `Subscription Renewed: ${params.planName} – VYAYAM AI`
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${escapeHtml(params.name || 'Gym Owner')}</strong>,</p>
    <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      Your recurring subscription for <strong style="color:#ffffff;">${escapeHtml(params.gymName)}</strong> (${escapeHtml(params.planName)}) has been renewed for ₹${params.amountInr.toLocaleString('en-IN')}.
    </p>
    <p style="margin:0;font-size:13px;color:#cbd5e1;"><strong>Payment ID:</strong> ${escapeHtml(params.paymentId)} · <strong>Next Billing / Expiry:</strong> ${formattedExpiry}</p>
  `
  const html = renderEmailShell({ appUrl, heading: 'Subscription Renewed', bodyHtml })
  const text = `Your ${params.planName} subscription for ${params.gymName} has renewed (₹${params.amountInr}, Payment ID: ${params.paymentId}). Next expiry: ${formattedExpiry}.`
  return dispatchEmail({ to: params.email, subject, html, text })
}

/**
 * 6. Subscription Expiry Reminder Email
 */
export async function sendSubscriptionExpiryReminderEmail(params: {
  email: string
  name: string
  gymName: string
  planName: string
  expiryDate: Date
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const formattedExpiry = params.expiryDate.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
  const subject = `Action Required: ${params.gymName} Subscription Expiring Soon`
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${escapeHtml(params.name || 'Gym Owner')}</strong>,</p>
    <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      Your <strong style="color:#ffffff;">${escapeHtml(params.planName)}</strong> subscription for <strong style="color:#ffffff;">${escapeHtml(params.gymName)}</strong> is scheduled to expire on <strong style="color:#e8e840;">${formattedExpiry}</strong>.
    </p>
    <table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0;">
      <tr>
        <td align="center" style="border-radius:10px;background-color:#e8e840;">
          <a href="${appUrl}/subscription" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:800;color:#111827;text-decoration:none;border-radius:10px;">
            Renew Subscription
          </a>
        </td>
      </tr>
    </table>
  `
  const html = renderEmailShell({ appUrl, heading: 'Subscription Expiry Reminder', bodyHtml })
  const text = `Your ${params.planName} subscription for ${params.gymName} expires on ${formattedExpiry}. Renew at ${appUrl}/subscription.`
  return dispatchEmail({ to: params.email, subject, html, text })
}

/**
 * 7. Contact Inquiry Confirmation Email
 */
export async function sendContactInquiryEmail(params: {
  name: string
  email: string
  phone?: string | null
  subject: string
  message: string
}): Promise<EmailSendResult> {
  const appUrl = getAppBaseUrl()
  const bodyHtml = `
    <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">Hi <strong style="color:#ffffff;">${escapeHtml(params.name)}</strong>,</p>
    <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
      Thank you for reaching out regarding <strong style="color:#ffffff;">${escapeHtml(params.subject)}</strong>. Our team will contact you shortly.
    </p>
    <div style="border-left:3px solid #e8e840;padding-left:12px;font-size:13px;color:#cbd5e1;">${escapeHtml(params.message)}</div>
  `
  const html = renderEmailShell({ appUrl, heading: 'We Received Your Inquiry', bodyHtml })
  const text = `Hi ${params.name},\n\nThank you for contacting VYAYAM AI regarding "${params.subject}".`
  return dispatchEmail({
    to: params.email,
    subject: `Inquiry Received: ${params.subject} – VYAYAM AI`,
    html,
    text,
  })
}
