import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/core'
import metadata from 'libphonenumber-js/metadata.min.json'

export interface CountryOption {
  code: CountryCode
  name: string
  dialCode: string
  flag: string
  example: string
}

export const COUNTRY_OPTIONS: CountryOption[] = [
  { code: 'IN', name: 'India', dialCode: '+91', flag: '🇮🇳', example: '9876543210' },
  { code: 'US', name: 'United States', dialCode: '+1', flag: '🇺🇸', example: '4155552671' },
  { code: 'GB', name: 'United Kingdom', dialCode: '+44', flag: '🇬🇧', example: '7911123456' },
  { code: 'AE', name: 'United Arab Emirates', dialCode: '+971', flag: '🇦🇪', example: '501234567' },
  { code: 'SG', name: 'Singapore', dialCode: '+65', flag: '🇸🇬', example: '81234567' },
  { code: 'AU', name: 'Australia', dialCode: '+61', flag: '🇦🇺', example: '412345678' },
  { code: 'CA', name: 'Canada', dialCode: '+1', flag: '🇨🇦', example: '6045551234' },
  { code: 'DE', name: 'Germany', dialCode: '+49', flag: '🇩🇪', example: '15123456789' },
]

export const ALLOWED_COUNTRY_CODES = COUNTRY_OPTIONS.map((c) => c.code)

export interface PhoneValidationResult {
  isValid: boolean
  e164: string | null
  country: CountryCode
  error?: string
}

/**
 * Validates and normalizes a phone number into E.164 format according to the selected country.
 * Shared on both frontend and backend.
 */
export function validateAndNormalizePhone(
  rawInput: string,
  selectedCountry: CountryCode = 'IN'
): PhoneValidationResult {
  const trimmed = (rawInput || '').trim()
  if (!trimmed) {
    return {
      isValid: false,
      e164: null,
      country: selectedCountry,
      error: 'Phone number is required.',
    }
  }

  // Reject characters outside digits, spaces, hyphens, parentheses, and leading +
  if (!/^[+\d\s\-()]+$/.test(trimmed)) {
    return {
      isValid: false,
      e164: null,
      country: selectedCountry,
      error: 'Phone number contains invalid characters.',
    }
  }

  const parsed = parsePhoneNumberFromString(trimmed, selectedCountry, metadata)
  if (!parsed) {
    return {
      isValid: false,
      e164: null,
      country: selectedCountry,
      error: `Please enter a valid ${selectedCountry === 'IN' ? '10-digit Indian mobile' : selectedCountry} phone number.`,
    }
  }

  // Enforce strict match to the selected country
  if (parsed.country && parsed.country !== selectedCountry) {
    return {
      isValid: false,
      e164: null,
      country: selectedCountry,
      error: `Phone number does not match the selected country (${selectedCountry}).`,
    }
  }

  if (!parsed.isValid()) {
    return {
      isValid: false,
      e164: null,
      country: selectedCountry,
      error:
        selectedCountry === 'IN'
          ? 'Please enter a valid 10-digit Indian mobile number (e.g., 9876543210).'
          : `Incomplete or invalid phone number for ${selectedCountry}.`,
    }
  }

  // Additional strict Indian mobile validation: +91 followed by 10-digit mobile starting with 6-9
  if (selectedCountry === 'IN') {
    const national = parsed.nationalNumber
    if (!/^[6-9]\d{9}$/.test(national)) {
      return {
        isValid: false,
        e164: null,
        country: 'IN',
        error: 'Indian mobile numbers must be 10 digits starting with 6, 7, 8, or 9.',
      }
    }
  }

  return {
    isValid: true,
    e164: parsed.number,
    country: selectedCountry,
  }
}
