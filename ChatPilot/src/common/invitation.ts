import { createHash } from 'node:crypto'

export const inviteDigestPrefix = 'sha256:'

export function digestInvitation(token: string): string {
  return inviteDigestPrefix + createHash('sha256').update(token).digest('hex')
}
