import { copy } from '../../copy'
import type { LinkFailure } from '../../people/links'

/** What went wrong, in words. */
export const failureText = (reason: LinkFailure): string => copy.people.errors[reason]
