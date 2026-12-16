// Detail state for one record: hydrated fetch plus an optimistic
// patchFields helper that applies the change locally, PATCHes, and rolls
// back to the previous snapshot if the server rejects it.

import type { MaybeRefOrGetter } from 'vue'
import type { RecordCapabilities, RecordDetail } from '../../client/types'

export type { RecordCapabilities, RecordDetail }

export function useRecordsRecord(typeKey: MaybeRefOrGetter<string>, id: MaybeRefOrGetter<string>) {
  const record = ref<RecordDetail | null>(null)
  const pending = ref(false)
  const error = ref<string | null>(null)

  const url = () => `/api/records/entries/${toValue(typeKey)}/${toValue(id)}`

  async function refresh(): Promise<void> {
    if (!toValue(typeKey) || !toValue(id)) return
    pending.value = true
    try {
      record.value = await $fetch<RecordDetail>(url())
      error.value = null
    } catch (err) {
      error.value = recordsErrorMessage(err, 'Failed to load record')
    } finally {
      pending.value = false
    }
  }

  /**
   * PATCHes { fields: partial } with an optimistic local update. Scalar
   * values land in `fields` (and mirror onto name/status when those keys
   * are patched); the server response then replaces the whole record, so
   * multi-value list payloads self-correct on success. Throws on failure
   * after rolling back — callers surface the error (e.g. a toast).
   * `confirmShare` resends a write refused for sharing the record with a
   * newly named assignee (see useRecordsShareConfirm). `optimistic` gives the
   * local values to show for a partial that isn't one (a list op).
   */
  async function patchFields(
    partial: Record<string, unknown>,
    opts: { confirmShare?: boolean, optimistic?: Record<string, unknown> } = {}
  ): Promise<RecordDetail> {
    const prev = record.value
    if (prev) {
      record.value = {
        ...prev,
        fields: { ...prev.fields, ...(opts.optimistic ?? partial) },
        name: 'name' in partial ? String(partial.name ?? '') : prev.name,
        status: 'status' in partial ? (partial.status as string | null) : prev.status
      }
    }
    try {
      const res = await $fetch<RecordDetail>(url(), {
        method: 'PATCH',
        body: { fields: partial, ...(opts.confirmShare ? { confirmShare: true } : {}) }
      })
      record.value = res
      return res
    } catch (err) {
      record.value = prev
      throw err
    }
  }

  watch(
    () => [toValue(typeKey), toValue(id)],
    () => {
      refresh()
    },
    { immediate: true }
  )

  return { record, pending, error, refresh, patchFields }
}
