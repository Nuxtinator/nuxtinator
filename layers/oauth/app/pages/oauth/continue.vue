<script setup lang="ts">
/**
 * /oauth/continue — resumes an authorization request as a full page load.
 *
 * `/oauth/authorize` is a server route, so the SPA can't navigate to it: the
 * login page's client-side redirect would hit the router (and the tenancy
 * guard's org prefix) instead. Authorize sends logins through here, and this
 * page reloads `to` for real.
 */
// `tenantExempt` keeps the tenancy route guard from rewriting this naive path
// to `/@<org-slug>/...`.
definePageMeta({ layout: false, tenantExempt: true })

const route = useRoute()

// Only an authorization request on this origin may be resumed.
const to = String(route.query.to || '')
const valid = to.startsWith('/oauth/authorize?')

onMounted(() => {
  if (valid) window.location.replace(to)
})

useHead({ title: () => valid ? 'Continuing sign-in' : 'Sign-in failed' })
</script>

<template>
  <div class="min-h-screen flex items-center justify-center p-6">
    <p
      v-if="valid"
      class="text-(--ui-text-muted)"
    >
      Continuing…
    </p>
    <div
      v-else
      class="text-center space-y-2"
    >
      <p class="font-semibold text-(--ui-error)">
        Sign-in failed
      </p>
      <p class="text-sm text-(--ui-text-muted)">
        Missing or invalid authorization request.
      </p>
    </div>
  </div>
</template>
