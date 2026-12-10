import { describe, it, expect } from 'vitest'
import { registerReauthMethod } from '../../server/utils/reauth-method-registry'

const method = (id: string) => ({ id, label: 'x', icon: 'i-lucide-x', available: async () => true, start: async () => ({ message: 'x' }) })

describe('registerReauthMethod', () => {
  it('refuses ids that are not lowercase letters, digits and single hyphens', () => {
    for (const id of ['', 'email:link', 'Email', 'a b', 'a/b', '-a', 'a--b']) {
      expect(() => registerReauthMethod(method(id))).toThrow(/Step-up method id/)
    }
    expect(() => registerReauthMethod(method('email-link-2'))).not.toThrow()
  })
})
