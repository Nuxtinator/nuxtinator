// Test-only switch for the one-address limit on the contacts email field,
// set the way a host sets it: by registering the type again. A 404 anywhere else.
import { getRegisteredRecordType, registerRecordType } from '#records/server'

export default defineEventHandler(async (event) => {
  if (!process.env.VITEST) {
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }
  const body = await readBody<{ single?: boolean }>(event)
  const contacts = getRegisteredRecordType('contacts')!
  registerRecordType({
    ...contacts,
    fields: {
      ...contacts.fields,
      contact_email: { ...contacts.fields.contact_email!, single: body?.single === true }
    }
  })
  return { single: body?.single === true }
})
