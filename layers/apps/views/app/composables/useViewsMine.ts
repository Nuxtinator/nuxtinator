// The boards' Mine switch: the viewer's cards stand out and list their open
// tasks. Each browser remembers it across boards.
const STORAGE_KEY = 'nuxtinator:views-mine'

export function useViewsMine() {
  const mine = useState<boolean>('views-mine', () => {
    if (!import.meta.client) return false
    try {
      return localStorage.getItem(STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })

  function set(on: boolean) {
    mine.value = on
    try {
      if (on) localStorage.setItem(STORAGE_KEY, '1')
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Storage unavailable: the choice lasts for this page load only.
    }
  }

  return { mine: readonly(mine), set }
}
