<script setup lang="ts">
// Rich text editor for one field. The value is Markdown in and out: headings,
// bulleted, numbered and checkbox lists, quotes, bold/italic/strike/code,
// links, images, people ("@") and links to other records ("#" opens a
// search; a pick becomes a chip that opens that record and shows its name of
// the moment). "/" opens a menu of everything that can be inserted. It commits when
// focus leaves the field and when it is torn down, and only if the text
// changed. `readonly` shows the same rendering without the toolbar. Clicking
// a link or a record chip opens it, in both modes.
//
// Images are files on the record: a pasted, dropped or picked image uploads
// to `imageUploadUrl` and is stored as `![name](attachment:<file id>)`.
// `images` supplies each saved one's current link, which is what the editor
// shows. While one uploads, the text shows the local file, dimmed, and a line
// under the text says so. The server keeps the text and its files in step
// when the text is saved, and deletes uploads no save showed.
//
// `composer` makes it a comment box: shorter, nothing commits on its own,
// Cmd/Ctrl+Enter emits `submit`, and the parent reads the text through the
// exposed `value()` / `changed()` / `empty` / `uploading`.
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { RECORDS_COLOR_MARKS } from '#records/editor'
import { Selection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/vue-3'
import type { EditorCustomHandlers, EditorMentionMenuItem, EditorSuggestionMenuItem, EditorToolbarItem } from '@nuxt/ui'
import type { RecordsAttachmentValue } from '#records'
import { recordsChipLabel, recordsChipRecordId, type RecordsChipNode } from '../../../composables/useRecordsRichTextChips'
import type { RecordsFieldSetting } from '../../../utils/field-kinds'

const props = withDefaults(defineProps<{
  field?: RecordsFieldSetting
  modelValue: unknown
  readonly?: boolean
  /** The files the text's images show, for their current links. */
  images?: RecordsAttachmentValue[]
  /** Where a new image uploads; without it images can't be added. */
  imageUploadUrl?: string
  /** A comment box rather than a field (see above). */
  composer?: boolean
  placeholder?: string
  /** Puts the cursor at the end of the text once it shows. */
  autofocus?: boolean
  /** 'warning' frames the box in amber, for an internal note. */
  tone?: 'warning'
}>(), {
  field: undefined,
  readonly: false,
  images: () => [],
  imageUploadUrl: undefined,
  composer: false,
  placeholder: 'Write something, or type / for headings, lists and more…',
  autofocus: false,
  tone: undefined
})

const emit = defineEmits<{
  commit: [value: string | null]
  /** Cmd/Ctrl+Enter in a comment box. */
  submit: []
}>()

const toast = useToast()
const { openHref, openChip, recordSearch, peopleSearch, handlers: chipHandlers } = useRecordsRichTextChips({ readonly: () => props.readonly })

const extensions = [TaskList, TaskItem.configure({ nested: true }), ...RECORDS_COLOR_MARKS]

// --- images: stored by file id, shown by link ---------------------------------

const ATTACHMENT_RE = /\]\(attachment:([0-9a-f-]{36})\)/gi
// Every link seen for a file, so text written under an older link still maps
// back to its file.
const idByUrl = new Map<string, string>()
const urlById = computed(() => new Map(props.images.map(f => [f.id, f.url])))
watch(() => props.images, (files) => {
  for (const file of files) idByUrl.set(file.url, file.id)
}, { immediate: true })

function toEditor(markdown: string): string {
  return markdown.replace(ATTACHMENT_RE, (whole, id: string) => {
    const url = urlById.value.get(id)
    return url ? `](${url})` : whole
  })
}
// An image still uploading points at a local preview, which is never stored.
const PREVIEW_RE = /!\[[^\]]*\]\(blob:[^)]*\)/g
function toStored(markdown: string): string {
  let out = markdown.replace(PREVIEW_RE, '')
  for (const [url, id] of idByUrl) out = out.split(`](${url})`).join(`](attachment:${id})`)
  return out
}

// --- value ------------------------------------------------------------------

const current = computed(() => typeof props.modelValue === 'string' ? props.modelValue : '')
const draft = ref(toEditor(current.value))

const root = ref<HTMLElement | null>(null)
const editorRef = shallowRef<{ editor?: Editor } | null>(null)
const focused = ref(false)

// The editor writes Markdown its own way (bullet marks, line breaks), so
// "changed" is judged against its rendering of the stored value, not the
// stored string.
const serialize = () => toStored(editorRef.value?.editor?.getMarkdown() ?? draft.value).trim()
let baseline = current.value.trim()
function rebase() {
  nextTick(() => {
    baseline = serialize()
  })
}
onMounted(() => {
  rebase()
  refreshChipNames()
  if (props.autofocus) nextTick(focusEnd)
})

// An image has no place for the cursor after it, so it stays selected once it
// goes in, and typing on would replace it. This puts the cursor after `pos`
// (just past an image), adding an empty line when nothing follows; the line
// adds nothing to the stored Markdown.
function cursorAfter(editor: Editor, pos: number, addToHistory = true) {
  const tr = editor.state.tr
  if (pos >= tr.doc.content.size) tr.insert(tr.doc.content.size, editor.schema.nodes.paragraph!.create())
  tr.setSelection(Selection.near(tr.doc.resolve(pos), 1))
  if (!addToHistory) tr.setMeta('addToHistory', false)
  editor.view.dispatch(tr)
}

function focusEnd() {
  const editor = editorRef.value?.editor
  if (!editor || editor.isDestroyed) return
  if (editor.state.doc.lastChild?.isAtom) cursorAfter(editor, editor.state.doc.content.size, false)
  editor.commands.focus('end')
}

watch(current, (value) => {
  if (focused.value || value.trim() === serialize()) return
  draft.value = toEditor(value)
  rebase()
  refreshChipNames()
})

function commit() {
  if (props.readonly || props.composer) return
  const next = serialize()
  if (next === baseline) return
  baseline = next
  emit('commit', next === '' ? null : next)
}

function onFocusOut(event: FocusEvent) {
  if (root.value?.contains(event.relatedTarget as Node | null)) return
  focused.value = false
  commit()
}
onBeforeUnmount(commit)

// --- image upload -----------------------------------------------------------

// Images on their way up, shown as a count under the text.
const uploads = ref(0)
const fileInput = ref<HTMLInputElement | null>(null)

const imageFiles = (list: FileList | null | undefined) =>
  [...(list ?? [])].filter(file => recordsIsImage({ mime: file.type }))

// Points the image showing `preview` at its uploaded file, or drops it.
function settlePreview(preview: string, file: RecordsAttachmentValue | null) {
  const editor = editorRef.value?.editor
  if (!editor || editor.isDestroyed) return
  const tr = editor.state.tr
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'image' || node.attrs.src !== preview) return
    const at = tr.mapping.map(pos)
    if (file) tr.setNodeMarkup(at, undefined, { ...node.attrs, src: file.url, alt: file.name })
    else tr.delete(at, at + node.nodeSize)
  })
  if (tr.docChanged) editor.view.dispatch(tr)
}

async function insertImages(files: File[], pos?: number) {
  const editor = editorRef.value?.editor
  if (!editor || !props.imageUploadUrl || files.length === 0) return
  const previews = files.map(file => URL.createObjectURL(file))
  editor.chain().focus().insertContentAt(
    pos ?? editor.state.selection.to,
    files.map((file, i) => ({ type: 'image', attrs: { src: previews[i], alt: file.name || 'image' } }))
  ).run()
  cursorAfter(editor, editor.state.selection.to)
  uploads.value += files.length
  try {
    const body = new FormData()
    for (const file of files) body.append('file', file, file.name || 'image.png')
    const res = await $fetch<{ files: RecordsAttachmentValue[] }>(props.imageUploadUrl, { method: 'POST', body })
    const added = res.files.slice(-files.length)
    previews.forEach((preview, i) => {
      const file = added[i] ?? null
      if (file) idByUrl.set(file.url, file.id)
      settlePreview(preview, file)
    })
  } catch (err) {
    for (const preview of previews) settlePreview(preview, null)
    toast.add({ title: recordsErrorMessage(err, 'Image upload failed'), color: 'error' })
  } finally {
    uploads.value -= files.length
    for (const preview of previews) URL.revokeObjectURL(preview)
    // Focus may have left while the image was on its way.
    if (!focused.value) commit()
  }
}

function onPick(event: Event) {
  const input = event.target as HTMLInputElement
  insertImages(imageFiles(input.files))
  input.value = ''
}

// --- clicks, paste and drop ---------------------------------------------------

const editorProps = {
  handleClickOn(_view: unknown, _pos: number, node: RecordsChipNode, _nodePos: number, event: MouseEvent) {
    return openChip(node, event)
  },
  handleClick(_view: unknown, _pos: number, event: MouseEvent) {
    const href = (event.target as HTMLElement | null)?.closest('a')?.getAttribute('href')
    if (!href) return false
    event.preventDefault()
    openHref(href, event)
    return true
  },
  handlePaste(_view: unknown, event: ClipboardEvent) {
    const files = imageFiles(event.clipboardData?.files)
    if (files.length === 0 || !props.imageUploadUrl) return false
    event.preventDefault()
    insertImages(files)
    return true
  },
  handleDrop(view: { posAtCoords: (coords: { left: number, top: number }) => { pos: number } | null }, event: DragEvent, _slice: unknown, moved: boolean) {
    const files = moved ? [] : imageFiles(event.dataTransfer?.files)
    if (files.length === 0 || !props.imageUploadUrl) return false
    event.preventDefault()
    insertImages(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
    return true
  },
  handleKeyDown(_view: unknown, event: KeyboardEvent) {
    if (!props.composer || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return false
    event.preventDefault()
    emit('submit')
    return true
  }
}

// --- record chip names ---------------------------------------------------------

// A record chip stores the name the record had when it was linked. Once the
// text is in the editor, each chip takes the record's current name; a chip
// whose record the reader can't open keeps what it says. This is not an edit:
// it stays out of undo, and text that was unchanged stays unchanged.
const recordIdOf = recordsChipRecordId

async function refreshChipNames() {
  await nextTick()
  const ids = new Set<string>()
  editorRef.value?.editor?.state.doc.descendants((node) => {
    const id = recordIdOf(node)
    if (id) ids.add(id)
  })
  if (ids.size === 0) return
  let names: Map<string, string>
  try {
    const res = await $fetch<{ items: Array<{ id: string, name: string }> }>('/api/records/names', {
      query: { ids: [...ids].slice(0, 100).join(',') }
    })
    names = new Map(res.items.map(item => [item.id, recordsChipLabel(item.name)]))
  } catch {
    return
  }
  const editor = editorRef.value?.editor
  if (!editor || editor.isDestroyed) return
  const unchanged = serialize() === baseline
  const tr = editor.state.tr
  editor.state.doc.descendants((node, pos) => {
    const name = names.get(recordIdOf(node) ?? '')
    if (name && name !== node.attrs.label) tr.setNodeMarkup(pos, undefined, { ...node.attrs, label: name })
  })
  if (!tr.docChanged) return
  editor.view.dispatch(tr.setMeta('addToHistory', false))
  if (unchanged) baseline = serialize()
}

// --- toolbar and "/" menu ---------------------------------------------------

const handlers: EditorCustomHandlers = {
  ...chipHandlers,
  pickImage: {
    canExecute: () => true,
    execute: (editor: Editor) => {
      fileInput.value?.click()
      return editor.chain().focus()
    },
    isActive: () => false
  }
}

const slashItems = computed(() => [
  [
    { type: 'label', label: 'Text' },
    { kind: 'heading', level: 1, label: 'Heading 1', icon: 'i-lucide-heading-1' },
    { kind: 'heading', level: 2, label: 'Heading 2', icon: 'i-lucide-heading-2' },
    { kind: 'heading', level: 3, label: 'Heading 3', icon: 'i-lucide-heading-3' },
    { kind: 'blockquote', label: 'Quote', icon: 'i-lucide-text-quote' },
    { kind: 'codeBlock', label: 'Code block', icon: 'i-lucide-square-code' },
    { kind: 'horizontalRule', label: 'Divider', icon: 'i-lucide-minus' }
  ],
  [
    { type: 'label', label: 'Lists' },
    { kind: 'bulletList', label: 'Bulleted list', icon: 'i-lucide-list' },
    { kind: 'orderedList', label: 'Numbered list', icon: 'i-lucide-list-ordered' },
    { kind: 'taskList', label: 'Checklist', icon: 'i-lucide-list-checks' }
  ],
  [
    { type: 'label', label: 'Insert' },
    ...(props.imageUploadUrl ? [{ kind: 'pickImage', label: 'Image', icon: 'i-lucide-image' }] : []),
    { kind: 'personMention', label: 'Mention someone', icon: 'i-lucide-at-sign' },
    { kind: 'recordLink', label: 'Link a card', icon: 'i-lucide-hash' }
  ]
] as EditorSuggestionMenuItem[][])

const tip = (text: string) => ({ 'tooltip': { text }, 'aria-label': text })
const toolbarItems = computed(() => [
  [
    { kind: 'heading', level: 1, icon: 'i-lucide-heading-1', ...tip('Heading 1') },
    { kind: 'heading', level: 2, icon: 'i-lucide-heading-2', ...tip('Heading 2') },
    { kind: 'heading', level: 3, icon: 'i-lucide-heading-3', ...tip('Heading 3') }
  ],
  [
    { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold', ...tip('Bold') },
    { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic', ...tip('Italic') },
    { kind: 'mark', mark: 'strike', icon: 'i-lucide-strikethrough', ...tip('Strikethrough') },
    { kind: 'mark', mark: 'code', icon: 'i-lucide-code', ...tip('Code') },
    { slot: 'color' }
  ],
  [
    { kind: 'bulletList', icon: 'i-lucide-list', ...tip('Bulleted list') },
    { kind: 'orderedList', icon: 'i-lucide-list-ordered', ...tip('Numbered list') },
    { kind: 'taskList', icon: 'i-lucide-list-checks', ...tip('Checklist') },
    { kind: 'blockquote', icon: 'i-lucide-text-quote', ...tip('Quote') }
  ],
  [
    { slot: 'link' },
    ...(props.imageUploadUrl ? [{ slot: 'image' }] : []),
    { kind: 'personMention', icon: 'i-lucide-at-sign', ...tip('Mention someone (@)') },
    { kind: 'recordLink', icon: 'i-lucide-hash', ...tip('Link a card (#)') }
  ]
] as EditorToolbarItem[][])

defineExpose({
  value: serialize,
  changed: () => serialize() !== baseline,
  empty: computed(() => draft.value.trim() === ''),
  uploading: computed(() => uploads.value > 0)
})
</script>

<template>
  <div
    ref="root"
    class="records-rich-text rounded-md"
    :class="readonly ? '' : tone === 'warning'
      ? 'ring ring-amber-300 dark:ring-amber-700 focus-within:ring-2 focus-within:ring-amber-500 bg-(--ui-bg)'
      : 'ring ring-(--ui-border-accented) focus-within:ring-2 focus-within:ring-(--ui-primary) bg-(--ui-bg)'"
    @focusin="focused = true"
    @focusout="onFocusOut"
  >
    <UEditor
      ref="editorRef"
      v-slot="{ editor }"
      v-model="draft"
      content-type="markdown"
      :markdown="{ markedOptions: { gfm: true, breaks: true } }"
      :editable="!readonly"
      :extensions="extensions"
      :handlers="handlers"
      :editor-props="editorProps"
      :placeholder="readonly ? undefined : { placeholder, mode: 'firstLine' }"
      :ui="{ base: ['text-sm *:my-2 [&_p]:leading-6 [&_li]:my-0', readonly ? 'sm:px-0' : ['px-3 py-2.5 sm:px-3', composer ? 'min-h-20' : 'min-h-32']] }"
    >
      <template v-if="!readonly">
        <UEditorToolbar
          :editor="editor"
          :items="toolbarItems"
          class="border-b border-(--ui-border) px-1.5 py-1 overflow-x-auto"
        >
          <template #link>
            <RecordsFieldsRichTextLinkPopover :editor="editor" />
          </template>
          <template #color>
            <RecordsFieldsRichTextColorPopover :editor="editor" />
          </template>
          <template #image>
            <UTooltip text="Image">
              <UButton
                icon="i-lucide-image"
                color="neutral"
                variant="ghost"
                size="sm"
                :loading="uploads > 0"
                aria-label="Image"
                @click="fileInput?.click()"
              />
            </UTooltip>
          </template>
        </UEditorToolbar>
        <input
          ref="fileInput"
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
          multiple
          class="hidden"
          @change="onPick"
        >
        <UEditorSuggestionMenu
          :editor="editor"
          :items="slashItems"
          plugin-key="insertMenu"
        />
        <UEditorMentionMenu
          v-model:search-term="peopleSearch.term.value"
          :editor="editor"
          :items="peopleSearch.items.value"
          char="@"
          plugin-key="personMentionMenu"
          ignore-filter
        />
        <UEditorMentionMenu
          v-model:search-term="recordSearch.term.value"
          :editor="editor"
          :items="recordSearch.items.value"
          char="#"
          plugin-key="recordLinkMenu"
          ignore-filter
        />
      </template>
    </UEditor>
    <div
      v-if="uploads > 0"
      role="status"
      class="flex items-center gap-1.5 border-t border-(--ui-border) px-3 py-1.5 text-xs text-(--ui-text-muted)"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-3.5 animate-spin"
      />
      {{ uploads === 1 ? 'Uploading image…' : `Uploading ${uploads} images…` }}
    </div>
  </div>
</template>
