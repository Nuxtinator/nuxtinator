// Opens the landing page's folder name modal (ViewsFolderModal): to add a
// folder, putting `view` in it when given, or to rename `folder`.
import type { ViewsFolder } from '../utils/views-types'

export interface ViewsFolderModalRequest {
  folder?: ViewsFolder
  view?: { id: string, name: string }
}

export function useViewsFolderModal() {
  const request = useState<ViewsFolderModalRequest | null>('views:folder-modal', () => null)
  return {
    request,
    openCreate: (view?: { id: string, name: string }) => { request.value = { view } },
    openRename: (folder: ViewsFolder) => { request.value = { folder } },
    close: () => { request.value = null }
  }
}
