import type { JSX } from 'react'
import { Page } from '../ui/Page'

// Stub: order 6 (plans/accounts/orders/6-people-ui.md).
export function AddPersonScreen({ username }: { username: string }): JSX.Element {
  return <Page title={username}>{null}</Page>
}
