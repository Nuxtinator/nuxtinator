<script setup lang="ts">
// Prompt shown by `useReauth().withReauth` to confirm identity before a sensitive
// action. Also reports provider flows that return with `?link=<code>`.
const { open, settle } = useReauth()
const route = useRoute()
const toast = useToast()

onMounted(() => {
  const status = route.query.link
  if (typeof status !== 'string' || !status) return
  if (status === 'success') toast.add({ title: 'Account linked', color: 'success' })
  else toast.add({ title: authErrorMessage(status), color: 'error' })
  clearQueryParam('link')
})

interface Methods {
  password: boolean
  providers: Array<{ id: string, label: string, icon: string, startPath: string, linked: { email: string | null } | null }>
  reauth: Array<{ id: string, label: string, icon: string }>
}

const { data: methods, refresh } = useLazyFetch<Methods>('/api/auth/methods', {
  key: 'auth-methods-reauth',
  default: () => ({ password: false, providers: [], reauth: [] })
})

const linkedProviders = computed(() => methods.value.providers.filter((p: Methods['providers'][number]) => p.linked))

function reauthUrl(startPath: string): string {
  const params = new URLSearchParams({ intent: 'reauth', redirect: route.fullPath })
  return `${startPath}?${params.toString()}`
}

const password = ref('')
const loading = ref(false)
const error = ref('')
const startingMethod = ref<string | null>(null)
const methodMessage = ref('')
const methodError = ref('')

watch(open, (v) => {
  if (v) {
    password.value = ''
    error.value = ''
    methodMessage.value = ''
    methodError.value = ''
    refresh()
  }
})

async function startMethod(id: string) {
  methodError.value = ''
  methodMessage.value = ''
  startingMethod.value = id
  try {
    const res = await $fetch<{ url?: string, message?: string }>(`/api/auth/reauth/${encodeURIComponent(id)}`, { method: 'POST', body: { redirect: route.fullPath } })
    if (res.url) {
      window.location.assign(res.url)
      return
    }
    methodMessage.value = res.message || ''
  } catch (err: any) {
    methodError.value = err?.data?.statusMessage || 'Could not start that'
  }
  startingMethod.value = null
}

async function confirmPassword() {
  error.value = ''
  loading.value = true
  try {
    await $fetch('/api/auth/reauth', { method: 'POST', body: { password: password.value } })
    settle(true)
  } catch (err: any) {
    error.value = err?.data?.statusMessage || 'Could not confirm your password'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    title="Confirm it's you"
    description="For your security, confirm your identity to continue."
    @update:open="(v: boolean) => { if (!v) settle(false) }"
  >
    <template #body>
      <div class="space-y-4">
        <UAlert
          v-if="methodMessage"
          color="success"
          variant="soft"
          :title="methodMessage"
        />
        <form
          v-if="methods.password"
          class="space-y-4"
          @submit.prevent="confirmPassword"
        >
          <UFormField label="Password">
            <UInput
              v-model="password"
              type="password"
              size="lg"
              autocomplete="current-password"
              class="w-full"
              :disabled="loading"
            />
          </UFormField>
          <UAlert
            v-if="error"
            color="error"
            variant="soft"
            :title="error"
          />
          <UButton
            type="submit"
            size="lg"
            block
            :loading="loading"
            :disabled="!password || loading"
          >
            Confirm
          </UButton>
        </form>

        <UButton
          v-for="p in linkedProviders"
          :key="p.id"
          :to="reauthUrl(p.startPath)"
          external
          color="neutral"
          variant="outline"
          size="lg"
          block
          :icon="p.icon"
        >
          Continue with {{ p.label }}
        </UButton>

        <UButton
          v-for="m in methods.reauth"
          :key="m.id"
          color="neutral"
          variant="outline"
          size="lg"
          block
          :icon="m.icon"
          :loading="startingMethod === m.id"
          :disabled="!!startingMethod"
          @click="startMethod(m.id)"
        >
          {{ m.label }}
        </UButton>

        <UAlert
          v-if="methodError"
          color="error"
          variant="soft"
          :title="methodError"
        />
      </div>
    </template>
  </UModal>
</template>
