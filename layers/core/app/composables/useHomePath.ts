import { useActiveOrg } from '#tenant'

// Where the top bar's name and the rail's top link go: `rail.launcher.path`
// when a host sets one, otherwise the app launcher.
export function useHomePath() {
  const launcher = useAppConfig().rail?.launcher as boolean | { path?: string } | undefined
  const custom = typeof launcher === 'object' ? launcher.path : undefined
  const { slug } = useActiveOrg()
  return computed(() => custom ?? launcherPath(slug.value))
}
