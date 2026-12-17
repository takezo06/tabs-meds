import { errorKind } from '@tabs-meds/shared'
import { Component, type ErrorInfo, type JSX, type ReactNode } from 'react'
import { copy } from './copy'
import { Button } from './ui/Button'
import { Page } from './ui/Page'

/**
 * Catches a screen that fails to render, so the app never goes blank: a plain screen says
 * the data is safe and offers a reload, and the tab bar outside it keeps working. App keys it
 * by path, so moving to another screen starts fresh. The log carries the error's kind only
 * (a message could hold a med name).
 */
export class ScreenErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown, _info: ErrorInfo): void {
    console.error('[app] screen failed:', errorKind(error))
  }

  render(): ReactNode {
    return this.state.failed ? <ScreenError /> : this.props.children
  }
}

function ScreenError(): JSX.Element {
  return (
    <Page title={copy.common.screenErrorTitle}>
      <p>{copy.common.screenErrorBody}</p>
      <Button variant="primary" size="large" onPress={() => window.location.reload()}>
        {copy.common.screenErrorReload}
      </Button>
    </Page>
  )
}
