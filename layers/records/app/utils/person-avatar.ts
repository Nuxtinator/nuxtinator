import type { AvatarProps } from '@nuxt/ui'
import { isRecordsPersonRef } from '#records'
import { userAvatarProps } from '#core/app/utils/user-avatar'

/**
 * UAvatar props for someone a people field names: a user's image or
 * initials, or for a people record (a contact) a contact icon on their color,
 * so people outside the team stand out wherever avatars show.
 */
export function recordsPersonAvatarProps(
  id: string,
  person?: { name?: string | null, avatarUrl?: string | null } | null
): AvatarProps {
  const props = userAvatarProps({ id, name: person?.name, image: person?.avatarUrl })
  if (!isRecordsPersonRef(id)) return props
  return { ...props, icon: 'i-lucide-contact-round', alt: person?.name ? `${person.name} (contact)` : 'Contact' }
}
