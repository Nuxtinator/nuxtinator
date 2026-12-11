<script setup lang="ts">
// Floating entry point for the assistant. Rendered by every context page via
// ContextSidebar; hidden until the AI status probe says the feature can run.
// z-30 keeps it under the feedback widget (z-40), whose form opens over this corner.
const { open, openPanel } = useContextAssistant()
const { available } = useContextAssistantStatus()
</script>

<template>
  <Teleport to="body">
    <UButton
      v-if="available && !open"
      icon="i-lucide-sparkles"
      size="xl"
      color="primary"
      class="fixed bottom-6 right-6 z-30 rounded-full shadow-lg"
      aria-label="Open assistant"
      title="Assistant"
      @click="openPanel()"
    />
  </Teleport>
  <ContextAssistantPanel />
</template>
