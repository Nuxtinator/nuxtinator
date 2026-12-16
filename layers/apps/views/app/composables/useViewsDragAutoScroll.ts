// Scrolls a container while a drag hovers near its top or bottom edge (left or
// right for axis 'x'), or past it, since a native drag doesn't let the wheel or
// trackpad scroll it.
import type { Ref } from 'vue'

const EDGE = 64
const MAX_SPEED = 1200
// dragover keeps firing while the pointer rests, so a long silence means the
// drag ended somewhere that never told this container.
const STALE_MS = 1000

export function useViewsDragAutoScroll(el: Ref<HTMLElement | null>, axis: 'x' | 'y' = 'y') {
  let speed = 0
  let carry = 0
  let frame: number | null = null
  let lastFrame = 0
  let lastSeen = 0

  function stop() {
    speed = 0
    carry = 0
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
  }

  function tick(now: number) {
    const target = el.value
    if (!target || speed === 0 || now - lastSeen > STALE_MS) {
      stop()
      return
    }
    carry += speed * Math.min(now - lastFrame, 50) / 1000
    const step = Math.trunc(carry)
    if (step) {
      if (axis === 'x') target.scrollLeft += step
      else target.scrollTop += step
      carry -= step
    }
    lastFrame = now
    frame = requestAnimationFrame(tick)
  }

  /** Call on every dragover: sets the speed from how close the pointer is to an edge. */
  function update(event: DragEvent) {
    const target = el.value
    if (!target) return
    const rect = target.getBoundingClientRect()
    const horizontal = axis === 'x'
    const edge = Math.min(EDGE, (horizontal ? rect.width : rect.height) / 3)
    const fromStart = horizontal ? event.clientX - rect.left : event.clientY - rect.top
    const fromEnd = horizontal ? rect.right - event.clientX : rect.bottom - event.clientY
    if (fromStart < edge) speed = -MAX_SPEED * Math.min(1, (edge - fromStart) / edge)
    else if (fromEnd < edge) speed = MAX_SPEED * Math.min(1, (edge - fromEnd) / edge)
    else speed = 0
    lastSeen = performance.now()
    if (speed !== 0 && frame === null) {
      lastFrame = lastSeen
      frame = requestAnimationFrame(tick)
    }
  }

  onBeforeUnmount(stop)

  return { update, stop }
}
