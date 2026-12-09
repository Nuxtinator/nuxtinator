// PUT /api/me/settings/:namespace/:key { value } — stores the caller's value
// of a registered user setting, normalized by its `parse`, and returns it.
import { readBodyWithLimit } from '#core/server/utils/request-body'

const MAX_BODY_BYTES = 64 * 1024

export default defineEventHandler(async (event) => {
  requireUserSettingsCaller(event)
  userSettingFromRoute(event)
  const raw = await readBodyWithLimit(event, MAX_BODY_BYTES, 'Setting value too large')
  let body: unknown
  try {
    body = JSON.parse(raw.toString('utf8'))
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Body must be JSON' })
  }
  if (!body || typeof body !== 'object' || !('value' in body)) {
    throw createError({ statusCode: 400, statusMessage: 'Body must be { value }' })
  }
  const def = userSettingFromRoute(event)
  let value: unknown
  try {
    value = def.parse ? def.parse((body as { value: unknown }).value) : (body as { value: unknown }).value
  } catch (err) {
    throw createError({ statusCode: 400, statusMessage: err instanceof Error ? err.message : 'Invalid value' })
  }
  return await withUserSettingsContext(event, async (tx, userId) => ({
    value: await setUserSetting(tx, userId, def.namespace, def.key, value)
  }))
})
