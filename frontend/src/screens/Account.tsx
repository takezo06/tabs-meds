import type { JSX } from 'react'
import { copy } from '../copy'
import { Page } from '../ui/Page'

// Stub: order 5 (plans/accounts/orders/5-account-ui.md).
export function AccountScreen({ mode: _mode }: { mode: 'create' | 'signin' | 'recover' }): JSX.Element {
  return <Page title={copy.account.createTitle}>{null}</Page>
}
