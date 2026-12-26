import type { JSX } from 'react'
import { copy } from '../copy'
import { Page } from '../ui/Page'

// Stub: order 6 (plans/accounts/orders/6-people-ui.md).
export function PersonScreen({ linkId: _linkId }: { linkId: string }): JSX.Element {
  return <Page title={copy.people.title}>{null}</Page>
}
