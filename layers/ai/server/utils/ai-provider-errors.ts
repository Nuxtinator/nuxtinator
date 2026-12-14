// Maps a provider's non-2xx answer onto the error the caller sees. Only 502s
// are retried (see ai-retry.ts), so an empty account is reported at once.
import { createError } from 'h3'

// OpenRouter answers 402, Anthropic 400 "credit balance is too low", OpenAI
// 429 with code `insufficient_quota`.
export function isOutOfCredits(status: number, detail: string): boolean {
  return status === 402
    || /insufficient_quota|credit balance is too low/i.test(detail)
}

export function providerHttpError(status: number, detail: string, providerLabel: string) {
  if (isOutOfCredits(status, detail)) {
    return createError({
      statusCode: 402,
      statusMessage: `The ${providerLabel} account is out of credits. An admin needs to add credits before AI features work again.`
    })
  }
  if (status === 429 || status >= 500) {
    return createError({ statusCode: 502, statusMessage: 'The AI provider is busy. Try again in a moment.' })
  }
  if (status === 401 || status === 403) {
    return createError({ statusCode: 500, statusMessage: 'AI provider auth failed — check the server logs.' })
  }
  return createError({ statusCode: 500, statusMessage: 'AI request was rejected — check the server logs.' })
}
