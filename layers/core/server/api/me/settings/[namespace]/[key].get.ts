// GET /api/me/settings/:namespace/:key — the caller's value of a registered
// user setting (their override, else the default).
export default defineEventHandler(event => withUserSettingsContext(event, async (tx, userId) => {
  const def = userSettingFromRoute(event)
  return { value: await getUserSetting(tx, userId, def.namespace, def.key) }
}))
