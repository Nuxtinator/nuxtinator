// Mounts the feedback web component on every client-side page render.
// No-op when `runtimeConfig.public.feedbackProjectId` is empty — set the
// FEEDBACK_PROJECT_ID env var (or NUXT_PUBLIC_FEEDBACK_PROJECT_ID) in
// dev/.env to a project UUID from /feedback to enable the widget.

export default defineNuxtPlugin(() => {
  const config = useRuntimeConfig()
  const projectId = (config.public.feedbackProjectId as string | undefined) ?? ''
  const mode = (config.public.feedbackMode as string | undefined) ?? ''
  if (!projectId) return
  if (typeof window === 'undefined') return

  // Idempotent: rerun-safe across HMR / route changes.
  if (!document.querySelector('script[data-feedback-widget]')) {
    const s = document.createElement('script')
    s.src = '/js/feedback-web-component.iife.js'
    s.async = true
    s.dataset.feedbackWidget = '1'
    document.head.appendChild(s)
  }

  if (document.querySelector('feedback-web-component')) return

  const slot = document.createElement('div')
  slot.className = 'feedback-widget-slot'
  // z-index 40 sits above normal page chrome (~10-30). The third-party-host
  // CSS in slot.css uses a much higher value (~2147483000) because it needs
  // to sit above arbitrary host-page content; in-app we control the
  // stacking context.
  Object.assign(slot.style, {
    position: 'fixed',
    bottom: '0',
    right: '0',
    zIndex: '40'
  } as Partial<CSSStyleDeclaration>)

  const el = document.createElement('feedback-web-component')
  el.setAttribute('profile-config', JSON.stringify({
    profile: 'chat-bubble',
    projectId,
    apiBase: window.location.origin,
    enabled: true,
    ...(mode ? { mode } : {})
  }))
  slot.appendChild(el)
  document.body.appendChild(slot)

  // An open modal closes, or pulls focus back, on pointer, focus and Escape
  // events from outside it, which the widget is. These document listeners
  // are added before any modal's, so stopping the widget's events here keeps
  // the modal open and lets the widget take focus while one is showing.
  const inWidget = (node: EventTarget | null) => node instanceof Node && slot.contains(node)
  for (const type of ['pointerdown', 'focusin', 'keydown']) {
    document.addEventListener(type, (event) => {
      if (event.composedPath().includes(slot)) event.stopImmediatePropagation()
    })
  }
  document.addEventListener('focusout', (event) => {
    if (inWidget(event.relatedTarget)) event.stopImmediatePropagation()
  })
})
