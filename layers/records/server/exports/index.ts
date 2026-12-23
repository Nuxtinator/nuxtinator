// Server entry for the `#records/server` alias — the surface consumer layers
// (crm, inbox, views, meetings) import kernel services and extension points
// from.

// The records permission set, for layers that register MCP tools under
// records scopes and must make sure those scopes exist first.
export { RECORDS_PERMISSIONS, RECORDS_PERMISSION_META } from '../../app/utils/permissions'

export {
  registerRecordType,
  registerRecordFieldExtension,
  getRegisteredRecordTypes,
  getRegisteredRecordType,
  registerRecordsFieldFilter,
  runRecordsFieldFilters,
  registerRecordsStorageDriver,
  getRecordsStorageDriver,
  registerRecordsFieldKindServer,
  getRecordsFieldKindServer,
  isRecordsFieldKindAvailable,
  registerRecordsClosingHook,
  registerRecordsRepeatHook,
  registerRecordsPatchGuard,
  runRecordsPatchGuards,
  registerRecordsVisibilitySource,
  registerRecordsRefSource,
  getRecordsRefSource,
  registerRecordsLinkResolver,
  recordsLinkFor,
  registerRecordsPeopleType,
  getRecordsPeopleType,
  recordsFieldTakesPeopleRecords
} from '../utils/records-registry'
export type {
  RecordsFieldPatch,
  RecordsFieldFilterPhase,
  RecordsFieldFilter,
  RecordsStorageDriver,
  RecordsFieldKindServer,
  RecordsListItem,
  RecordsListPatch,
  RecordsFilterCond,
  RecordsFilterHelpers,
  RecordsClosingEvent,
  RecordsClosingHook,
  RecordsRepeatEvent,
  RecordsRepeatHook,
  RecordsPatchGuard,
  RecordsVisibilitySource,
  RecordsShareVia,
  RecordsRefSource,
  RecordsRefTarget,
  RecordsLinkResolver
} from '../utils/records-registry'

export {
  getRecordTypes,
  getRecordType,
  getRecordTypeFields,
  recordsAccessGrantingKeys,
  getRecordsHierarchy,
  recordsHierarchyOf,
  RECORDS_DEFAULT_PERMISSION_PREFIX
} from '../utils/definition-settings'
export type { RecordTypeSetting, RecordsFieldSetting, RecordsHierarchy } from '../utils/definition-settings'

export { holdRecordsSettings } from '../utils/held-settings'

export { normalizeChannelValue, channelFingerprint } from '../utils/normalize'
export type { NormalizedChannelValue } from '../utils/normalize'

export { hydrateRecords, getRecord, applyFieldPatch, deleteRecord, activityValue } from '../utils/record-storage'
export { readRecordsPeopleValues, recordsPeopleRecordsNamed, recordsPeopleTypeKey, searchRecordsPeople, listRecordsPersonAssignments } from '../utils/people-refs'
export type { RecordsPerson, RecordsPersonAssignment } from '../utils/people-refs'
export type { RecordRow, RecordsHydratedRecord, ApplyFieldPatchOpts } from '../utils/record-storage'
export type { RecordsRefValue } from '#records'

export {
  addRecordAttachment,
  applyAttachmentsPatch,
  beginRecordAttachmentUpload,
  completeRecordAttachmentUpload,
  copyRecordAttachments,
  deleteRecordAttachments,
  listRecordAttachments,
  RECORDS_ATTACHMENT_MAX_MB,
  RECORDS_ATTACHMENTS_PER_FIELD,
  RECORDS_UPLOAD_URL_TTL_SECONDS
} from '../utils/attachments'
export type { RecordsAttachmentFile, RecordsAttachmentUpload } from '../utils/attachments'

export { requireShareConfirmation, requireMoveConfirmation, recordsUnsharedAssignees, RECORDS_SHARE_CONFIRMATION } from '../utils/share-confirmation'
export type { RecordsSharingMode, RecordsShareConfirmationUser } from '../utils/share-confirmation'

export { permFor, RECORD_ACTIONS } from '../utils/records-perms'
export type { RecordAction, RecordsTypeRoleGrants, RecordsTypeTeamGrants } from '../utils/records-perms'

export {
  resolveTypePermission,
  resolveTypeCapabilities,
  requireTypePermission,
  canUpdateRecord,
  requireRecordUpdate,
  requireRecordPatch
} from '../utils/type-permissions'
export { isRecordsSelfOp, isRecordsSelfPatch } from '../utils/self-service'
export type { RecordsTypeCapabilities } from '../utils/type-permissions'

export { listMatrixRoles, buildRoleGrantsView } from '../utils/role-grants-admin'
export type {
  RecordsMatrixRole,
  RecordsEffectiveGrantCell,
  RecordsTypeEffectiveGrants,
  RecordsRoleGrantsView
} from '../utils/role-grants-admin'

export { requireGrantTarget, assertRecordsPermissionSlug, listRecordsUserGrants } from '../utils/user-grants'
export type { RecordsUserGrantEntry } from '../utils/user-grants'

export { listRecords, matchingRecordIds, listRecordsTagValues, requireRecordType, requireAnyRecordTypeRead, assertRecordVisible, parseRecordsFilterGroup, recordsExtraFilterOps, visibleRecordIds, recordsNamesOf, recordsVisibilityScope, RECORDS_VIRTUAL_SCALAR_KINDS, RECORDS_POSITION_KEY } from '../utils/list-records'
export { canOrderRecordsUnder, lockRecordsOrderUnder, placeRecordUnder, recordsOrderedUnder } from '../utils/child-order'
export type { RecordsListOpts, RecordListItem, RecordsListResult, RecordsVisibilityScope, RecordsVirtualField } from '../utils/list-records'
export { RECORDS_FILTER_ME, recordsFilterRuleCount } from '../../client/filters'
export type { RecordsFilterGroup, RecordsFilterNode, RecordsFilterRule, RecordsFilterOp, RecordsFilterRuleOp, RecordsFilterExtraOp } from '../../client/filters'

export { closingRulesOf, isClosedStatus } from '../utils/closing'

export { sendDueRecordsReminders } from '../utils/reminders'
export { recordsRepeatShift, duplicateRecord } from '../utils/repeat'
export type { RecordsClosingRules } from '../utils/closing'

export { recordRecordsActivity } from '../utils/records-activity'
export type { RecordsActivityAction, RecordsActivityOpts } from '../utils/records-activity'

export {
  listComments,
  addComment,
  updateComment,
  deleteComment,
  getCommentRecord,
  encodeTimelineCursor,
  decodeTimelineCursor,
  clampTimelineLimit
} from '../utils/comments'
export type {
  RecordsComment,
  RecordsCommentPage,
  RecordsCommentRef,
  AddCommentOpts,
  CommentModerationOpts,
  RecordsTimelineCursor,
  RecordsTimelineListOpts
} from '../utils/comments'

export {
  beginDraftImageUpload,
  completeDraftImageUpload,
  listRecordTextImages,
  recordsImageDraftKey,
  RECORDS_IMAGE_TYPES
} from '../utils/text-images'

export { listActivity } from '../utils/activity'
export type { RecordsActivityItem, RecordsActivityPage } from '../utils/activity'

export { listShares, listShareVia, addShare, removeShare, hasEditShare } from '../utils/shares'
export type { RecordsShareEntry, RecordsShareLevel } from '../utils/shares'

export {
  createRecordType,
  updateRecordType,
  updateTypeRoleGrants,
  updateTypeTeamGrants,
  deleteRecordType,
  createField,
  updateField,
  deleteField,
  availableAdminFieldKinds,
  RECORDS_SCHEMA_SLUG_RE,
  RECORDS_OPTION_KEY_RE,
  RECORDS_ADMIN_FIELD_KINDS
} from '../utils/schema-admin'
export type {
  RecordsAdminFieldKind,
  CreateRecordTypeInput,
  UpdateRecordTypePatch,
  CreateFieldInput,
  UpdateFieldPatch
} from '../utils/schema-admin'

// Reading people ("@") and record links ("#") out of rich text Markdown.
export { recordsMentionedUserIds, recordsLinkedRecordIds } from '../utils/rich-text'
