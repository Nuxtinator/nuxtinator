<script setup lang="ts">
// A reviewer's edit of a suggestion: the text box and its diff side by side
// (stacked on narrow screens), scrolled together so both show the same part
// of the text. Lines are matched through offset markers in a hidden copy of
// the text box and in the diff.
const props = defineProps<{ before: string, label: string }>()
const draft = defineModel<string>({ required: true })

const editor = ref<HTMLTextAreaElement | null>(null)
const mirror = ref<HTMLDivElement | null>(null)
const diff = ref<HTMLDivElement | null>(null)
const mirrorWidth = ref(0)

// The draft split into lines, each line after the first preceded by a
// marker with its offset in the draft (the same offsets the diff marks).
const mirrorSegments = computed(() => {
  const out: Array<{ text: string } | { anchor: number }> = []
  let offset = 0
  for (const line of draft.value.split(/(?<=\n)/)) {
    out.push({ text: line })
    offset += line.length
    if (line.endsWith('\n')) out.push({ anchor: offset })
  }
  return out
})

function anchorTops(root: HTMLElement | null): Map<number, number> {
  const tops = new Map<number, number>()
  root?.querySelectorAll<HTMLElement>('[data-anchor]').forEach((el) => {
    tops.set(Number(el.dataset.anchor), el.offsetTop)
  })
  return tops
}

// Matching vertical positions in the two panes: [editor y, diff y] pairs,
// in text order, from the top of each pane's content to its bottom.
let pairs: Array<[number, number]> | null = null
function measure(): Array<[number, number]> {
  if (pairs) return pairs
  const ed = editor.value
  const df = diff.value
  if (!ed || !df) return []
  const edTops = anchorTops(mirror.value)
  const dfTops = anchorTops(df)
  const out: Array<[number, number]> = [[0, 0]]
  for (const [offset, edTop] of edTops) {
    const dfTop = dfTops.get(offset)
    const last = out[out.length - 1]!
    if (dfTop !== undefined && edTop >= last[0] && dfTop >= last[1]) out.push([edTop, dfTop])
  }
  out.push([Math.max(ed.scrollHeight, out[out.length - 1]![0]), Math.max(df.scrollHeight, out[out.length - 1]![1])])
  pairs = out
  return out
}

function interpolate(y: number, from: 0 | 1): number {
  const to = from === 0 ? 1 : 0
  const list = measure()
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1]!
    const b = list[i]!
    if (y <= b[from] || i === list.length - 1) {
      const span = b[from] - a[from]
      const t = span > 0 ? Math.min(1, Math.max(0, (y - a[from]) / span)) : 0
      return a[to] + t * (b[to] - a[to])
    }
  }
  return y
}

// The pane last scrolled by code, so its own scroll event doesn't echo back.
let echo: HTMLElement | null = null

function sync(source: 'editor' | 'diff') {
  const src = source === 'editor' ? editor.value : diff.value
  const dst = source === 'editor' ? diff.value : editor.value
  if (!src || !dst) return
  const srcMax = src.scrollHeight - src.clientHeight
  const dstMax = dst.scrollHeight - dst.clientHeight
  const target = src.scrollTop >= srcMax - 1
    ? dstMax
    : interpolate(src.scrollTop, source === 'editor' ? 0 : 1)
  const next = Math.round(Math.min(dstMax, Math.max(0, target)))
  if (Math.abs(dst.scrollTop - next) < 1) return
  echo = dst
  dst.scrollTop = next
}

function onScroll(source: 'editor' | 'diff') {
  const el = source === 'editor' ? editor.value : diff.value
  if (el && echo === el) {
    echo = null
    return
  }
  echo = null
  sync(source)
}

function remeasure() {
  pairs = null
  if (editor.value) mirrorWidth.value = editor.value.clientWidth
}

watch([draft, () => props.before], () => {
  pairs = null
  // Typing changes the diff's height, so keep it on the spot being edited.
  sync('editor')
}, { flush: 'post' })

let observer: ResizeObserver | null = null
onMounted(() => {
  remeasure()
  observer = new ResizeObserver(() => {
    remeasure()
    nextTick(() => sync('editor'))
  })
  if (editor.value) observer.observe(editor.value)
  if (diff.value) observer.observe(diff.value)
  editor.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="grid lg:grid-cols-2 border-b border-(--ui-border)">
    <div class="min-w-0 lg:border-r border-(--ui-border)">
      <div class="px-3 py-1.5 text-xs font-medium text-(--ui-text-muted) border-b border-(--ui-border)">
        Edit
      </div>
      <div class="relative h-80 lg:h-[min(70vh,48rem)] overflow-hidden">
        <textarea
          ref="editor"
          v-model="draft"
          :aria-label="label"
          class="absolute inset-0 w-full h-full p-3 font-mono text-sm outline-none bg-(--ui-bg) resize-none"
          @scroll="onScroll('editor')"
        />
        <div
          ref="mirror"
          aria-hidden="true"
          class="invisible absolute top-0 left-0 p-3 font-mono text-sm whitespace-pre-wrap pointer-events-none"
          :style="{ width: `${mirrorWidth}px`, overflowWrap: 'break-word' }"
        >
          <template v-for="(seg, i) in mirrorSegments" :key="i">
            <span v-if="'anchor' in seg" :data-anchor="seg.anchor" />
            <span v-else v-text="seg.text" />
          </template>
        </div>
      </div>
    </div>
    <div class="min-w-0 border-t lg:border-t-0 border-(--ui-border)">
      <div class="px-3 py-1.5 text-xs font-medium text-(--ui-text-muted) border-b border-(--ui-border)">
        Changes
      </div>
      <div
        ref="diff"
        class="relative h-80 lg:h-[min(70vh,48rem)] overflow-auto px-3 py-2 text-sm"
        @scroll="onScroll('diff')"
      >
        <ContextTextDiff :before="before" :after="draft" anchors />
      </div>
    </div>
  </div>
</template>
