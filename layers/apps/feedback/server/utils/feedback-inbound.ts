// Answers that arrive by email at `feedback+<reply token>@<domain>`: the
// Reply-To of every team message sent from a domain that receives mail. The
// token names one item; the answer, minus the quoted thread, joins its
// conversation.

import type { H3Event } from 'h3'
import type { InboundHandler } from '#core/server/utils/mail'
import { withRecordOrgContext } from '#tenant/server'
import { sql } from 'kysely'
import { hashFeedbackToken, REPLY_TOKEN_RE } from './feedback-items'
import { FEEDBACK_REPLY_LOCAL, MESSAGE_CAP, receiveFeedbackMessage, stripQuotedReply } from './feedback-messages'
import { currentOrgId } from './feedback-public'

const PREFIX = `${FEEDBACK_REPLY_LOCAL}+`

function htmlToText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, '\n')
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, '\'')
    .replace(/&amp;/g, '&')
}

export const feedbackInboundHandler: InboundHandler = {
  id: 'feedback',
  order: 20,
  match: ({ recipient }) => recipient.local.toLowerCase().startsWith(PREFIX),
  async handle(mail, ctx) {
    const token = ctx.recipient.local.toLowerCase().slice(PREFIX.length)
    if (!REPLY_TOKEN_RE.test(token)) return 'drop'
    const raw = mail.text ?? (mail.html ? htmlToText(mail.html) : '')
    const body = stripQuotedReply(raw).slice(0, MESSAGE_CAP)
    if (!body) return 'drop'
    const hash = hashFeedbackToken(token)
    try {
      // No request here; both kernels resolve the org from the row alone.
      await withRecordOrgContext(null as unknown as H3Event, {
        table: 'feedback_items',
        id: hash,
        idColumn: 'reply_hash',
        validateUuid: false,
        appId: 'feedback'
      }, async (tx) => {
        const item = await tx
          .selectFrom('feedback_items as fi')
          .leftJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
          .select(['fi.record_id', 's.email'])
          .where('fi.reply_hash', '=', hash)
          .executeTakeFirst()
        if (!item) throw createError({ statusCode: 404, statusMessage: 'Not found' })
        // Inbound mail can be delivered twice; the same answer within an hour is one answer.
        const dupe = await tx
          .selectFrom('feedback_messages')
          .select('id')
          .where('record_id', '=', item.record_id)
          .where('direction', '=', 'in')
          .where('body', '=', body)
          .where('created_at', '>', sql<Date>`now() - interval '1 hour'`)
          .executeTakeFirst()
        if (dupe) return
        const from = mail.from
        const fromOther = from && item.email && from.address.toLowerCase() !== item.email.toLowerCase()
        await receiveFeedbackMessage(tx, await currentOrgId(tx), {
          recordId: item.record_id,
          body,
          via: 'email',
          ...(fromOther ? { authorLabel: from!.name || from!.address } : {})
        })
      })
      return 'handled'
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode
      if (status === 404 || status === 410 || status === 423) return 'drop'
      console.error('[feedback] inbound reply failed:', err)
      return 'retry'
    }
  }
}
