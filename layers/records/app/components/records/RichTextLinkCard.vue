<script setup lang="ts">
// The small card that opens under a link or "#" chip clicked in rich text, as
// Google Docs does: what it points at, with Open, Open in a new tab and Copy
// link. A page of this site opens in the same tab; another site in a new one.
import type { RecordsLinkTarget } from '../../composables/useRecordsRichTextChips'

const props = defineProps<{
  target: RecordsLinkTarget | null
}>()

const emit = defineEmits<{ close: [] }>()

const toast = useToast()
const router = useRouter()
const { types, ensureTypes } = useRecordsTypes()
watch(() => props.target, (t) => {
  if (t?.kind === 'record') ensureTypes().catch(() => {})
})

const open = computed({
  get: () => !!props.target,
  set: (v: boolean) => {
    if (!v) emit('close')
  }
})

const sameSite = computed(() => !!props.target?.href.startsWith('/'))
const type = computed(() => props.target?.typeKey ? types.value.find(t => t.key === props.target!.typeKey) : undefined)
const icon = computed(() => props.target?.kind === 'record'
  ? type.value?.icon ?? 'i-lucide-hash'
  : sameSite.value ? 'i-lucide-link' : /^mailto:/i.test(props.target?.href ?? '') ? 'i-lucide-mail' : 'i-lucide-globe')
const absoluteUrl = computed(() => {
  const t = props.target
  if (!t) return ''
  if (t.inApp) return new URL(router.resolve(t.href).href, window.location.origin).href
  return sameSite.value ? new URL(t.href, window.location.origin).href : t.href
})
const caption = computed(() => {
  const t = props.target
  if (!t) return ''
  if (t.kind === 'record') return type.value?.labelSingular ?? 'Card'
  if (/^mailto:/i.test(t.href)) return t.href.slice(7)
  try {
    const url = new URL(absoluteUrl.value)
    return url.host + (url.pathname === '/' ? '' : url.pathname)
  } catch {
    return t.href
  }
})

function openHere() {
  const t = props.target
  if (!t) return
  emit('close')
  if (t.inApp) navigateTo(t.href)
  else if (sameSite.value) window.location.assign(t.href)
  else window.open(t.href, '_blank', 'noopener,noreferrer')
}

function openNewTab() {
  if (!props.target) return
  window.open(absoluteUrl.value, '_blank', 'noopener,noreferrer')
  emit('close')
}

async function copy() {
  try {
    await navigator.clipboard.writeText(absoluteUrl.value)
    toast.add({ title: 'Link copied', color: 'success' })
  } catch {
    toast.add({ title: 'Could not copy the link', color: 'error' })
  }
  emit('close')
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :reference="target?.el"
    :content="{ side: 'bottom', align: 'start', sideOffset: 6, onOpenAutoFocus: (e: Event) => e.preventDefault(), onCloseAutoFocus: (e: Event) => e.preventDefault() }"
    :ui="{ content: 'w-80 p-1' }"
  >
    <template #content>
      <div
        v-if="target"
        class="flex items-center gap-2 pl-2"
        data-testid="records-link-card"
      >
        <UIcon
          :name="icon"
          class="size-4 shrink-0 text-(--ui-text-muted)"
        />
        <button
          type="button"
          class="flex-1 min-w-0 text-left py-1 cursor-pointer group"
          :title="target.kind === 'link' ? absoluteUrl : undefined"
          @click="openHere"
        >
          <span class="block truncate text-sm font-medium text-(--ui-primary) group-hover:underline">{{ target.label }}</span>
          <span class="block truncate text-xs text-(--ui-text-muted)">{{ caption }}</span>
        </button>
        <UTooltip
          v-if="!/^mailto:/i.test(target.href)"
          text="Open in new tab"
        >
          <UButton
            icon="i-lucide-external-link"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Open in new tab"
            @click="openNewTab"
          />
        </UTooltip>
        <UTooltip text="Copy link">
          <UButton
            icon="i-lucide-copy"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Copy link"
            @click="copy"
          />
        </UTooltip>
      </div>
    </template>
  </UPopover>
</template>
