<script setup lang="ts">
// How system email looks for the host (/admin/email) or an org (its email
// settings): banner name, colour, logo, banner layout and footer, with a live
// preview of a sample email. Name, colour, banner and footer save together with the save bar; the
// logo saves as soon as it's chosen or removed. An empty field uses what the
// scope inherits (code defaults, then the host's choices for an org).
import type { ImageUploadInfo } from './ImagePickerPanel.vue'

const props = defineProps<{
  scope: 'host' | 'org'
  orgSlug?: string
}>()

type Banner = 'logo_and_name' | 'logo_beside_name' | 'logo_only' | 'name_only'
interface Look { name: string, logoUrl: string | null, color: string, footer: string, banner: Banner }
interface LookResponse {
  inherited: Look
  overrides: Partial<Look>
  logoUpload: ImageUploadInfo
}

const toast = useToast()
const base = computed(() => props.scope === 'host' ? '/api/admin/mail/look' : `/api/o/${props.orgSlug}/mail/look`)
const inheritedFrom = computed(() => props.scope === 'host' ? 'the default' : 'the site\'s')

const { data, error, refresh } = useAsyncData<LookResponse>(`mail-look-${props.scope}-${props.orgSlug ?? ''}`, () => $fetch<LookResponse>(base.value))

const form = ref({ name: '', color: '', footer: '', banner: '' })
const saved = computed(() => ({
  name: data.value?.overrides.name ?? '',
  color: data.value?.overrides.color ?? '',
  footer: data.value?.overrides.footer ?? '',
  banner: data.value?.overrides.banner ?? ''
}))
// A field still matching what was saved follows the new saved value; one being
// edited keeps the edit (a logo upload mustn't clear an unsaved colour).
watch(saved, (v, old) => {
  for (const k of Object.keys(v) as Array<keyof typeof v>) {
    if (!old || form.value[k].trim() === old[k]) form.value[k] = v[k]
  }
}, { immediate: true })

const dirty = computed(() => (Object.keys(form.value) as Array<keyof typeof form.value>)
  .some(k => form.value[k].trim() !== saved.value[k]))
const colorValid = computed(() => !form.value.color.trim() || /^#[0-9a-f]{6}$/i.test(form.value.color.trim()))
const shownColor = computed(() => colorValid.value && form.value.color.trim() ? form.value.color.trim() : (data.value?.inherited.color ?? '#111827'))
const logoUrl = computed(() => data.value?.overrides.logoUrl ?? data.value?.inherited.logoUrl ?? null)

const bannerItems: Array<{ value: Banner, label: string, description: string }> = [
  { value: 'logo_and_name', label: 'Logo above the name', description: 'Both, centred' },
  { value: 'logo_beside_name', label: 'Logo beside the name', description: 'Logo on the left' },
  { value: 'logo_only', label: 'Logo only', description: 'For a logo that shows the name' },
  { value: 'name_only', label: 'Name only', description: 'No logo' }
]
const shownBanner = computed(() => (form.value.banner || data.value?.inherited.banner || 'logo_and_name') as Banner)

function discard() {
  form.value = { ...saved.value }
}
useUnsavedGuard(() => dirty.value, discard)

const saving = ref(false)
async function save() {
  if (!colorValid.value) return
  saving.value = true
  try {
    data.value = await $fetch<LookResponse>(base.value, { method: 'PUT', body: form.value })
    form.value = { ...saved.value }
    toast.add({ title: 'Saved', color: 'success' })
  } catch (err) {
    toast.add({ title: 'Not saved', description: mailErrorMessage(err), color: 'error' })
  } finally {
    saving.value = false
  }
}

const logoOpen = ref(false)
const logoBusy = ref(false)
async function uploadLogo(file: File) {
  const body = new FormData()
  body.append('file', file)
  logoBusy.value = true
  try {
    data.value = await $fetch<LookResponse>(`${base.value}/logo`, { method: 'POST', body })
    logoOpen.value = false
    loadPreview()
  } catch (err) {
    toast.add({ title: 'Could not upload the logo', description: mailErrorMessage(err), color: 'error' })
  } finally {
    logoBusy.value = false
  }
}
async function removeLogo() {
  logoBusy.value = true
  try {
    data.value = await $fetch<LookResponse>(`${base.value}/logo`, { method: 'DELETE' })
    logoOpen.value = false
    loadPreview()
  } catch (err) {
    toast.add({ title: 'Could not remove the logo', description: mailErrorMessage(err), color: 'error' })
  } finally {
    logoBusy.value = false
  }
}

const previewHtml = ref('')
let previewTimer: ReturnType<typeof setTimeout> | undefined
let previewSeq = 0
function loadPreview() {
  clearTimeout(previewTimer)
  previewTimer = setTimeout(async () => {
    if (!colorValid.value) return
    const seq = ++previewSeq
    try {
      const res = await $fetch<{ html: string }>(`${base.value}/preview`, { method: 'POST', body: form.value })
      if (seq === previewSeq) previewHtml.value = `<!doctype html><html><body style="margin:0;background:#f9fafb">${res.html}</body></html>`
    } catch {
      // The preview keeps its last good render.
    }
  }, 300)
}
watch(form, loadPreview, { deep: true, immediate: true })
onBeforeUnmount(() => clearTimeout(previewTimer))

const testing = ref(false)
async function sendTest() {
  testing.value = true
  try {
    const res = await $fetch<{ to: string, result: { status: string, error?: string } }>(`${base.value}/test`, { method: 'POST' })
    if (res.result.status === 'sent' || res.result.status === 'queued') {
      toast.add({ title: `Sent to ${res.to}`, color: 'success' })
    } else {
      toast.add({ title: 'Not sent', description: res.result.error ?? res.result.status, color: 'error' })
    }
  } catch (err) {
    toast.add({ title: 'Not sent', description: mailErrorMessage(err), color: 'error' })
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <UAlert
    v-if="error"
    color="error"
    variant="subtle"
    icon="i-lucide-circle-alert"
    :title="mailErrorMessage(error, 'The email look didn\'t load')"
    :actions="[{ label: 'Retry', color: 'neutral', variant: 'outline', onClick: () => { refresh() } }]"
  />
  <div
    v-else-if="data"
    class="space-y-4"
  >
    <div class="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start">
      <UCard>
        <template #header>
          <h2 class="text-lg font-semibold flex items-center gap-1">
            {{ scope === 'host' ? 'How email looks' : 'How our email looks' }}
            <InfoTip>
              <p>Password resets, invitations and notices from apps use this look. Messages a person writes, such as a reply from your team, stay plain.</p>
              <p>An empty field uses {{ inheritedFrom }}.</p>
            </InfoTip>
          </h2>
        </template>

        <form
          class="space-y-5"
          @submit.prevent="save"
        >
          <UFormField>
            <template #label>
              Name
              <InfoTip text="Heads the banner. Some emails show their own name there instead, such as a feedback project's." />
            </template>
            <UInput
              v-model="form.name"
              :placeholder="data.inherited.name"
              :maxlength="80"
              autocomplete="off"
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="Colour"
            :error="colorValid ? undefined : 'Use a colour like #1f6f43'"
          >
            <div class="flex items-center gap-2">
              <UPopover>
                <UButton
                  color="neutral"
                  variant="outline"
                  aria-label="Choose a colour"
                  class="p-1"
                >
                  <span
                    class="block size-6 rounded"
                    :style="{ backgroundColor: shownColor }"
                  />
                </UButton>
                <template #content>
                  <div class="p-2">
                    <UColorPicker
                      :model-value="shownColor"
                      @update:model-value="(v: string | undefined) => { form.color = v ?? '' }"
                    />
                  </div>
                </template>
              </UPopover>
              <UInput
                v-model="form.color"
                :placeholder="data.inherited.color"
                autocomplete="off"
                class="w-32 font-mono"
                aria-label="Colour as hex"
              />
              <UButton
                v-if="form.color"
                icon="i-lucide-x"
                color="neutral"
                variant="ghost"
                :aria-label="`Use ${inheritedFrom} colour`"
                @click="form.color = ''"
              />
            </div>
          </UFormField>

          <UFormField>
            <template #label>
              Logo
              <InfoTip :text="`Shown in the banner. ${data.logoUpload.types_text}, about 96 pixels tall; it saves as soon as you choose it.`" />
            </template>
            <div class="flex items-center gap-3">
              <div
                class="h-14 min-w-14 px-2 rounded-md flex items-center justify-center"
                :style="{ backgroundColor: shownColor }"
              >
                <img
                  v-if="logoUrl"
                  :src="logoUrl"
                  alt="Logo"
                  class="h-10 max-w-40 object-contain"
                >
                <UIcon
                  v-else
                  name="i-lucide-image"
                  class="size-6 opacity-60 text-white"
                />
              </div>
              <UPopover v-model:open="logoOpen">
                <UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  :loading="logoBusy"
                  :disabled="!data.logoUpload.can_upload && !data.overrides.logoUrl"
                >
                  {{ data.overrides.logoUrl ? 'Change' : 'Upload' }}
                </UButton>
                <template #content>
                  <ImagePickerPanel
                    :info="data.logoUpload"
                    :has-image="!!data.overrides.logoUrl"
                    class="w-72"
                    @choose="uploadLogo"
                    @remove="removeLogo"
                  />
                </template>
              </UPopover>
              <span
                v-if="!data.overrides.logoUrl && data.inherited.logoUrl"
                class="text-sm text-(--ui-text-muted)"
              >
                {{ scope === 'org' ? 'The site\'s logo' : 'The default logo' }}
              </span>
            </div>
          </UFormField>

          <UFormField>
            <template #label>
              Banner
              <InfoTip :text="`How the logo and name sit at the top of every email. Without a logo, the banner shows the name.`" />
            </template>
            <URadioGroup
              :model-value="shownBanner"
              :items="bannerItems"
              variant="card"
              indicator="hidden"
              :ui="{ fieldset: 'grid grid-cols-2 gap-2' }"
              @update:model-value="(v: string) => { form.banner = v }"
            />
            <UButton
              v-if="form.banner"
              color="neutral"
              variant="link"
              size="sm"
              class="px-0 mt-1"
              @click="form.banner = ''"
            >
              Use {{ inheritedFrom }} banner
            </UButton>
          </UFormField>

          <UFormField>
            <template #label>
              Footer
              <InfoTip text="Small print under every email: who sends it, a postal address, how to reach you." />
            </template>
            <UTextarea
              v-model="form.footer"
              :placeholder="data.inherited.footer || 'e.g., Prayer Tools · PO Box 123, Springfield'"
              :rows="3"
              :maxlength="500"
              autoresize
              class="w-full"
            />
          </UFormField>
        </form>
      </UCard>

      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <template #header>
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-lg font-semibold">
              Preview
            </h2>
            <UButton
              icon="i-lucide-send"
              color="neutral"
              variant="outline"
              size="sm"
              :loading="testing"
              :disabled="dirty"
              :title="dirty ? 'Save first: the test uses the saved look' : undefined"
              @click="sendTest"
            >
              Send me a test
            </UButton>
          </div>
        </template>
        <iframe
          :srcdoc="previewHtml"
          title="Preview of a system email"
          sandbox=""
          class="w-full h-[640px] block rounded-b-lg bg-[#f9fafb]"
        />
      </UCard>
    </div>

    <SaveBar
      :dirty="dirty"
      :saving="saving"
      :disabled="!colorValid"
      @save="save"
      @discard="discard"
    />
  </div>
</template>
