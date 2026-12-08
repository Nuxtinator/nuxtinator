// Plugs feedback items into the records detail page as a conversation: the
// person's report is its first card, the messages with them are merged into
// the timeline, the composer has a Reply tab beside the internal note, and
// comments read as internal notes, which can also mark the item done. Feedback records open at
// /feedback/items/<id>. A CRM contact's page lists the feedback sent from its addresses.
import {
  registerRecordsComposerMode,
  registerRecordsConversation,
  registerRecordsDetailPanel,
  registerRecordsInternalComments,
  registerRecordsTimelineSource,
  registerRecordsTypeRoute
} from '#records'
import { FEEDBACK_RECORD_TYPE } from '../utils/manifests/feedback'
import type { FeedbackItemInfo, FeedbackMessage } from '../utils/feedback-types'
import ReportEntry from '../components/feedback/ReportEntry.vue'
import MessageEntry from '../components/feedback/MessageEntry.vue'
import MessageComposer from '../components/feedback/MessageComposer.vue'
import ContactFeedbackPanel from '../components/feedback/ContactFeedbackPanel.vue'

export default defineNuxtPlugin(() => {
  const recordTypes = [FEEDBACK_RECORD_TYPE]

  registerRecordsTypeRoute({ id: 'feedback:items', recordType: FEEDBACK_RECORD_TYPE, base: '/feedback/items' })

  registerRecordsConversation({ id: 'feedback:conversation', recordTypes, heading: 'Conversation', hideCreated: true })

  // What the person sent, as the conversation's first card. Items the team
  // filed themselves have no report.
  registerRecordsTimelineSource({
    id: 'feedback:report',
    recordTypes,
    component: ReportEntry,
    async load({ recordId }) {
      const info = await $fetch<FeedbackItemInfo>(`/api/feedback/items/${recordId}/info`)
      const sub = info.submission ?? {}
      const sent = !!(sub.problem_description || sub.suggested_fix || info.submitter)
      return sent ? [{ id: 'report', createdAt: new Date(info.createdAt).toISOString(), data: null }] : []
    }
  })

  registerRecordsTimelineSource({
    id: 'feedback:messages',
    recordTypes,
    component: MessageEntry,
    async load({ recordId }) {
      const res = await $fetch<{ messages: FeedbackMessage[] }>(`/api/feedback/items/${recordId}/messages`)
      return res.messages.map(m => ({ id: m.id, createdAt: m.createdAt, data: m }))
    }
  })

  registerRecordsComposerMode({ id: 'feedback:message', recordTypes, label: 'Reply', icon: 'i-lucide-reply', component: MessageComposer })

  registerRecordsInternalComments({ id: 'feedback:notes', recordTypes, label: 'Internal note', closeOption: { label: 'Mark as done', status: 'done' } })

  registerRecordsDetailPanel({ id: 'feedback:contact-items', recordTypes: ['contacts'], component: ContactFeedbackPanel, order: 60 })
})
