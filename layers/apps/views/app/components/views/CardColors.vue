<script setup lang="ts">
// The tab's "Color" button and its rules: each rule is a color and a filter,
// and a card takes the color of the first rule it matches, so rules reorder
// by dragging. Edits stay a draft, kept across closing the popover, until
// Save or Cancel. People who can't change the rules see them read-only.
import { isRecordsFilterGroup, recordsFilterOpsFor } from '#records'
import type { RecordsFieldSetting, RecordsFilterGroup, RecordsFilterNode, RecordsFilterRule } from '#records/client'
import type { ViewsColorRule } from '../../utils/views-types'

const props = defineProps<{
  rules: ViewsColorRule[]
  fields: RecordsFieldSetting[]
  readonly?: boolean
  saving?: boolean
  /** Where a tags field's rule gets its suggestions; null leaves it free text. */
  tagSuggestUrl?: (fieldKey: string) => string | null
}>()

const emit = defineEmits<{
  save: [rules: ViewsColorRule[]]
}>()

const open = ref(false)
const draft = ref<ViewsColorRule[]>([])
const dirty = ref(false)

watch(open, (v) => {
  if (v && !dirty.value) draft.value = structuredClone(toRaw(props.rules))
})

const filterFields = computed(() => recordsFilterFields(props.fields).map(f =>
  f.kind === 'tags' && props.tagSuggestUrl ? { ...f, suggestUrl: props.tagSuggestUrl(f.key) } : f))

const MATCH_ITEMS = [
  { label: 'all', value: 'all' },
  { label: 'any', value: 'any' }
]

function change(fn: () => void) {
  fn()
  dirty.value = true
}

function newCondition(): RecordsFilterRule {
  const first = filterFields.value[0]!
  return recordsEmptyRule(first, recordsFilterOpsFor(first)[0]!)
}

function addColor() {
  const used = new Set(draft.value.map(r => r.color))
  const color = VIEWS_CARD_COLORS.find(c => !used.has(c)) ?? VIEWS_CARD_COLORS[0]
  change(() => draft.value.push({ color, filter: { match: 'all', rules: [newCondition()] } }))
}

function removeColor(index: number) {
  change(() => draft.value.splice(index, 1))
}

function setColor(rule: ViewsColorRule, color: ViewsColorRule['color']) {
  change(() => {
    rule.color = color
  })
}

function addCondition(group: RecordsFilterGroup) {
  change(() => group.rules.push(newCondition()))
}

function addGroup(filter: RecordsFilterGroup) {
  change(() => filter.rules.push({ match: 'any', rules: [newCondition()] }))
}

function setNode(group: RecordsFilterGroup, index: number, node: RecordsFilterNode) {
  change(() => group.rules.splice(index, 1, node))
}

function setMatch(group: RecordsFilterGroup, match: 'all' | 'any') {
  change(() => {
    group.match = match
  })
}

// A group left empty goes with its last condition, and a color with its last one.
function removeNode(ruleIndex: number, group: RecordsFilterGroup, index: number) {
  change(() => {
    const filter = draft.value[ruleIndex]!.filter
    group.rules.splice(index, 1)
    if (group !== filter && group.rules.length === 0) {
      const at = filter.rules.indexOf(group)
      if (at >= 0) filter.rules.splice(at, 1)
    }
    if (filter.rules.length === 0) draft.value.splice(ruleIndex, 1)
  })
}

// --- reorder by dragging the grip -------------------------------------------

const dragFrom = ref<number | null>(null)
const dropAt = ref<number | null>(null)

function onDragStart(event: DragEvent, index: number) {
  dragFrom.value = index
  const box = (event.target as HTMLElement).closest('[data-color-rule]')
  if (box && event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
    event.dataTransfer.setDragImage(box, 12, 12)
  }
}

function onDragOver(event: DragEvent, index: number) {
  if (dragFrom.value === null) return
  event.preventDefault()
  dropAt.value = index
}

function onDrop(index: number) {
  const from = dragFrom.value
  dragFrom.value = null
  dropAt.value = null
  if (from === null || from === index) return
  change(() => {
    const [moved] = draft.value.splice(from, 1)
    draft.value.splice(index, 0, moved!)
  })
}

function onDragEnd() {
  dragFrom.value = null
  dropAt.value = null
}

// --- save -------------------------------------------------------------------

const complete = computed(() => draft.value.every(r => r.filter.rules.length > 0 && recordsFilterComplete(r.filter)))

function save() {
  if (!complete.value) return
  emit('save', structuredClone(toRaw(draft.value)))
  dirty.value = false
  open.value = false
}

function cancel() {
  dirty.value = false
  open.value = false
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start' }"
  >
    <UButton
      icon="i-lucide-palette"
      :variant="rules.length > 0 ? 'soft' : 'ghost'"
      :color="rules.length > 0 ? 'primary' : 'neutral'"
      size="sm"
    >
      Color{{ rules.length > 0 ? ` · ${rules.length}` : '' }}
    </UButton>

    <template #content>
      <div class="w-[min(48rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto p-4 space-y-3">
        <div class="flex items-center gap-1 text-sm font-medium">
          Card colors
          <InfoTip text="A card takes the color of the first rule it matches. Drag rules to change which comes first. Rules with Me color each person's own cards for them." />
        </div>

        <p
          v-if="draft.length === 0"
          class="text-sm text-(--ui-text-muted)"
        >
          No colors. Every card shows plain.
        </p>

        <div
          v-for="(rule, i) in draft"
          :key="i"
          data-color-rule
          class="flex items-start gap-2 rounded-lg"
          :class="dropAt === i && dragFrom !== i ? 'ring-2 ring-(--ui-primary)' : ''"
          @dragover="onDragOver($event, i)"
          @drop.prevent="onDrop(i)"
        >
          <span
            v-if="!readonly"
            draggable="true"
            class="mt-2 flex text-(--ui-text-dimmed) cursor-grab active:cursor-grabbing"
            aria-label="Drag to reorder"
            @dragstart="onDragStart($event, i)"
            @dragend="onDragEnd"
          >
            <UIcon
              name="i-lucide-grip-vertical"
              class="size-4"
            />
          </span>

          <span
            v-if="readonly"
            class="mt-2 size-4 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20"
            :class="VIEWS_CARD_COLOR_STYLES[rule.color].dot"
            :title="VIEWS_CARD_COLOR_STYLES[rule.color].label"
          />
          <UPopover v-else>
            <button
              type="button"
              class="mt-2 size-4 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20"
              :class="VIEWS_CARD_COLOR_STYLES[rule.color].dot"
              :aria-label="`Color: ${VIEWS_CARD_COLOR_STYLES[rule.color].label}`"
            />
            <template #content>
              <div class="grid grid-cols-5 gap-2 p-2">
                <button
                  v-for="c in VIEWS_CARD_COLORS"
                  :key="c"
                  type="button"
                  class="size-6 rounded-full ring-offset-2 ring-offset-(--ui-bg)"
                  :class="[VIEWS_CARD_COLOR_STYLES[c].dot, c === rule.color ? 'ring-2 ring-(--ui-text)' : '']"
                  :aria-label="VIEWS_CARD_COLOR_STYLES[c].label"
                  :title="VIEWS_CARD_COLOR_STYLES[c].label"
                  @click="setColor(rule, c)"
                />
              </div>
            </template>
          </UPopover>

          <div class="flex-1 min-w-0 rounded-lg border border-(--ui-border) bg-(--ui-bg-elevated)/50 p-3 space-y-2">
            <div
              v-if="rule.filter.rules.length > 1"
              class="flex items-center gap-2 text-sm"
            >
              <span>Cards matching</span>
              <USelect
                :model-value="rule.filter.match"
                :items="MATCH_ITEMS"
                size="sm"
                class="w-20"
                :disabled="readonly"
                @update:model-value="setMatch(rule.filter, $event as 'all' | 'any')"
              />
              <span>of these:</span>
            </div>

            <template
              v-for="(node, j) in rule.filter.rules"
              :key="j"
            >
              <div
                v-if="isRecordsFilterGroup(node)"
                class="rounded-lg border border-(--ui-border) p-2 space-y-2"
              >
                <div class="flex items-center gap-2 text-sm">
                  <span>Matching</span>
                  <USelect
                    :model-value="node.match"
                    :items="MATCH_ITEMS"
                    size="sm"
                    class="w-20"
                    :disabled="readonly"
                    @update:model-value="setMatch(node, $event as 'all' | 'any')"
                  />
                  <span>of:</span>
                </div>
                <RecordsFilterRuleRow
                  v-for="(cond, k) in node.rules"
                  :key="k"
                  :rule="cond as RecordsFilterRule"
                  :fields="filterFields"
                  :readonly="readonly"
                  @update:rule="setNode(node, k, $event)"
                  @remove="removeNode(i, node, k)"
                />
                <UButton
                  v-if="!readonly"
                  icon="i-lucide-plus"
                  variant="ghost"
                  size="xs"
                  @click="addCondition(node)"
                >
                  Add condition
                </UButton>
              </div>
              <RecordsFilterRuleRow
                v-else
                :rule="node"
                :fields="filterFields"
                :readonly="readonly"
                @update:rule="setNode(rule.filter, j, $event)"
                @remove="removeNode(i, rule.filter, j)"
              />
            </template>

            <div
              v-if="!readonly"
              class="flex gap-1"
            >
              <UButton
                icon="i-lucide-plus"
                variant="ghost"
                size="xs"
                @click="addCondition(rule.filter)"
              >
                Add condition
              </UButton>
              <UButton
                icon="i-lucide-brackets"
                variant="ghost"
                size="xs"
                color="neutral"
                @click="addGroup(rule.filter)"
              >
                Add group
              </UButton>
            </div>
          </div>

          <UButton
            v-if="!readonly"
            icon="i-lucide-trash-2"
            variant="ghost"
            color="neutral"
            size="sm"
            class="mt-1"
            aria-label="Remove color"
            @click="removeColor(i)"
          />
        </div>

        <div class="flex items-center gap-2 pt-1">
          <UButton
            v-if="!readonly"
            icon="i-lucide-plus"
            variant="outline"
            color="neutral"
            size="sm"
            :disabled="filterFields.length === 0"
            @click="addColor"
          >
            Add color
          </UButton>
          <span class="flex-1" />
          <UButton
            variant="ghost"
            :disabled="saving"
            @click="cancel"
          >
            {{ readonly ? 'Close' : 'Cancel' }}
          </UButton>
          <UButton
            v-if="!readonly"
            :loading="saving"
            :disabled="!complete || !dirty"
            @click="save"
          >
            Save
          </UButton>
        </div>
      </div>
    </template>
  </UPopover>
</template>
