// Per-user settings: the third scope of the settings store, beside org
// (`getSetting`) and host (`getHostSetting`) settings. Code declares each
// setting with `registerUserSetting({ namespace, key, default, parse, perOrg })`;
// `core_user_settings` holds only the values a user chose. Reads merge the two
// through `defineSettings`, so a setting with no row reads as its default and a
// row whose setting isn't registered is ignored.
//
// The table's RLS keys every row on `app.current_user`, so callers run inside a
// transaction that sets it: both tenant kernels do, and `withUserSettingsContext`
// does for the /api/me/settings routes. With tenancy, a `perOrg` setting is
// kept under the transaction's org (`app.current_org`) and any other has one
// row with no org; without tenancy there is no org column and both are one
// value per user.

import type { H3Event } from 'h3'
import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import { withOrgContext } from '#tenant/server'
import { db } from './database'
import { runTransaction } from './after-commit'
import { requireAuth } from './auth'
import { hasOauthBearer, sessionOnly } from './bearer-auth'
import { defineSettings, type DbClient } from './settings'
import { getRegisteredUserSetting, getRegisteredUserSettings, type UserSettingDef } from './settings-registry'

interface UserSettingRow {
  key: string
  value: unknown
  org_id: string | null
}

export interface UserSettingValue {
  key: string
  value: unknown
}

function tenancyEnabled(): boolean {
  try {
    return useRuntimeConfig().public.tenancy === true
  } catch {
    return false
  }
}

async function currentOrg(tx: DbClient): Promise<string | null> {
  const res = await sql<{ org: string | null }>`select nullif(current_setting('app.current_org', true), '') as org`.execute(tx)
  return res.rows[0]?.org ?? null
}

// The org a setting's row is kept under: the transaction's org for a per-org
// setting with tenancy, else none.
async function rowOrg(tx: DbClient, def: UserSettingDef): Promise<string | null> {
  if (!def.perOrg || !tenancyEnabled()) return null
  const org = await currentOrg(tx)
  if (!org) {
    throw new Error(`[settings] "${def.namespace}:${def.key}" is kept per org and needs a transaction with an org`)
  }
  return org
}

// Every registered user setting in a namespace for `ctx.userId`, merged with
// the user's override (or its default when there is none).
export function userSettingsReader(namespace: string) {
  return defineSettings<UserSettingDef, UserSettingRow, UserSettingValue>({
    loadDefaults: () => getRegisteredUserSettings(namespace),
    loadOverrides: async (tx, ctx) => {
      if (!ctx.userId) throw new Error('userSettingsReader requires ctx.userId')
      const multi = tenancyEnabled()
      const rows = await tx
        .selectFrom('core_user_settings')
        .select(['key', 'value', multi ? sql<string | null>`org_id`.as('org_id') : sql<null>`null`.as('org_id')])
        .where('user_id', '=', ctx.userId)
        .where('namespace', '=', namespace)
        .execute()
      const org = multi ? await currentOrg(tx) : null
      const out = new Map<string, UserSettingRow>()
      for (const row of rows) {
        const def = getRegisteredUserSetting(namespace, row.key)
        if (!def) continue
        const wanted = multi && def.perOrg ? org : null
        if (multi && (row.org_id ?? null) !== wanted) continue
        out.set(row.key, row as UserSettingRow)
      }
      return out
    },
    keyOf: def => def.key,
    merge: (def, row) => {
      const raw = row ? row.value : def!.default
      return { key: def!.key, value: def!.parse ? def!.parse(raw) : raw }
    }
  })
}

// One user setting's effective value. Throws if it isn't registered.
export async function getUserSetting<T = unknown>(
  tx: DbClient,
  userId: string,
  namespace: string,
  key: string
): Promise<T> {
  requireUserSetting(namespace, key)
  const values = await userSettingsReader(namespace)(tx, { userId })
  return values.find(v => v.key === key)!.value as T
}

// Stores the user's value, coerced through the setting's `parse` (which may
// throw to refuse it), and returns what was stored.
export async function setUserSetting<T = unknown>(
  tx: DbClient,
  userId: string,
  namespace: string,
  key: string,
  value: unknown
): Promise<T> {
  const def = requireUserSetting(namespace, key)
  const parsed = def.parse ? def.parse(value) : value
  // ::text before ::jsonb stops postgres-js encoding the JSON string a second time.
  const json = sql`${JSON.stringify(parsed ?? null)}::text::jsonb`

  if (!tenancyEnabled()) {
    await sql`
      insert into core_user_settings (user_id, namespace, key, value)
      values (${userId}, ${namespace}, ${key}, ${json})
      on conflict (user_id, namespace, key) do update set value = excluded.value, updated_at = now()
    `.execute(tx)
    return parsed as T
  }

  const org = await rowOrg(tx, def)
  if (org) {
    await sql`
      insert into core_user_settings (user_id, org_id, namespace, key, value)
      values (${userId}, ${org}::uuid, ${namespace}, ${key}, ${json})
      on conflict (user_id, org_id, namespace, key) where org_id is not null
      do update set value = excluded.value, updated_at = now()
    `.execute(tx)
  } else {
    await sql`
      insert into core_user_settings (user_id, namespace, key, value)
      values (${userId}, ${namespace}, ${key}, ${json})
      on conflict (user_id, namespace, key) where org_id is null
      do update set value = excluded.value, updated_at = now()
    `.execute(tx)
  }
  return parsed as T
}

// Drops the user's value so reads fall back to the default.
export async function clearUserSetting(
  tx: DbClient,
  userId: string,
  namespace: string,
  key: string
): Promise<void> {
  const def = requireUserSetting(namespace, key)
  let q = tx
    .deleteFrom('core_user_settings')
    .where('user_id', '=', userId)
    .where('namespace', '=', namespace)
    .where('key', '=', key)
  if (tenancyEnabled()) {
    const org = await rowOrg(tx, def)
    q = q.where(org ? sql<boolean>`org_id = ${org}::uuid` : sql<boolean>`org_id is null`)
  }
  await q.execute()
}

function requireUserSetting(namespace: string, key: string): UserSettingDef {
  const def = getRegisteredUserSetting(namespace, key)
  if (!def) {
    throw new Error(
      `[settings] "${namespace}:${key}" is not a registered user setting — declare it with registerUserSetting() in a layer plugin`
    )
  }
  return def
}

// The registered user setting a /api/me/settings/:namespace/:key route names:
// 404 for anything else, 400 for a per-org one on a request without an org.
export function userSettingFromRoute(event: H3Event): UserSettingDef {
  const def = getRegisteredUserSetting(getRouterParam(event, 'namespace') ?? '', getRouterParam(event, 'key') ?? '')
  if (!def) throw createError({ statusCode: 404, statusMessage: 'Unknown setting' })
  if (def.perOrg && tenancyEnabled() && !event.context.orgId) {
    throw createError({ statusCode: 400, statusMessage: 'This setting is kept per organization. Send the X-Active-Org header.' })
  }
  return def
}

// The signed-in user of a session request; OAuth tokens get 403.
export function requireUserSettingsCaller(event: H3Event): string {
  if (hasOauthBearer(event)) {
    throw createError({ statusCode: 403, statusMessage: 'This route does not accept OAuth tokens.' })
  }
  return requireAuth(event).userId
}

// Runs `fn` for the signed-in user with `app.current_user` set: in the
// request's org when it names one (both GUCs, through the tenant kernel),
// else in a transaction of its own. Session only.
export async function withUserSettingsContext<T>(
  event: H3Event,
  fn: (tx: Transaction<Database>, userId: string) => Promise<T>
): Promise<T> {
  const userId = requireUserSettingsCaller(event)
  if (event.context.orgId) {
    return await withOrgContext(sessionOnly(event), (tx, ctx) => fn(tx, ctx.userId))
  }
  return await runTransaction(db, async (tx) => {
    await sql`select set_config('app.current_user', ${userId}, true)`.execute(tx)
    return await fn(tx, userId)
  })
}
