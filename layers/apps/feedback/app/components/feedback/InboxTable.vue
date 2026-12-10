<script setup lang="ts">
// A project's inbox as a table: who sent each item, its title with the latest
// message under it, its type and status, how many messages it has, and when
// it last moved. Items the person answered since the caller last looked are
// bold with a dot. The whole row opens the item; the title is the link, so
// rows are reachable with Tab and open with Enter. On a phone the row
// collapses to who, title and time.
import { FEEDBACK_STATUSES, FEEDBACK_TYPES, type FeedbackInboxItem } from '../../utils/feedback-types'

defineProps<{
  items: FeedbackInboxItem[]
}>()

function preview(item: FeedbackInboxItem): string {
  if (item.lastMessage) {
    const who = item.lastMessage.author || (item.lastMessage.direction === 'out' ? 'The team' : item.submitter?.name || 'They')
    return `${who}: ${item.lastMessage.body.replace(/\s+/g, ' ')}`
  }
  // An item titled with the first line of what was sent shows the rest.
  const excerpt = item.excerpt.replace(/\s+/g, ' ').trim()
  const title = item.title.replace(/\s+/g, ' ').trim().replace(/…$/, '')
  return excerpt.startsWith(title) ? excerpt.slice(title.length).trim() : excerpt
}

function avatar(item: FeedbackInboxItem) {
  return userAvatarProps({ id: item.submitter?.id ?? item.id, name: item.submitter?.name || null, email: item.submitter?.email })
}
</script>

<template>
  <table class="w-full text-sm border-separate border-spacing-0">
    <thead class="sr-only sm:not-sr-only">
      <tr class="text-left text-xs font-medium text-(--ui-text-muted)">
        <th class="w-6 px-2 py-2 border-b border-(--ui-border)" />
        <th class="px-3 py-2 border-b border-(--ui-border) font-medium hidden sm:table-cell">
          From
        </th>
        <th class="px-3 py-2 border-b border-(--ui-border) font-medium w-full">
          Feedback
        </th>
        <th class="px-3 py-2 border-b border-(--ui-border) font-medium hidden md:table-cell">
          Type
        </th>
        <th class="px-3 py-2 border-b border-(--ui-border) font-medium hidden sm:table-cell">
          Status
        </th>
        <th class="px-3 py-2 border-b border-(--ui-border) font-medium hidden lg:table-cell">
          <span class="sr-only">Messages</span>
        </th>
        <th class="px-3 py-2 border-b border-(--ui-border) font-medium whitespace-nowrap text-right">
          Last activity
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="item in items"
        :key="item.id"
        class="group relative hover:bg-(--ui-bg-elevated)/60 focus-within:bg-(--ui-bg-elevated)/60"
      >
        <td class="w-5 pl-3 pr-0 py-3 border-b border-(--ui-border) align-top sm:align-middle">
          <span
            v-if="item.unread"
            class="block size-2 rounded-full bg-(--ui-primary) mt-1.5 sm:mt-0"
          >
            <span class="sr-only">Unread</span>
          </span>
        </td>
        <td class="px-3 py-3 border-b border-(--ui-border) hidden sm:table-cell">
          <div
            v-if="item.submitter"
            class="flex items-center gap-2.5 min-w-0 max-w-56"
          >
            <UAvatar
              v-bind="avatar(item)"
              size="sm"
              class="shrink-0"
            />
            <div class="min-w-0">
              <div class="truncate text-(--ui-text-highlighted)">
                {{ item.submitter.name || item.submitter.email }}
              </div>
              <div class="truncate text-xs text-(--ui-text-muted)">
                {{ item.submitter.email || 'No email left' }}{{ item.source === 'mcp' ? ' · via MCP' : '' }}
              </div>
            </div>
          </div>
          <div
            v-else-if="item.creator"
            class="flex items-center gap-2.5 min-w-0 max-w-56"
          >
            <UAvatar
              v-bind="userAvatarProps({ id: item.creator.id, name: item.creator.name || null })"
              size="sm"
              class="shrink-0"
            />
            <div class="min-w-0">
              <div class="truncate text-(--ui-text-highlighted)">
                {{ item.creator.name }}
              </div>
              <div
                v-if="item.source === 'mcp'"
                class="truncate text-xs text-(--ui-text-muted)"
              >
                via MCP
              </div>
            </div>
          </div>
          <span
            v-else
            class="text-(--ui-text-muted)"
          >Team</span>
        </td>
        <td class="px-3 py-3 border-b border-(--ui-border) max-w-0 w-full">
          <NuxtLink
            :to="`/feedback/items/${item.id}`"
            class="block truncate outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-(--ui-primary)"
            :class="item.unread ? 'font-semibold text-(--ui-text-highlighted)' : 'text-(--ui-text-highlighted)'"
          >
            {{ item.title }}
          </NuxtLink>
          <div class="truncate text-[13px] text-(--ui-text-muted) mt-0.5">
            <span
              v-if="item.hasDraft"
              class="font-medium text-(--ui-warning) me-1.5"
            >Draft</span>
            <span
              v-if="item.status && item.status !== 'new'"
              class="sm:hidden font-medium text-(--ui-text-toned)"
            >{{ FEEDBACK_STATUSES[item.status]?.label ?? item.status }} · </span>
            <span
              v-if="item.submitter"
              class="sm:hidden"
            >{{ item.submitter.name || item.submitter.email }}<template v-if="preview(item)"> · </template></span>{{ preview(item) }}
          </div>
        </td>
        <td class="px-3 py-3 border-b border-(--ui-border) hidden md:table-cell">
          <UBadge
            v-if="item.type && FEEDBACK_TYPES[item.type]"
            :color="FEEDBACK_TYPES[item.type]!.color"
            variant="soft"
            size="md"
          >
            {{ FEEDBACK_TYPES[item.type]!.label }}
          </UBadge>
        </td>
        <td class="px-3 py-3 border-b border-(--ui-border) hidden sm:table-cell">
          <UBadge
            v-if="item.status"
            :color="FEEDBACK_STATUSES[item.status]?.color ?? 'neutral'"
            :variant="item.status === 'new' || item.status === 'pending' ? 'soft' : 'outline'"
            size="md"
          >
            {{ FEEDBACK_STATUSES[item.status]?.label ?? item.status }}
          </UBadge>
        </td>
        <td class="px-3 py-3 border-b border-(--ui-border) hidden lg:table-cell text-(--ui-text-muted) whitespace-nowrap">
          <span
            v-if="item.messageCount > 0"
            class="inline-flex items-center gap-1"
            :title="`${item.messageCount} message${item.messageCount === 1 ? '' : 's'}`"
          >
            <UIcon
              name="i-lucide-mail"
              class="size-3.5"
            />{{ item.messageCount }}
          </span>
        </td>
        <td class="px-3 py-3 border-b border-(--ui-border) text-right text-(--ui-text-muted) whitespace-nowrap align-top sm:align-middle">
          <RelativeTime
            :value="item.closedAt ?? item.lastActivityAt"
            hover-only
            class="relative z-10"
          />
        </td>
      </tr>
    </tbody>
  </table>
</template>
