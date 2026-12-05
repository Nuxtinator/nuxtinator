// Extra rules a host app sets for an organization's slug and name, on top of
// the built-in ones (`validateSlug`, the name's minimum length). The tenancy
// routes that create an org or change its slug or name run them on the new
// value and answer 400 with the first message a rule returns. Register from a
// Nitro plugin:
//
//   registerOrgSlugRule(slug => BLOCKED.has(slug) ? `"${slug}" is not available.` : null)

export interface OrgRuleContext {
  // The org being changed; null while one is being created.
  orgId: string | null
}

// Returns an error message for a value the host refuses, or null.
export type OrgRule = (value: string, ctx: OrgRuleContext) => string | null | Promise<string | null>

const _slugRules: OrgRule[] = []
const _nameRules: OrgRule[] = []

export function registerOrgSlugRule(rule: OrgRule): void {
  _slugRules.push(rule)
}

export function registerOrgNameRule(rule: OrgRule): void {
  _nameRules.push(rule)
}

async function firstError(rules: OrgRule[], value: string, ctx: OrgRuleContext): Promise<string | null> {
  for (const rule of rules) {
    const error = await rule(value, ctx)
    if (error) return error
  }
  return null
}

export function checkOrgSlugRules(slug: string, ctx: OrgRuleContext): Promise<string | null> {
  return firstError(_slugRules, slug, ctx)
}

export function checkOrgNameRules(name: string, ctx: OrgRuleContext): Promise<string | null> {
  return firstError(_nameRules, name, ctx)
}
