import type { AvatarProps } from '@nuxt/ui'
import { isRecordsPersonRef } from '#records'
import { userAvatarColor, userAvatarProps } from '#core/app/utils/user-avatar'

/**
 * UAvatar props for someone a people field names: their image, else their
 * initials on their color. A people record (a contact) also gets a dashed ring
 * in that color, so people outside the team stand out wherever avatars show.
 */
export function recordsPersonAvatarProps(
  id: string,
  person?: { name?: string | null, avatarUrl?: string | null } | null
): AvatarProps {
  const props = userAvatarProps({ id, name: person?.name, image: person?.avatarUrl })
  if (!isRecordsPersonRef(id)) return props
  return {
    ...props,
    class: [props.class, userAvatarColor(id)?.text, 'border border-dashed border-current'].filter(Boolean).join(' '),
    alt: person?.name ? `${person.name} (contact)` : 'Contact'
  }
}
