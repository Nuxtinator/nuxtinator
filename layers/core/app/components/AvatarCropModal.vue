<script setup lang="ts">
// Crop step for a new avatar: the chosen image fills a square with a circle
// over it, the person drags it into place and zooms with the slider (or the
// mouse wheel), and Save hands back a square image of what the circle shows.
//   <AvatarCropModal v-model:open :file :types @crop="file => …">
// `types` are the image types the endpoint accepts; the result keeps a JPEG
// as JPEG and turns anything else into PNG (when accepted) so transparency
// stays. An animated GIF keeps only its first frame.
const props = defineProps<{
  file: File | null
  types: string[]
}>()

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ crop: [file: File] }>()

// The square the image is framed in, in CSS pixels, and the largest side of
// the saved image. Avatars show at 64px at most, so 512 is plenty for
// high-density screens and keeps the file small.
const STAGE = 288
const OUTPUT = 512
const MAX_ZOOM = 4

const url = ref<string | null>(null)
const natural = reactive({ w: 0, h: 0 })
const zoom = ref(1)
const pos = reactive({ x: 0, y: 0 })
const image = ref<HTMLImageElement | null>(null)
const saving = ref(false)

watch(() => props.file, (file) => {
  if (url.value) URL.revokeObjectURL(url.value)
  url.value = file ? URL.createObjectURL(file) : null
  natural.w = 0
  natural.h = 0
}, { immediate: true })

onBeforeUnmount(() => {
  if (url.value) URL.revokeObjectURL(url.value)
})

// The scale at zoom 1, where the image's short side just fills the square.
const baseScale = computed(() => natural.w && natural.h ? STAGE / Math.min(natural.w, natural.h) : 1)
const scale = computed(() => baseScale.value * zoom.value)

// Keeps the image covering the whole square, so the circle never shows an edge.
function clamp() {
  const w = natural.w * scale.value
  const h = natural.h * scale.value
  pos.x = Math.min(0, Math.max(STAGE - w, pos.x))
  pos.y = Math.min(0, Math.max(STAGE - h, pos.y))
}

function onLoad(event: Event) {
  const img = event.target as HTMLImageElement
  natural.w = img.naturalWidth
  natural.h = img.naturalHeight
  zoom.value = 1
  // Start centred.
  pos.x = (STAGE - natural.w * baseScale.value) / 2
  pos.y = (STAGE - natural.h * baseScale.value) / 2
}

// Zooms around the square's centre, so what's in the middle stays there.
function setZoom(next: number) {
  const z = Math.min(MAX_ZOOM, Math.max(1, next))
  const old = scale.value
  const cx = (STAGE / 2 - pos.x) / old
  const cy = (STAGE / 2 - pos.y) / old
  zoom.value = z
  pos.x = STAGE / 2 - cx * scale.value
  pos.y = STAGE / 2 - cy * scale.value
  clamp()
}

const zoomModel = computed({
  get: () => zoom.value,
  set: (v: number) => setZoom(v)
})

function onWheel(event: WheelEvent) {
  setZoom(zoom.value * Math.exp(-event.deltaY * 0.002))
}

let drag: { id: number, x: number, y: number, px: number, py: number } | null = null

function onPointerDown(event: PointerEvent) {
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, px: pos.x, py: pos.y }
}

function onPointerMove(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  pos.x = drag.px + event.clientX - drag.x
  pos.y = drag.py + event.clientY - drag.y
  clamp()
}

function onPointerUp(event: PointerEvent) {
  if (drag?.id === event.pointerId) drag = null
}

// Arrow keys move the image too, for anyone not using a pointer.
function onKeydown(event: KeyboardEvent) {
  const step = event.shiftKey ? 20 : 5
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step]
  }
  const move = moves[event.key]
  if (move) {
    event.preventDefault()
    pos.x += move[0]
    pos.y += move[1]
    clamp()
  } else if (event.key === '+' || event.key === '=') {
    setZoom(zoom.value + 0.1)
  } else if (event.key === '-') {
    setZoom(zoom.value - 0.1)
  }
}

const outputType = computed(() => {
  if (props.file?.type === 'image/jpeg' && props.types.includes('image/jpeg')) return 'image/jpeg'
  if (props.types.includes('image/png')) return 'image/png'
  return props.types[0] || 'image/png'
})

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

async function save() {
  if (!image.value || !natural.w || !props.file) return
  saving.value = true
  try {
    // The part of the image under the square, in the image's own pixels.
    const side = STAGE / scale.value
    const sx = -pos.x / scale.value
    const sy = -pos.y / scale.value
    const size = Math.max(1, Math.min(OUTPUT, Math.round(side)))
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    if (outputType.value === 'image/jpeg') {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, size, size)
    }
    ctx.drawImage(image.value, sx, sy, side, side, 0, 0, size, size)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, outputType.value, 0.9))
    if (!blob) throw new Error('Could not crop the image')
    const base = props.file.name.replace(/\.[^.]+$/, '') || 'avatar'
    emit('crop', new File([blob], `${base}.${EXT[blob.type] || 'png'}`, { type: blob.type }))
    open.value = false
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Position your picture"
    description="Drag to move it, and zoom with the slider."
    :ui="{ content: 'sm:max-w-sm' }"
  >
    <template #body>
      <div class="space-y-5">
        <div
          class="relative mx-auto overflow-hidden rounded-(--ui-radius) bg-(--ui-bg-accented) touch-none select-none cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-primary)"
          :style="{ width: `${STAGE}px`, height: `${STAGE}px` }"
          tabindex="0"
          role="application"
          aria-label="Picture position. Drag or use the arrow keys to move it, plus and minus to zoom."
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @wheel.prevent="onWheel"
          @keydown="onKeydown"
        >
          <img
            v-if="url"
            ref="image"
            :src="url"
            alt=""
            draggable="false"
            class="absolute top-0 left-0 max-w-none origin-top-left pointer-events-none"
            :class="natural.w ? '' : 'invisible'"
            :style="{
              width: `${natural.w}px`,
              height: `${natural.h}px`,
              transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})`
            }"
            @load="onLoad"
          >
          <!-- Dims what falls outside the circle. -->
          <div class="absolute inset-0 rounded-full pointer-events-none shadow-[0_0_0_9999px_rgb(0_0_0/0.55)] ring-2 ring-white/80" />
        </div>
        <div class="flex items-center gap-3">
          <UIcon
            name="i-lucide-zoom-out"
            class="size-4 shrink-0 text-(--ui-text-muted)"
          />
          <USlider
            v-model="zoomModel"
            :min="1"
            :max="MAX_ZOOM"
            :step="0.01"
            aria-label="Zoom"
            class="flex-1"
          />
          <UIcon
            name="i-lucide-zoom-in"
            class="size-4 shrink-0 text-(--ui-text-muted)"
          />
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton
          color="neutral"
          variant="ghost"
          :disabled="saving"
          @click="open = false"
        >
          Cancel
        </UButton>
        <UButton
          :loading="saving"
          :disabled="!natural.w"
          @click="save"
        >
          Save
        </UButton>
      </div>
    </template>
  </UModal>
</template>
