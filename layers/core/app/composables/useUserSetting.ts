import { useMaybeActiveOrg } from '#tenant'

// The signed-in user's value of a setting registered on the server with
// `registerUserSetting`: their own choice, else the code default. `value` is
// undefined until the first load. `save` stores a value and `reset` drops the
// user's choice; both update `value` with what the server returns. Refetches
// when the org changes, since a per-org setting has one value per org.
export function useUserSetting<T>(namespace: string, key: string) {
  const { slug } = useMaybeActiveOrg()
  const url = `/api/me/settings/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`
  const { data, pending, error, refresh } = useAsyncData<{ value: T }>(
    () => `user-setting-${namespace}-${key}-${slug.value ?? ''}`,
    () => $fetch<{ value: T }>(url),
    { watch: [slug] }
  )

  const value = computed<T | undefined>(() => data.value?.value)

  async function save(next: T): Promise<T> {
    const res = await $fetch<{ value: T }>(url, { method: 'PUT', body: { value: next } })
    data.value = res
    return res.value
  }

  async function reset(): Promise<T> {
    const res = await $fetch<{ value: T }>(url, { method: 'DELETE' })
    data.value = res
    return res.value
  }

  return { value, pending, error, refresh, save, reset }
}
