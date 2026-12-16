import { defineRecordType, RECORDS_REMINDER_FIELD, RECORDS_REPEAT_FIELD } from '#records'
import type { InferRecordShape } from '#records'

// The built-in task type: something to do, optionally assigned to one or
// more people and due on a date. Done is the closed status, so a done task
// leaves default lists the way any closed record does. The assignees field is
// the one people field that shares the task with everyone it names. Subtasks
// are tasks linked through `parent`, to any depth, so a card can show their
// progress and whoever can see a task sees everything under it. A task with
// a due date can repeat and remind. Producer layers (meetings) write their
// action items as tasks.
export const taskManifest = defineRecordType({
  key: 'task',
  label: 'Tasks',
  labelSingular: 'Task',
  icon: 'i-lucide-square-check',
  statusField: 'status',
  dueField: 'due_date',
  sections: {
    details: { label: 'Details', order: 1 }
  },
  fields: {
    name: { kind: 'text', label: 'Name', column: 'name', required: true, section: 'details', order: 1 },
    status: {
      kind: 'key_select',
      label: 'Status',
      column: 'status',
      section: 'details',
      order: 2,
      default: 'open',
      options: {
        open: { label: 'To do', color: 'info' },
        in_progress: { label: 'In progress', color: 'warning' },
        done: { label: 'Done', color: 'success', closed: true }
      }
    },
    assignee: { kind: 'user_select', label: 'Assignees', multiple: true, grantsAccess: true, peopleRecords: true, section: 'details', order: 3 },
    priority: {
      kind: 'key_select',
      label: 'Priority',
      icon: 'i-lucide-flag',
      section: 'details',
      order: 4,
      options: {
        low: { label: 'Low', color: 'neutral' },
        medium: { label: 'Medium', color: 'info' },
        high: { label: 'High', color: 'warning' },
        urgent: { label: 'Urgent', color: 'error' }
      }
    },
    start_date: { kind: 'date', label: 'Start date', icon: 'i-lucide-calendar-arrow-up', section: 'details', order: 5 },
    due_date: { kind: 'date', label: 'Due date', icon: 'i-lucide-calendar', section: 'details', order: 6 },
    reminder: { ...RECORDS_REMINDER_FIELD, section: 'details', order: 7 },
    repeat: { ...RECORDS_REPEAT_FIELD, section: 'details', order: 8 },
    tags: { kind: 'tags', label: 'Tags', section: 'details', order: 9 },
    parent: { kind: 'connection', label: 'Parent task', target: 'task', reverseKey: 'subtasks', hierarchy: 'parent', section: 'details', order: 10 },
    subtasks: { kind: 'connection', label: 'Subtasks', target: 'task', reverseKey: 'parent', hierarchy: 'children', section: 'details', order: 11 },
    description: { kind: 'rich_text', label: 'Description', section: 'details', order: 12 },
    attachments: { kind: 'attachments', label: 'Attachments', icon: 'i-lucide-paperclip', section: 'details', order: 13 }
  },
  card: {
    fields: ['status', 'assignee', 'due_date', 'reminder', 'priority', 'subtasks', 'attachments'],
    connections: { subtasks: 'progress' }
  }
})

declare module '#records' {
  interface RecordTypeRegistry {
    task: InferRecordShape<typeof taskManifest>
  }
}
