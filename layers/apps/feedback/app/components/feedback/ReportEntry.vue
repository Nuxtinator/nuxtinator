<script setup lang="ts">
// The first card of a feedback item's conversation: what the person sent,
// who and when, their own words (read-only, never edited by the team), the
// page they were on, their screenshots, and their browser and device behind
// "Device details". Items the team filed themselves have none of this and
// show nothing.
import { httpPageUrl, type FeedbackItemInfo } from '../../utils/feedback-types'

const props = defineProps<{
  /** The timeline entry's data; the card reads the item itself. */
  entry?: unknown
  recordId: string
  recordType: string
}>()

const emit = defineEmits<{
  changed: []
}>()

const toast = useToast()
const { hasPermission } = usePermissions()
const { info, error, load } = useFeedbackItem(() => props.recordId)
watch(() => props.recordId, () => load(), { immediate: true })

const sub = computed(() => info.value?.submission ?? {})
const pageUrl = computed(() => httpPageUrl(sub.value.page_url))
const isIdea = computed(() => info.value?.type === 'idea')
const parts = computed(() => {
  const problem = sub.value.problem_description?.trim() ?? ''
  const fix = sub.value.suggested_fix?.trim() ?? ''
  const list = isIdea.value
    ? [{ label: 'Idea', text: fix }, { label: 'Problem it solves', text: problem }]
    : [{ label: 'Problem', text: problem }, { label: 'Suggested solution', text: fix }]
  return list.filter(p => p.text)
})
const shown = computed(() => !!info.value && (parts.value.length > 0 || !!info.value.submitter))

const verb = computed(() => {
  switch (info.value?.type) {
    case 'idea': return 'shared an idea'
    case 'bug': return 'reported a problem'
    default: return 'sent feedback'
  }
})

// What the widget recorded about the person's browser, in words: known
// details in a fixed order and readable form, any other plain value after
// them. Raw structures (the user agent string, brand lists) are never shown
// as such; the user agent is the Browser detail's tooltip.
interface ContextBit { key: string, label: string, value: string, title?: string }

function size(v: unknown): string | null {
  const o = v as { w?: unknown, h?: unknown } | null
  return o && typeof o === 'object' && typeof o.w === 'number' && typeof o.h === 'number' ? `${o.w}×${o.h}` : null
}

function capitalize(v: string): string {
  return v ? v[0]!.toUpperCase() + v.slice(1) : v
}

// The browser with its version: a named brand (Brave, Edge) wins over the
// engine the widget detected.
function browserText(ctx: Record<string, unknown>): string | null {
  const brands = Array.isArray(ctx.ua_brands) ? ctx.ua_brands as Array<{ brand?: unknown, version?: unknown }> : []
  const named = brands.filter(b => typeof b.brand === 'string' && !/not.?a.?brand|chromium/i.test(b.brand))
  const pick = named.find(b => b.brand !== 'Google Chrome') ?? named[0]
  if (pick) return `${String(pick.brand).replace(/^Google /, '')}${pick.version ? ` ${pick.version}` : ''}`
  return typeof ctx.browser === 'string' && ctx.browser ? ctx.browser : null
}

const KNOWN: Array<{ key: string, label: string, format: (v: unknown, ctx: Record<string, unknown>) => string | null }> = [
  { key: 'browser', label: 'Browser', format: (_v, ctx) => browserText(ctx) },
  { key: 'platform', label: 'System', format: v => typeof v === 'string' && v ? v : null },
  { key: 'os', label: 'System', format: v => typeof v === 'string' && v ? v : null },
  { key: 'device_type', label: 'Device', format: v => typeof v === 'string' && v ? capitalize(v) : null },
  { key: 'app', label: 'App version', format: v => v === null || v === undefined || v === '' ? null : String(v) },
  { key: 'viewport', label: 'Window', format: v => size(v) ?? (typeof v === 'string' ? v : null) },
  { key: 'screen', label: 'Screen', format: v => size(v) ?? (typeof v === 'string' ? v : null) },
  { key: 'dpr', label: 'Pixel ratio', format: v => typeof v === 'number' ? `${v}×` : null },
  { key: 'color_scheme', label: 'Theme', format: v => typeof v === 'string' && v ? capitalize(v) : null },
  { key: 'language', label: 'Language', format: v => typeof v === 'string' && v ? v : null },
  { key: 'timezone', label: 'Time zone', format: v => typeof v === 'string' && v ? v.replace(/_/g, ' ') : null },
  { key: 'connection', label: 'Connection', format: v => typeof v === 'string' && v ? v : null }
]
const HIDDEN = new Set(['user_agent', 'ua_brands', 'is_mobile', 'query', 'hash'])

const deviceOpen = ref(false)

const context = computed<ContextBit[]>(() => {
  const ctx = (sub.value.client_context ?? {}) as Record<string, unknown>
  const out: ContextBit[] = []
  const seen = new Set<string>()
  for (const k of KNOWN) {
    if (!(k.key in ctx) || seen.has(k.label)) continue
    const value = k.format(ctx[k.key], ctx)
    if (!value) continue
    seen.add(k.label)
    out.push({
      key: k.key,
      label: k.label,
      value,
      ...(k.key === 'browser' && typeof ctx.user_agent === 'string' ? { title: ctx.user_agent } : {})
    })
  }
  for (const [key, raw] of Object.entries(ctx)) {
    if (HIDDEN.has(key) || KNOWN.some(k => k.key === key)) continue
    if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') continue
    if (raw === '') continue
    out.push({ key, label: capitalize(key.replace(/_/g, ' ')), value: typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : String(raw) })
  }
  const locale = sub.value.locale
  if (locale && locale !== ctx.language) out.push({ key: 'locale', label: 'Locale', value: locale })
  return out
})

function pageLabel(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return url
  }
}

const who = computed(() => info.value?.submitter)
const avatar = computed(() => userAvatarProps({ id: who.value?.id ?? props.recordId, name: who.value?.name || null, email: who.value?.email }))

async function copyLink() {
  if (!who.value?.linkUrl) return
  await navigator.clipboard.writeText(who.value.linkUrl)
  toast.add({ title: 'Copied their feedback page link', description: 'Anyone with the link sees this person\'s open feedback and can reply as them.', color: 'success' })
}

const confirmAction = useConfirm()
async function newLink() {
  if (!who.value?.id) return
  if (!await confirmAction({
    title: 'Give them a new link?',
    description: 'Their current link stops working. They get the new one with your next message.',
    confirmLabel: 'Replace link'
  })) return
  try {
    const res = await $fetch<{ linkUrl: string }>(`/api/feedback/submitters/${who.value.id}/link`, { method: 'POST' })
    if (info.value?.submitter) info.value.submitter.linkUrl = res.linkUrl
    toast.add({ title: 'Their old link no longer works', color: 'success' })
  } catch (e: any) {
    toast.add({ title: 'Couldn\'t replace the link', description: e?.data?.statusMessage, color: 'error' })
  }
}

const editing = ref(false)
const canEdit = computed(() => hasPermission('feedback.write'))

const linkMenu = computed(() => [
  ...(canEdit.value
    ? [[{ label: who.value?.email ? 'Change name or email' : 'Add their email', icon: 'i-lucide-pencil', onSelect: () => { editing.value = true } }]]
    : []),
  ...(who.value?.linkUrl
    ? [[
        { label: 'Copy link to their page', icon: 'i-lucide-link', onSelect: copyLink },
        { label: 'Open their page', icon: 'i-lucide-external-link', to: who.value.linkUrl, target: '_blank' }
      ], [
        { label: 'Replace their link', icon: 'i-lucide-refresh-cw', onSelect: newLink }
      ]]
    : [])
])

const recordsTypePath = useRecordsTypePath()
const contact = computed(() => who.value?.contacts[0] ?? null)
const canAddContact = computed(() => !!who.value?.email && !contact.value && !!(who.value.contactActions.create || who.value.contactActions.link))
const addingContact = ref(false)

async function onContactSaved() {
  await load(true)
  emit('changed')
}

const lightbox = ref<FeedbackItemInfo['images'][number] | null>(null)
</script>

<template>
  <UAlert
    v-if="error"
    color="error"
    :title="error"
  />
  <section
    v-else-if="shown && info"
    class="flex gap-3 py-2"
    aria-label="What they sent"
  >
    <UAvatar
      v-bind="avatar"
      size="sm"
      class="shrink-0 mt-0.5 relative z-10 ring-4 ring-(--ui-bg)"
    />
    <div class="min-w-0 flex-1 rounded-lg border border-violet-300 dark:border-violet-800 overflow-hidden">
      <div class="flex items-center gap-2 flex-wrap px-3 py-1.5 bg-violet-50 dark:bg-violet-950/40 border-b border-violet-200 dark:border-violet-900">
        <span class="text-sm">
          <span class="font-medium text-(--ui-text-highlighted)">{{ who?.name || who?.email || 'Someone' }}</span>{{ ' ' }}<span class="text-(--ui-text-muted)">{{ verb }} · </span>
          <RelativeTime
            :value="info.createdAt"
            class="text-(--ui-text-muted)"
          />
        </span>
        <div
          v-if="who"
          class="ms-auto flex items-center gap-1 text-xs text-(--ui-text-muted)"
        >
          <span v-if="who.email">{{ who.email }}</span>
          <span v-else>No email left</span>
          <template v-if="who.openCount > 1">
            · {{ who.openCount }} open
          </template>
          <UButton
            v-if="contact"
            :to="recordsTypePath('contacts', contact.id)"
            :label="contact.name"
            icon="i-lucide-contact"
            color="neutral"
            variant="link"
            size="xs"
            class="min-w-0 max-w-48"
            :ui="{ label: 'truncate' }"
          />
          <UButton
            v-else-if="canAddContact"
            label="Add to contacts"
            icon="i-lucide-user-plus"
            color="neutral"
            variant="outline"
            size="xs"
            class="ms-1"
            @click="addingContact = true"
          />
          <UDropdownMenu
            v-if="linkMenu.length > 0"
            :items="linkMenu"
          >
            <UButton
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Who sent this"
            />
          </UDropdownMenu>
        </div>
      </div>

      <div class="px-3 py-3 space-y-3">
        <div
          v-for="p in parts"
          :key="p.label"
          class="space-y-0.5"
        >
          <div
            v-if="parts.length > 1"
            class="text-xs font-medium text-(--ui-text-muted)"
          >
            {{ p.label }}
          </div>
          <p class="text-[15px] leading-relaxed text-(--ui-text-highlighted) whitespace-pre-wrap break-words">
            {{ p.text }}
          </p>
        </div>

        <div
          v-if="pageUrl || info.images.length > 0"
          class="flex flex-wrap items-start gap-x-4 gap-y-2 text-[13px] text-(--ui-text-muted)"
        >
          <a
            v-if="pageUrl"
            :href="pageUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 text-(--ui-primary) hover:underline max-w-full"
          >
            <UIcon
              name="i-lucide-globe"
              class="size-3.5 shrink-0"
            />
            <span class="truncate">{{ pageLabel(pageUrl) }}</span>
          </a>
          <div
            v-if="info.images.length > 0"
            class="flex flex-wrap gap-2 w-full"
          >
            <button
              v-for="img in info.images"
              :key="img.id"
              type="button"
              class="block rounded-md overflow-hidden border border-(--ui-border) hover:border-(--ui-primary) focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
              :aria-label="`View ${img.name}`"
              @click="lightbox = img"
            >
              <img
                :src="img.url"
                :alt="img.name"
                class="h-20 w-32 object-cover object-top"
              >
            </button>
          </div>
        </div>

        <UCollapsible
          v-if="context.length > 0"
          v-model:open="deviceOpen"
          class="border-t border-(--ui-border) pt-2 -mx-1"
        >
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-monitor-smartphone"
            :trailing-icon="deviceOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            class="text-(--ui-text-muted)"
          >
            Device details
          </UButton>
          <template #content>
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-1 pt-2 text-[13px]">
              <template
                v-for="c in context"
                :key="c.key"
              >
                <dt class="text-(--ui-text-dimmed)">
                  {{ c.label }}
                </dt>
                <dd
                  class="text-(--ui-text) break-words"
                  :title="c.title"
                >
                  {{ c.value }}
                </dd>
              </template>
            </dl>
          </template>
        </UCollapsible>
      </div>
    </div>

    <FeedbackSubmitterModal
      v-model:open="editing"
      :record-id="recordId"
      @saved="emit('changed')"
    />

    <FeedbackContactModal
      v-if="who?.email"
      v-model:open="addingContact"
      :record-id="recordId"
      :name="who.name"
      :email="who.email"
      :can-create="who.contactActions.create"
      :can-link="who.contactActions.link"
      @saved="onContactSaved"
    />

    <UModal
      :open="!!lightbox"
      :title="lightbox?.name"
      :ui="{ content: 'sm:max-w-5xl' }"
      @update:open="(v: boolean) => { if (!v) lightbox = null }"
    >
      <template #body>
        <img
          v-if="lightbox"
          :src="lightbox.url"
          :alt="lightbox.name"
          class="w-full h-auto"
        >
      </template>
    </UModal>
  </section>
</template>
