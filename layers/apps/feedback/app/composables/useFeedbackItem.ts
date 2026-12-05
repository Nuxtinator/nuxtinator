import type { FeedbackItemInfo } from '../utils/feedback-types'

const inflight = new Map<string, Promise<void>>()

// What the feedback layer holds about one item (what the person wrote, who
// they are), shared by the item page, its submission panel and its message
// composer, so they load it once.
export function useFeedbackItem(recordId: MaybeRefOrGetter<string>) {
  const infos = useState<Record<string, FeedbackItemInfo | undefined>>('feedback-item-info', () => ({}))
  const errors = useState<Record<string, string | undefined>>('feedback-item-error', () => ({}))

  const info = computed(() => infos.value[toValue(recordId)] ?? null)
  const error = computed(() => errors.value[toValue(recordId)] ?? null)

  async function load(force = false): Promise<void> {
    const id = toValue(recordId)
    if (!id || (!force && infos.value[id])) return
    const running = inflight.get(id)
    if (running && !force) return running
    const p = $fetch<FeedbackItemInfo>(`/api/feedback/items/${id}/info`)
      .then((res) => {
        infos.value = { ...infos.value, [id]: res }
        errors.value = { ...errors.value, [id]: undefined }
      })
      .catch((err: any) => {
        errors.value = { ...errors.value, [id]: err?.data?.statusMessage || 'Failed to load this feedback' }
      })
      .finally(() => inflight.delete(id))
    inflight.set(id, p)
    return p
  }

  return { info, error, load }
}
