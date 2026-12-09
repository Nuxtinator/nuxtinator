<script setup lang="ts">
// A read-only rendering of a filter tree, used for the base filter inside
// the filter builder.
import { isRecordsFilterGroup } from '#records'
import type { RecordsFilterGroup } from '#records/client'
import type { RecordsFilterField } from '../../utils/filter-builder'

defineProps<{
  group: RecordsFilterGroup
  fields: RecordsFilterField[]
  readonly?: boolean
}>()
</script>

<template>
  <div class="space-y-2">
    <p class="text-xs text-(--ui-text-muted)">
      Matching {{ group.match }} of:
    </p>
    <template
      v-for="(node, i) in group.rules"
      :key="i"
    >
      <div
        v-if="isRecordsFilterGroup(node)"
        class="rounded-md border border-(--ui-border) p-2"
      >
        <RecordsFilterGroupEditor
          :group="node"
          :fields="fields"
          readonly
        />
      </div>
      <RecordsFilterRuleRow
        v-else
        :rule="node"
        :fields="fields"
        readonly
      />
    </template>
  </div>
</template>
