<script setup lang="ts">
// A person's own feedback page, reached from the link in every email the team
// sends them. Public: no sign-in, no app chrome; the link is the key. It lists
// their open feedback across the organisation's projects, items the team is
// waiting on first. Each item reads as one story: what they sent, then the
// team's replies and what they answered or added, in order, with one button
// to reply or add more. Feedback the team finishes or closes leaves the page,
// unless the team told them what was done: then it sits under "Finished" for a
// while, with the note as its last step.
// `tenantExempt` keeps the tenancy route guard from sending it to an org.

import { httpPageUrl } from '../../../utils/feedback-types'

definePageMeta({ layout: false, tenantExempt: true })

interface PublicMessage { id: string, fromTeam: boolean, author: string, body: string, kind: 'message' | 'resolution', html: string | null, createdAt: string }
interface PublicImage { id: string, name: string, url: string }
interface PublicItem {
  id: string
  heading: string
  type: string
  typeLabel: string
  status: string
  statusLabel: string
  projectName: string
  submittedAt: string
  finished: boolean
  submission: { problem_description: string, suggested_fix: string, page_url: string }
  images: PublicImage[]
  messages: PublicMessage[]
}
interface PublicPage { name: string, appName: string, orgName: string | null, items: PublicItem[] }

const route = useRoute()
const config = useRuntimeConfig()
const token = computed(() => String(route.params.token ?? ''))

const data = ref<PublicPage | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
// Only a link the server doesn't know is "no longer valid"; anything else can
// be tried again.
const linkInvalid = ref(false)

// Where each item sat when the page opened. Replying moves an item off
// Pending (or out of Finished), but it stays where the person found it until
// they reload.
type Place = 'waiting' | 'other' | 'finished'
const placed = new Map<string, Place>()
const placeFor = (i: PublicItem): Place => i.finished ? 'finished' : i.status === 'pending' ? 'waiting' : 'other'

async function load() {
  loading.value = true
  try {
    data.value = await $fetch<PublicPage>(`/api/feedback/public/${token.value}`)
    if (placed.size === 0) {
      for (const i of data.value.items) placed.set(i.id, placeFor(i))
    }
    error.value = null
  } catch (e: any) {
    linkInvalid.value = e?.statusCode === 404 || e?.statusCode === 410
    error.value = linkInvalid.value
      ? e?.data?.statusMessage || 'This link is no longer valid.'
      : 'Your feedback didn\'t load.'
  } finally {
    loading.value = false
  }
}
onMounted(load)

function placeOf(item: PublicItem): Place {
  return placed.get(item.id) ?? placeFor(item)
}
const waitingItems = computed(() => data.value?.items.filter(i => placeOf(i) === 'waiting') ?? [])
const otherItems = computed(() => data.value?.items.filter(i => placeOf(i) === 'other') ?? [])
const finishedItems = computed(() => data.value?.items.filter(i => placeOf(i) === 'finished') ?? [])
const openCount = computed(() => data.value?.items.filter(i => !i.finished).length ?? 0)
const waitingCount = computed(() => data.value?.items.filter(i => i.status === 'pending').length ?? 0)
const groups = computed(() => [
  { key: 'waiting', title: waitingItems.value.some(i => i.status === 'pending') ? 'Waiting for your reply' : 'Just answered', items: waitingItems.value },
  { key: 'other', title: waitingItems.value.length > 0 ? 'Your other open feedback' : '', items: otherItems.value },
  { key: 'finished', title: 'Finished', items: finishedItems.value }
].filter(g => g.items.length > 0))

// The team's latest message when it is the last thing said, so the person
// is answering it.
function teamQuestion(item: PublicItem): PublicMessage | null {
  const last = item.messages[item.messages.length - 1]
  return last?.fromTeam ? last : null
}

function firstName(name: string): string {
  return name.split(/\s+/)[0] || name
}

// Who the person is answering: the team member's name, or "the team".
function replyTo(m: PublicMessage): string {
  return m.author === 'The team' ? 'the team' : m.author
}

function parts(item: PublicItem) {
  const problem = item.submission.problem_description?.trim() ?? ''
  const fix = item.submission.suggested_fix?.trim() ?? ''
  const list = item.type === 'idea'
    ? [{ label: 'Your idea', text: fix }, { label: 'The problem it solves', text: problem }]
    : [{ label: 'The problem', text: problem }, { label: 'Your suggestion', text: fix }]
  return list.filter(p => p.text)
}

// Each later step, labelled by what it was: the team replying, or the person
// answering the team or adding to what they sent.
function steps(item: PublicItem) {
  return item.messages.map((m, i) => {
    const prev = item.messages[i - 1]
    const label = m.kind === 'resolution'
      ? `${m.author} told you what was done`
      : m.fromTeam
        ? `${m.author} replied`
        : prev?.fromTeam ? 'You replied' : 'You added'
    return { ...m, label }
  })
}

function pageLabel(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return url
  }
}

// One item's writing box is open at a time; each item keeps its own draft.
const openFor = ref<string | null>(null)
const drafts = reactive<Record<string, string>>({})
const sending = ref(false)
const sendError = ref<string | null>(null)
const sentNote = ref<string | null>(null)
function openBox(item: PublicItem) {
  if (openFor.value !== item.id) {
    openFor.value = item.id
    sendError.value = null
  }
  sentNote.value = null
}

// Closes the box and puts focus back on the item's button.
async function closeBox() {
  const id = openFor.value
  openFor.value = null
  sendError.value = null
  if (!id) return
  await nextTick()
  document.getElementById(`act-${id}`)?.focus()
}

async function send(item: PublicItem) {
  const body = (drafts[item.id] ?? '').trim()
  if (!body || sending.value) return
  sending.value = true
  sendError.value = null
  try {
    data.value = await $fetch<PublicPage>(`/api/feedback/public/${token.value}/items/${item.id}/messages`, {
      method: 'POST',
      body: { body }
    })
    drafts[item.id] = ''
    sentNote.value = item.id
    await closeBox()
    setTimeout(() => {
      if (sentNote.value === item.id) sentNote.value = null
    }, 5000)
  } catch (e: any) {
    sendError.value = e?.data?.statusMessage || 'That wasn\'t sent. Try again.'
  } finally {
    sending.value = false
  }
}

function onKeydown(e: KeyboardEvent, item: PublicItem) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    send(item)
  } else if (e.key === 'Escape' && !(drafts[item.id] ?? '').trim()) {
    closeBox()
  }
}

const lightbox = ref<PublicImage | null>(null)

const appName = computed(() => data.value?.orgName || data.value?.appName || String(config.public.appName || ''))

useHead({
  title: 'Your feedback',
  meta: [{ name: 'robots', content: 'noindex, nofollow' }, { name: 'referrer', content: 'no-referrer' }]
})
</script>

<template>
  <div class="min-h-screen bg-(--ui-bg) text-(--ui-text)">
    <header class="border-b border-(--ui-border) bg-(--chrome-bg)">
      <div class="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center gap-2">
        <UIcon
          name="i-lucide-message-square-heart"
          class="size-5 text-(--ui-primary)"
        />
        <span class="font-semibold text-(--ui-text-highlighted)">{{ appName || 'Feedback' }}</span>
        <ThemeToggle
          size="xl"
          class="ms-auto min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
        />
      </div>
    </header>

    <main class="max-w-3xl mx-auto px-4 sm:px-6 py-8">
      <div
        v-if="loading"
        class="grid place-items-center py-24 text-(--ui-text-muted)"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-6 animate-spin"
        />
      </div>

      <div
        v-else-if="error"
        class="py-16 text-center space-y-2"
      >
        <UIcon
          :name="linkInvalid ? 'i-lucide-link-2-off' : 'i-lucide-cloud-off'"
          class="size-10 text-(--ui-text-dimmed)"
        />
        <h1 class="text-xl font-semibold text-(--ui-text-highlighted)">
          {{ error }}
        </h1>
        <p
          v-if="linkInvalid"
          class="text-(--ui-text-muted)"
        >
          If you're waiting on an answer, the newest email from the team has a working link.
        </p>
        <template v-else>
          <p class="text-(--ui-text-muted)">
            Check your connection and try again.
          </p>
          <UButton
            class="mt-2"
            icon="i-lucide-refresh-cw"
            @click="load"
          >
            Try again
          </UButton>
        </template>
      </div>

      <template v-else-if="data">
        <div class="space-y-1">
          <h1 class="text-2xl font-semibold text-(--ui-text-highlighted)">
            {{ data.name ? `Hi ${firstName(data.name)}, here's your feedback` : 'Your feedback' }}
          </h1>
          <p class="text-(--ui-text-muted)">
            <template v-if="openCount === 0 && finishedItems.length > 0">
              You have no open feedback.
            </template>
            <template v-else-if="openCount === 0">
              You have no open feedback. Anything the team has finished or closed leaves this page.
            </template>
            <template v-else>
              {{ openCount }} open{{ waitingCount > 0 ? `, ${waitingCount} waiting for your reply` : '' }}. Finished items leave this page.
            </template>
          </p>
        </div>

        <section
          v-for="group in groups"
          :key="group.key"
          class="mt-8"
          :aria-label="group.title || 'Your open feedback'"
        >
          <h2
            v-if="group.title"
            class="mb-3 text-sm font-semibold text-(--ui-text-muted)"
          >
            {{ group.title }}
          </h2>

          <div class="space-y-5">
            <UCard
              v-for="item in group.items"
              :key="item.id"
              as="article"
              :aria-label="item.heading"
              :class="group.key === 'waiting' ? 'ring-(--ui-warning)/60 dark:ring-(--ui-warning)/60' : ''"
              :ui="{ header: 'px-4 sm:px-5 py-2.5', body: 'p-0 sm:p-0' }"
            >
              <template #header>
                <div class="flex items-center gap-2 text-sm">
                  <span class="min-w-0 truncate text-(--ui-text-muted)">
                    {{ item.typeLabel }}<template v-if="item.projectName">
                      · {{ item.projectName }}
                    </template>
                  </span>
                  <UBadge
                    v-if="item.status !== 'pending'"
                    color="neutral"
                    variant="soft"
                    class="ms-auto shrink-0"
                  >
                    {{ item.statusLabel }}
                  </UBadge>
                </div>
              </template>

              <ol
                class="px-4 sm:px-5 pt-4 pb-2"
              >
                <li class="relative flex gap-3 pb-5 before:absolute before:left-[11.5px] before:top-7 before:bottom-1 before:w-px before:bg-(--ui-border)">
                  <span class="relative z-10 grid place-items-center size-6 shrink-0 rounded-full bg-(--ui-primary) text-(--ui-bg)">
                    <UIcon
                      name="i-lucide-send"
                      class="size-3.5"
                    />
                  </span>
                  <div class="min-w-0 flex-1 space-y-3">
                    <p class="text-sm text-(--ui-text-muted) leading-6">
                      <span class="font-medium text-(--ui-text-highlighted)">You sent this</span> · <RelativeTime :value="item.submittedAt" />
                    </p>
                    <div
                      v-for="p in parts(item)"
                      :key="p.label"
                    >
                      <div
                        v-if="parts(item).length > 1"
                        class="text-xs font-medium text-(--ui-text-muted)"
                      >
                        {{ p.label }}
                      </div>
                      <p class="text-base text-(--ui-text-highlighted) whitespace-pre-wrap break-words">
                        {{ p.text }}
                      </p>
                    </div>
                    <p
                      v-if="parts(item).length === 0 && item.images.length === 0 && !httpPageUrl(item.submission.page_url)"
                      class="text-(--ui-text-muted)"
                    >
                      No description.
                    </p>
                    <div
                      v-if="item.images.length > 0"
                      class="flex flex-wrap gap-2"
                    >
                      <button
                        v-for="img in item.images"
                        :key="img.id"
                        type="button"
                        class="block rounded-md overflow-hidden border border-(--ui-border) hover:border-(--ui-primary) focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
                        :aria-label="`View ${img.name}`"
                        @click="lightbox = img"
                      >
                        <img
                          :src="img.url"
                          :alt="img.name"
                          class="h-28 w-44 object-cover object-top"
                        >
                      </button>
                    </div>
                    <a
                      v-if="httpPageUrl(item.submission.page_url)"
                      :href="httpPageUrl(item.submission.page_url)!"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 max-w-full min-h-11 sm:min-h-0 text-sm text-(--ui-primary) hover:underline"
                    >
                      <UIcon
                        name="i-lucide-globe"
                        class="size-4 shrink-0"
                      />
                      <span class="truncate">{{ pageLabel(item.submission.page_url) }}</span>
                    </a>
                  </div>
                </li>

                <li
                  v-for="s in steps(item)"
                  :key="s.id"
                  class="relative flex gap-3 pb-5 before:absolute before:left-[11.5px] before:top-7 before:bottom-1 before:w-px before:bg-(--ui-border)"
                >
                  <span
                    class="relative z-10 grid place-items-center size-6 shrink-0 rounded-full"
                    :class="s.kind === 'resolution'
                      ? 'bg-(--ui-success) text-(--ui-bg)'
                      : s.fromTeam ? 'bg-(--ui-bg-accented) text-(--ui-text-highlighted)' : 'bg-(--ui-bg-elevated) text-(--ui-text-muted) border border-(--ui-border)'"
                  >
                    <UIcon
                      :name="s.kind === 'resolution' ? 'i-lucide-check' : s.fromTeam ? 'i-lucide-message-circle' : 'i-lucide-corner-down-right'"
                      class="size-3.5"
                    />
                  </span>
                  <div class="min-w-0 flex-1 space-y-1">
                    <p class="text-sm text-(--ui-text-muted) leading-6">
                      <span class="font-medium text-(--ui-text-highlighted)">{{ s.label }}</span> · <RelativeTime :value="s.createdAt" />
                    </p>
                    <!-- eslint-disable vue/no-v-html -- server-rendered with raw HTML escaped and only safe links (feedback-note.ts) -->
                    <div
                      v-if="s.html !== null"
                      class="feedback-note break-words rounded-lg bg-(--ui-bg) ring ring-(--ui-border) px-3 py-2 text-(--ui-text-highlighted)"
                      v-html="s.html"
                    />
                    <!-- eslint-enable vue/no-v-html -->
                    <p
                      v-else
                      class="whitespace-pre-wrap break-words"
                      :class="s.fromTeam ? 'rounded-lg bg-(--ui-bg) ring ring-(--ui-border) px-3 py-2 text-(--ui-text-highlighted)' : 'text-(--ui-text)'"
                    >
                      {{ s.body }}
                    </p>
                  </div>
                </li>

                <li class="relative flex gap-3 pb-3">
                  <span
                    class="relative z-10 grid place-items-center size-6 shrink-0 rounded-full border border-dashed border-(--ui-border-accented) text-(--ui-text-dimmed)"
                  >
                    <UIcon
                      :name="teamQuestion(item) ? 'i-lucide-reply' : 'i-lucide-plus'"
                      class="size-3.5"
                    />
                  </span>
                  <div class="min-w-0 flex-1">
                    <form
                      v-if="openFor === item.id"
                      class="space-y-2"
                      @submit.prevent="send(item)"
                    >
                      <label
                        :for="`reply-${item.id}`"
                        class="block text-sm font-medium text-(--ui-text-highlighted) leading-6"
                      >
                        {{ teamQuestion(item) ? `Your reply to ${replyTo(teamQuestion(item)!)}` : 'More details' }}
                      </label>
                      <UTextarea
                        :id="`reply-${item.id}`"
                        v-model="drafts[item.id]"
                        autofocus
                        :placeholder="teamQuestion(item) ? 'Write your answer…' : 'Anything you noticed since, or that would help the team…'"
                        :rows="3"
                        autoresize
                        :maxrows="12"
                        class="w-full"
                        @keydown="onKeydown($event, item)"
                      />
                      <UAlert
                        v-if="sendError"
                        color="error"
                        :title="sendError"
                      />
                      <div class="flex items-center justify-end gap-2">
                        <UButton
                          color="neutral"
                          variant="ghost"
                          size="lg"
                          class="min-h-11 sm:min-h-0"
                          @click="closeBox"
                        >
                          Cancel
                        </UButton>
                        <UButton
                          type="submit"
                          icon="i-lucide-send"
                          size="lg"
                          class="min-h-11 sm:min-h-0"
                          :loading="sending"
                          :disabled="!(drafts[item.id] ?? '').trim()"
                        >
                          Send
                        </UButton>
                      </div>
                    </form>
                    <div
                      v-else
                      class="flex flex-wrap items-center gap-3"
                    >
                      <UButton
                        v-if="teamQuestion(item)"
                        :id="`act-${item.id}`"
                        size="lg"
                        class="min-h-11 sm:min-h-0"
                        @click="openBox(item)"
                      >
                        Reply to {{ replyTo(teamQuestion(item)!) }}
                      </UButton>
                      <UButton
                        v-else
                        :id="`act-${item.id}`"
                        color="neutral"
                        variant="outline"
                        size="lg"
                        class="min-h-11 sm:min-h-0"
                        @click="openBox(item)"
                      >
                        Add more details
                      </UButton>
                    </div>
                    <p
                      class="text-sm text-(--ui-text-muted)"
                      :class="sentNote === item.id ? 'mt-2 inline-flex items-center gap-1' : 'sr-only'"
                      role="status"
                      aria-live="polite"
                    >
                      <template v-if="sentNote === item.id">
                        <UIcon
                          name="i-lucide-check"
                          class="size-4 text-(--ui-success)"
                        />
                        Sent. The team has been told.
                      </template>
                    </p>
                  </div>
                </li>
              </ol>
            </UCard>
          </div>
        </section>

        <p class="text-xs text-(--ui-text-dimmed) text-center pt-10">
          This page is private to you. Anyone you forward the link to can see it and reply as you.
        </p>
      </template>
    </main>

    <UModal
      :open="!!lightbox"
      :title="lightbox?.name"
      :ui="{ content: 'sm:max-w-5xl' }"
      @update:open="(v: boolean) => { if (!v) lightbox = null }"
    >
      <template #body>
        <a
          v-if="lightbox"
          :href="lightbox.url"
          target="_blank"
          rel="noopener noreferrer"
          class="block"
          title="Open full size"
        >
          <img
            :src="lightbox.url"
            :alt="lightbox.name"
            class="w-full h-auto rounded-md"
          >
        </a>
      </template>
    </UModal>
  </div>
</template>

<style scoped>
.feedback-note :deep(:where(p, ul, ol, blockquote, pre, h1, h2, h3, h4)) {
  margin: 0.5rem 0;
}
.feedback-note :deep(:where(p, ul, ol, blockquote, pre, h1, h2, h3, h4):first-child) {
  margin-top: 0;
}
.feedback-note :deep(:where(p, ul, ol, blockquote, pre, h1, h2, h3, h4):last-child) {
  margin-bottom: 0;
}
.feedback-note :deep(:where(h1, h2, h3, h4)) {
  font-weight: 600;
}
.feedback-note :deep(ul) {
  list-style: disc;
  padding-inline-start: 1.25rem;
}
.feedback-note :deep(ol) {
  list-style: decimal;
  padding-inline-start: 1.25rem;
}
.feedback-note :deep(blockquote) {
  border-inline-start: 3px solid var(--ui-border);
  padding-inline-start: 0.75rem;
  color: var(--ui-text-muted);
}
.feedback-note :deep(code) {
  font-size: 0.875em;
  background: var(--ui-bg-elevated);
  border-radius: 0.25rem;
  padding: 0 0.25rem;
}
.feedback-note :deep(a) {
  color: var(--ui-primary);
  text-decoration: underline;
}
.feedback-note :deep(img) {
  display: block;
  margin: 0.5rem 0;
}
</style>
