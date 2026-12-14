// Provider HTTP errors: an empty account is named as such and not retried,
// whichever way the provider reports it; other statuses keep their mapping.
import { describe, it, expect } from 'vitest'
import { providerHttpError } from '../../server/utils/ai-provider-errors'
import { isRetryableAiError } from '../../server/utils/ai-retry'

const OUT_OF_CREDITS = 'The OpenRouter account is out of credits. An admin needs to add credits before AI features work again.'

describe('providerHttpError', () => {
  it('reports an empty account from each provider as out of credits, not retried', () => {
    const cases: Array<[number, string, string]> = [
      [402, '{"error":{"message":"Insufficient credits. Add more using https://openrouter.ai/settings/credits","code":402}}', 'OpenRouter'],
      [400, '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}', 'Anthropic'],
      [429, '{"error":{"message":"You exceeded your current quota.","type":"insufficient_quota","code":"insufficient_quota"}}', 'OpenAI']
    ]
    for (const [status, detail, label] of cases) {
      const err = providerHttpError(status, detail, label)
      expect(err.statusCode).toBe(402)
      expect(err.statusMessage).toBe(OUT_OF_CREDITS.replace('OpenRouter', label))
      expect(isRetryableAiError(err)).toBe(false)
    }
  })

  it('keeps rate limits and 5xx retryable, auth failures and other 4xx as before', () => {
    expect(providerHttpError(429, '{"error":{"type":"rate_limit_exceeded"}}', 'OpenAI').statusCode).toBe(502)
    expect(providerHttpError(503, '', 'Anthropic').statusCode).toBe(502)
    expect(providerHttpError(401, '', 'OpenRouter').statusMessage).toBe('AI provider auth failed — check the server logs.')
    expect(providerHttpError(400, '{"error":{"message":"bad request"}}', 'OpenRouter').statusMessage).toBe('AI request was rejected — check the server logs.')
  })
})
