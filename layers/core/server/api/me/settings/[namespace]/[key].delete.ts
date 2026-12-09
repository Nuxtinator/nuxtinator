// DELETE /api/me/settings/:namespace/:key — drops the caller's value so the
// setting reads as its default again; returns that default.
export default defineEventHandler(event => withUserSettingsContext(event, async (tx, userId) => {
  const def = userSettingFromRoute(event)
  await clearUserSetting(tx, userId, def.namespace, def.key)
  return { value: await getUserSetting(tx, userId, def.namespace, def.key) }
}))
