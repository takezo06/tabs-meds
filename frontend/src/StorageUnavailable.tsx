import type { JSX } from 'react'
import { copy } from './copy'
import { Page } from './ui/Page'

/**
 * What shows instead of the app when its database cannot open (start.tsx): storage is
 * blocked, so nothing could be saved. One plain screen, no tab bar: every other screen
 * would only fail.
 */
export function StorageUnavailable(): JSX.Element {
  return (
    <div className="app">
      <main>
        <Page title={copy.common.storageTitle}>
          <p>{copy.common.storageBody}</p>
        </Page>
      </main>
    </div>
  )
}
