<script setup lang="ts">
// Toolbar button for text color and highlight: a popover with a row of
// swatches for each, and a way back to none. Applies to the selection, or to
// what is typed next when nothing is selected. Like the link popover, it stays
// inside the editor's own element, so using it doesn't count as leaving the
// field.
import type { Editor } from '@tiptap/vue-3'
import {
  RECORDS_EDITOR_COLORS,
  RECORDS_EDITOR_COLOR_LABELS,
  RECORDS_HIGHLIGHT_BG,
  RECORDS_TEXT_COLOR,
  type RecordsEditorColor
} from '#records/editor'

const props = defineProps<{
  editor: Editor
}>()

const open = ref(false)

const textColor = computed(() => props.editor.isActive('textColor') ? props.editor.getAttributes('textColor').color as RecordsEditorColor : null)
const highlight = computed(() => props.editor.isActive('highlight') ? props.editor.getAttributes('highlight').color as RecordsEditorColor : null)
const active = computed(() => !!textColor.value || !!highlight.value)

function setText(color: RecordsEditorColor | null) {
  const chain = props.editor.chain().focus()
  if (color) chain.setRecordsTextColor(color).run()
  else chain.unsetRecordsTextColor().run()
}

function setHighlight(color: RecordsEditorColor | null) {
  const chain = props.editor.chain().focus()
  if (color) chain.setRecordsHighlight(color).run()
  else chain.unsetRecordsHighlight().run()
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :portal="false"
    :content="{ onOpenAutoFocus: (e: Event) => e.preventDefault() }"
    :ui="{ content: 'z-10' }"
  >
    <UTooltip text="Color and highlight">
      <UButton
        icon="i-lucide-highlighter"
        color="neutral"
        variant="ghost"
        active-color="primary"
        active-variant="soft"
        size="sm"
        :active="active"
        aria-label="Color and highlight"
      />
    </UTooltip>
    <template #content>
      <div class="p-2 space-y-2 text-xs">
        <div>
          <p class="mb-1 text-(--ui-text-muted)">
            Text
          </p>
          <div class="flex items-center gap-1">
            <UTooltip text="Default">
              <button
                type="button"
                class="size-7 rounded-md border border-(--ui-border) flex items-center justify-center font-semibold"
                :class="!textColor ? 'ring-2 ring-(--ui-primary)' : ''"
                aria-label="Default text color"
                @click="setText(null)"
              >
                A
              </button>
            </UTooltip>
            <UTooltip
              v-for="c in RECORDS_EDITOR_COLORS"
              :key="c"
              :text="RECORDS_EDITOR_COLOR_LABELS[c]"
            >
              <button
                type="button"
                class="size-7 rounded-md border border-(--ui-border) flex items-center justify-center font-semibold"
                :class="textColor === c ? 'ring-2 ring-(--ui-primary)' : ''"
                :style="{ color: RECORDS_TEXT_COLOR[c] }"
                :aria-label="`${RECORDS_EDITOR_COLOR_LABELS[c]} text`"
                @click="setText(c)"
              >
                A
              </button>
            </UTooltip>
          </div>
        </div>
        <div>
          <p class="mb-1 text-(--ui-text-muted)">
            Highlight
          </p>
          <div class="flex items-center gap-1">
            <UTooltip text="None">
              <button
                type="button"
                class="size-7 rounded-md border border-(--ui-border) flex items-center justify-center text-(--ui-text-muted)"
                :class="!highlight ? 'ring-2 ring-(--ui-primary)' : ''"
                aria-label="No highlight"
                @click="setHighlight(null)"
              >
                <UIcon
                  name="i-lucide-ban"
                  class="size-4"
                />
              </button>
            </UTooltip>
            <UTooltip
              v-for="c in RECORDS_EDITOR_COLORS"
              :key="c"
              :text="RECORDS_EDITOR_COLOR_LABELS[c]"
            >
              <button
                type="button"
                class="size-7 rounded-md border border-(--ui-border)"
                :class="highlight === c ? 'ring-2 ring-(--ui-primary)' : ''"
                :style="{ backgroundColor: RECORDS_HIGHLIGHT_BG[c] }"
                :aria-label="`${RECORDS_EDITOR_COLOR_LABELS[c]} highlight`"
                @click="setHighlight(c)"
              />
            </UTooltip>
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>
