// A short confetti burst from both bottom corners, drawn on a throwaway
// full-screen canvas. Does nothing when the user prefers reduced motion.

const COLORS = ['#f43f5e', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#facc15']
const COUNT_PER_SIDE = 80
const DURATION_MS = 2600

interface Piece {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  angle: number
  spin: number
  wobble: number
}

export function fireConfetti() {
  if (typeof window === 'undefined') return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

  const dpr = window.devicePixelRatio || 1
  const w = window.innerWidth
  const h = window.innerHeight
  const canvas = document.createElement('canvas')
  canvas.width = w * dpr
  canvas.height = h * dpr
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: `${w}px`,
    height: `${h}px`,
    pointerEvents: 'none',
    zIndex: '9999'
  })
  document.body.appendChild(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.remove()
    return
  }
  ctx.scale(dpr, dpr)

  const pieces: Piece[] = []
  for (const side of [-1, 1]) {
    for (let i = 0; i < COUNT_PER_SIDE; i++) {
      // Aim up and inward from each corner, fanned across ~35°.
      const angle = (-Math.PI / 2) + side * -(0.25 + Math.random() * 0.6)
      const speed = h * (0.022 + Math.random() * 0.014)
      pieces.push({
        x: side < 0 ? 0 : w,
        y: h,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 6 + Math.random() * 6,
        color: COLORS[Math.floor(Math.random() * COLORS.length)]!,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.3,
        wobble: Math.random() * Math.PI * 2
      })
    }
  }

  const start = performance.now()
  let last = start
  function frame(now: number) {
    const elapsed = now - start
    const dt = Math.min((now - last) / 16.67, 3)
    last = now
    ctx!.clearRect(0, 0, w, h)
    const fade = Math.max(0, 1 - Math.max(0, elapsed - DURATION_MS * 0.6) / (DURATION_MS * 0.4))
    for (const p of pieces) {
      p.vy += 0.35 * dt
      p.vx *= 0.985 ** dt
      p.vy *= 0.985 ** dt
      p.wobble += 0.1 * dt
      p.x += (p.vx + Math.sin(p.wobble) * 0.6) * dt
      p.y += p.vy * dt
      p.angle += p.spin * dt
      ctx!.save()
      ctx!.globalAlpha = fade
      ctx!.translate(p.x, p.y)
      ctx!.rotate(p.angle)
      ctx!.fillStyle = p.color
      // Scaling one axis by the wobble makes each piece look like it flips.
      ctx!.fillRect(-p.size / 2, -p.size / 4, p.size, (p.size / 2) * Math.cos(p.wobble))
      ctx!.restore()
    }
    if (elapsed < DURATION_MS) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}
