<script setup lang="ts">
// Views landing — the caller's favorite cards and boards, the built-in views,
// then two columns by audience:
// Teams (views open to a team or everyone, whoever owns them) and Mine (my
// private views, then private views shared with me by name). Each column's +
// opens the create modal set to that audience.
definePageMeta({ middleware: 'auth' })

const { pending, error, refresh, builtIns, teamViews, mine, sharedWithMe } = useViewsList()
const { items: favorites, refresh: refreshFavorites } = useViewsFavorites()
const { ensureTypes } = useRecordsTypes()
const createOpen = ref(false)
const createAudience = ref<'mine' | 'teams'>('mine')

onMounted(() => {
  refresh()
  refreshFavorites().catch(() => {
    // The Favorites row stays as last loaded.
  })
  ensureTypes().catch(() => {
    // Favorite cards fall back to a generic icon.
  })
})

function openCreate(audience: 'mine' | 'teams') {
  createAudience.value = audience
  createOpen.value = true
}

useHead({ title: 'Views' })
</script>

<template>
  <div class="max-w-6xl mx-auto space-y-6">
    <h1 class="text-lg font-semibold">
      Views
    </h1>

    <UAlert
      v-if="error"
      color="error"
      :title="error"
    />

    <section
      v-if="!error && favorites.length > 0"
      class="space-y-2"
    >
      <h2 class="text-sm font-medium text-(--ui-text-muted)">
        Favorites
      </h2>
      <ul class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <li
          v-for="favorite in favorites"
          :key="`${favorite.kind}:${favorite.recordId}`"
          class="rounded-lg border border-(--ui-border) bg-(--ui-bg) overflow-hidden"
        >
          <ViewsFavoriteRow :favorite="favorite" />
        </li>
      </ul>
    </section>

    <section
      v-if="!error && builtIns.length > 0"
      class="space-y-2"
    >
      <h2 class="text-sm font-medium text-(--ui-text-muted)">
        Built-in
      </h2>
      <ul class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <li
          v-for="view in builtIns"
          :key="view.id"
          class="rounded-lg border border-(--ui-border) bg-(--ui-bg)"
        >
          <ViewsViewRow :view="view" />
        </li>
      </ul>
    </section>

    <div
      v-if="!error"
      class="grid gap-6 md:grid-cols-2 items-start"
    >
      <section class="space-y-2">
        <header class="flex items-center gap-2">
          <h2 class="flex-1 text-sm font-medium text-(--ui-text-muted)">
            Teams
          </h2>
          <UButton
            icon="i-lucide-plus"
            variant="ghost"
            color="neutral"
            size="xs"
            aria-label="New team view"
            @click="openCreate('teams')"
          />
        </header>
        <ul
          v-if="teamViews.length > 0"
          class="divide-y divide-(--ui-border) rounded-lg border border-(--ui-border) bg-(--ui-bg)"
        >
          <li
            v-for="view in teamViews"
            :key="view.id"
          >
            <ViewsViewRow
              :view="view"
              show-owner
              audience
            />
          </li>
        </ul>
        <p
          v-else-if="!pending"
          class="text-sm text-(--ui-text-muted) py-3"
        >
          No views for your teams yet.
        </p>
      </section>

      <section class="space-y-2">
        <header class="flex items-center gap-2">
          <h2 class="flex-1 text-sm font-medium text-(--ui-text-muted)">
            Mine
          </h2>
          <UButton
            icon="i-lucide-plus"
            variant="ghost"
            color="neutral"
            size="xs"
            aria-label="New view"
            @click="openCreate('mine')"
          />
        </header>
        <ul
          v-if="mine.length > 0"
          class="divide-y divide-(--ui-border) rounded-lg border border-(--ui-border) bg-(--ui-bg)"
        >
          <li
            v-for="view in mine"
            :key="view.id"
          >
            <ViewsViewRow :view="view" />
          </li>
        </ul>
        <p
          v-else-if="!pending"
          class="text-sm text-(--ui-text-muted) py-3"
        >
          No views of your own yet.
        </p>

        <template v-if="sharedWithMe.length > 0">
          <h3 class="pt-4 text-xs font-medium text-(--ui-text-dimmed)">
            Shared with me
          </h3>
          <ul class="divide-y divide-(--ui-border) rounded-lg border border-(--ui-border) bg-(--ui-bg)">
            <li
              v-for="view in sharedWithMe"
              :key="view.id"
            >
              <ViewsViewRow
                :view="view"
                show-owner
              />
            </li>
          </ul>
        </template>
      </section>
    </div>

    <ViewsViewCreateModal
      v-model:open="createOpen"
      :audience="createAudience"
    />
  </div>
</template>
