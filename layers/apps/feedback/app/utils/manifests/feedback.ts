import { defineRecordType } from '#records'
import type { InferRecordShape } from '#records'

// A feedback item: a bug report or idea someone sent from a site's feedback
// widget, or work the team (or an agent) filed on a project. Its project and
// the person who sent it are refs to the feedback layer's own rows; what that
// person wrote lives with the item in `feedback_items` and is never edited.
// Statuses follow the triage flow: New, Pending (waiting on the person who
// sent it), Discuss, Todo (approved), Doing, then Done or Archive, which close
// it and take it off that person's page.
export const FEEDBACK_RECORD_TYPE = 'feedback'

export const feedbackManifest = defineRecordType({
  key: FEEDBACK_RECORD_TYPE,
  label: 'Feedback',
  labelSingular: 'Feedback',
  icon: 'i-lucide-message-square-warning',
  statusField: 'status',
  permissionPrefix: 'feedback',
  app: 'feedback',
  sections: {
    details: { label: 'Details', order: 1 },
    work: { label: 'Team notes', order: 2 }
  },
  fields: {
    name: { kind: 'text', label: 'Title', column: 'name', required: true, section: 'details', order: 1 },
    status: {
      kind: 'key_select',
      label: 'Status',
      column: 'status',
      section: 'details',
      order: 2,
      default: 'new',
      options: {
        new: { label: 'New', color: 'primary' },
        pending: { label: 'Pending', color: 'warning', description: 'Waiting for a reply from the person who sent it' },
        discuss: { label: 'Discuss', color: 'neutral' },
        todo: { label: 'Todo', color: 'info' },
        doing: { label: 'Doing', color: 'info' },
        done: { label: 'Done', color: 'success', closed: true },
        archive: { label: 'Archive', color: 'neutral', closed: true }
      }
    },
    type: {
      kind: 'key_select',
      label: 'Type',
      icon: 'i-lucide-shapes',
      section: 'details',
      order: 3,
      default: 'bug',
      options: {
        bug: { label: 'Bug', color: 'error' },
        idea: { label: 'Idea', color: 'info' },
        feature: { label: 'Feature', color: 'info' },
        task: { label: 'Task', color: 'neutral' },
        artifact: { label: 'Artifact', color: 'neutral' }
      }
    },
    submitter: { kind: 'ref', label: 'From', icon: 'i-lucide-user-round', source: 'feedback-submitter', readOnly: true, section: 'details', order: 4 },
    project: { kind: 'ref', label: 'Project', icon: 'i-lucide-folder', source: 'feedback-project', required: true, section: 'details', order: 5 },
    assignee: { kind: 'user_select', label: 'Assignees', multiple: true, grantsAccess: true, peopleRecords: false, section: 'details', order: 6 },
    priority: {
      kind: 'key_select',
      label: 'Priority',
      icon: 'i-lucide-flag',
      section: 'details',
      order: 7,
      options: {
        low: { label: 'Low', color: 'neutral' },
        medium: { label: 'Medium', color: 'info' },
        high: { label: 'High', color: 'warning' },
        critical: { label: 'Critical', color: 'error' }
      }
    },
    phase: {
      kind: 'key_select',
      label: 'Phase',
      icon: 'i-lucide-milestone',
      section: 'details',
      order: 8,
      options: {
        backlog: { label: 'Backlog', color: 'neutral' },
        planning: { label: 'Planning', color: 'info' },
        building: { label: 'Building', color: 'warning' },
        testing: { label: 'Testing', color: 'success' }
      }
    },
    tags: { kind: 'tags', label: 'Tags', section: 'details', order: 9 },
    start_date: { kind: 'date', label: 'Start date', icon: 'i-lucide-calendar-arrow-up', section: 'details', order: 10 },
    due_date: { kind: 'date', label: 'Due date', icon: 'i-lucide-calendar', section: 'details', order: 11 },
    description: { kind: 'rich_text', label: 'Description', emptyAsButton: true, section: 'work', order: 1 },
    plan: { kind: 'rich_text', label: 'Plan', icon: 'i-lucide-list-checks', emptyAsButton: true, section: 'work', order: 2 },
    testing_results: { kind: 'rich_text', label: 'Testing results', icon: 'i-lucide-flask-conical', emptyAsButton: true, section: 'work', order: 3 },
    what_was_done: { kind: 'rich_text', label: 'What was done', icon: 'i-lucide-circle-check-big', emptyAsButton: true, section: 'work', order: 4 },
    attachments: { kind: 'attachments', label: 'Files', icon: 'i-lucide-paperclip', section: 'work', order: 5 }
  },
  card: {
    fields: ['type', 'submitter', 'assignee', 'priority', 'tags', 'attachments']
  }
})

declare module '#records' {
  interface RecordTypeRegistry {
    feedback: InferRecordShape<typeof feedbackManifest>
  }
}
