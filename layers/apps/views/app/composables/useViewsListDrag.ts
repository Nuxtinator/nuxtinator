// Dragging a row to rearrange a landing-page list (people with views.pin).
// `list` names the list a drag belongs to, so a row drops only in its own
// list: a folder's views stay in that folder, and Everyone and Teams don't mix.
export function useViewsListDrag(list: () => string) {
  const state = useState<{ list: string, from: number, over: number | null } | null>('views:list-drag', () => null)

  const mine = () => state.value?.list === list()
  const isDragged = (i: number) => mine() && state.value!.from === i
  const isOver = (i: number) => mine() && state.value!.over === i && state.value!.from !== i

  function start(event: DragEvent, i: number) {
    event.stopPropagation()
    state.value = { list: list(), from: i, over: null }
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  }

  // A drag from another list passes through, so an outer list can take it.
  function over(event: DragEvent, i: number) {
    if (!mine()) return
    event.preventDefault()
    event.stopPropagation()
    if (state.value!.over !== i) state.value = { ...state.value!, over: i }
  }

  /** Ends a drop in this list; returns where the row moved from and to, or null. */
  function drop(event: DragEvent, i: number): [number, number] | null {
    if (!mine()) return null
    event.preventDefault()
    event.stopPropagation()
    const from = state.value!.from
    state.value = null
    return from === i ? null : [from, i]
  }

  function end() {
    state.value = null
  }

  return { isDragged, isOver, start, over, drop, end }
}

/** `order` with the item at `from` moved to `to`. */
export function viewsMoveItem<T>(order: T[], from: number, to: number): T[] {
  const next = [...order]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved!)
  return next
}
