import { registerPermissions } from '#core/server/utils/permissions-registry'
import { registerDefaultGrants } from '#core/server/utils/default-grants-registry'
import { registerApp } from '#core/server/utils/app-registry'
import { registerSetting } from '#core/server/utils/settings-registry'
import { registerTeamContainer } from '#core/server/utils/team-access'
import { registerInboundHandler, registerMailStream } from '#core/server/utils/mail'
import { migrationsReady } from '#core/server/utils/migration-status'
import { withAdvisoryLock } from '#core/server/utils/advisory-lock'
import {
  registerRecordType,
  registerRecordsRefSource,
  registerRecordsVisibilitySource
} from '#records/server'
import { registerBuiltInView } from '#views/server'
import {
  FEEDBACK_PERMISSIONS,
  FEEDBACK_PERMISSION_META,
  FEEDBACK_DEFAULT_GRANTS
} from '../../app/utils/permissions'
import { feedbackManifest } from '../../app/utils/manifests/feedback'
import {
  FEEDBACK_SETTINGS_NAMESPACE,
  DEFAULT_NOTIFY_SETTING_KEY,
  sanitizeNotifyUserIds
} from '../utils/notify-recipients'
import { feedbackProjectRefSource, feedbackSubmitterRefSource, feedbackVisibilitySource } from '../utils/feedback-access'
import { feedbackBoardView } from '../utils/feedback-board'
import { feedbackInboundHandler } from '../utils/feedback-inbound'
import { FEEDBACK_MAIL_STREAM, FEEDBACK_REPLY_LOCAL } from '../utils/feedback-messages'
import { convertLegacyCards } from '../utils/feedback-convert'

// One replica copies the old board at a time.
const CONVERT_LOCK_KEY = '7346021840115'

export default defineNitroPlugin(() => {
  registerPermissions(FEEDBACK_PERMISSIONS, FEEDBACK_PERMISSION_META)
  registerDefaultGrants('feedback', FEEDBACK_DEFAULT_GRANTS)

  registerTeamContainer({
    appId: 'feedback',
    table: 'projects',
    visibilityColumn: 'visibility',
    teamsTable: 'feedback_project_teams',
    allTeamsPermission: 'feedback.all_teams'
  })

  registerRecordType(feedbackManifest)
  registerRecordsVisibilitySource(feedbackVisibilitySource)
  registerRecordsRefSource(feedbackProjectRefSource)
  registerRecordsRefSource(feedbackSubmitterRefSource)
  registerBuiltInView(feedbackBoardView)

  // Messages to the people who sent feedback. Replies come back to this
  // stream's domain, so it needs one that receives mail; without one, messages
  // go out on core's system stream and people answer on their page.
  registerMailStream({ id: FEEDBACK_MAIL_STREAM, label: 'Feedback', defaultLocal: FEEDBACK_REPLY_LOCAL, orgAssignable: true, needsReceive: true, queued: true })
  registerInboundHandler(feedbackInboundHandler)

  // Org-wide default notification recipients. Used when a project hasn't chosen
  // its own list. Default is empty (notify no one); the value is a user-id list
  // editable from the Feedback settings UI.
  registerSetting<string[]>({
    namespace: FEEDBACK_SETTINGS_NAMESPACE,
    key: DEFAULT_NOTIFY_SETTING_KEY,
    default: [],
    parse: sanitizeNotifyUserIds,
    label: 'Default notification recipients'
  })

  registerApp({
    id: 'feedback',
    title: 'Feedback',
    path: '/feedback',
    icon: 'i-lucide-bug',
    requiredPermission: 'feedback.access',
    category: 'tools'
  })

  // Cards from the old board become feedback items once the schema is ready.
  migrationsReady()
    .then(async ({ database }) => {
      if (!database) return
      await withAdvisoryLock(CONVERT_LOCK_KEY, { scope: 'feedback', label: 'old board copy' }, async () => {
        const n = await convertLegacyCards()
        if (n > 0) console.log(`[feedback] copied ${n} card(s) from the old board to feedback items`)
      })
    })
    .catch(err => console.error('[feedback] copying old board cards failed:', err))
})
