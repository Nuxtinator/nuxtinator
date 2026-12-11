<script setup lang="ts">
// Word-level diff of two texts: the full text with removed words struck
// through in red and added words highlighted in green. With `anchors`, each
// line of `after` starts with an empty marker carrying its offset in `after`,
// so a linked editor can line its scroll position up with the diff.
import { diffWords } from 'diff'

const props = defineProps<{ before: string, after: string, anchors?: boolean }>()

interface Segment { text: string, kind: 'added' | 'removed' | 'same', anchor?: number }

const segments = computed<Segment[]>(() => {
  const out: Segment[] = []
  let offset = 0
  for (const chunk of diffWords(props.before, props.after)) {
    const kind = chunk.added ? 'added' : chunk.removed ? 'removed' : 'same'
    if (kind === 'removed' || !props.anchors) {
      out.push({ text: chunk.value, kind })
      if (kind !== 'removed') offset += chunk.value.length
      continue
    }
    for (const line of chunk.value.split(/(?<=\n)/)) {
      out.push({ text: line, kind })
      offset += line.length
      if (line.endsWith('\n')) out.push({ text: '', kind, anchor: offset })
    }
  }
  return out
})

const classes = {
  added: 'rounded-sm bg-(--ui-success)/15 text-(--ui-success)',
  removed: 'rounded-sm bg-(--ui-error)/15 text-(--ui-error) line-through',
  same: ''
}
</script>

<template>
  <div class="whitespace-pre-wrap font-mono">
    <template v-for="(seg, i) in segments" :key="i">
      <span v-if="seg.anchor !== undefined" :data-anchor="seg.anchor" />
      <span v-else :class="classes[seg.kind]" v-text="seg.text" />
    </template>
  </div>
</template>
