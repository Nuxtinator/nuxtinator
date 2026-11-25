// Sets what follows a page's own title in the document title:
// `<page title> · <suffix> · <site name>`, skipping empty and repeated parts.
// Shells call it (app.vue, layouts, parent pages like the org settings shell);
// the innermost one mounted wins. Pages set only their own part, with
// `useHead({ title })`.
export function useTitleSuffix(suffix: MaybeRefOrGetter<string | null | undefined>) {
  const siteName = String(useRuntimeConfig().public.appName || '')

  useHead(computed(() => {
    const section = toValue(suffix)
    return {
      // With no page title, `title` is the host's `app.head.title` (the site
      // name), which the dedupe drops.
      titleTemplate: (title?: string) => {
        const parts = [title, section, siteName].filter((p): p is string => !!p)
        return parts.filter((p, i) => parts.lastIndexOf(p) === i).join(' · ')
      }
    }
  }))
}
