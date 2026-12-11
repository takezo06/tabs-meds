import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copy } from './copy'
import { ScreenErrorBoundary } from './ScreenErrorBoundary'

function Broken(): never {
  throw new TypeError("Cannot read properties of null (reading 'shape') for Metformin")
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ScreenErrorBoundary', () => {
  it('shows its child while it renders', () => {
    render(
      <ScreenErrorBoundary>
        <p>Fine</p>
      </ScreenErrorBoundary>,
    )
    expect(screen.getByText('Fine')).toBeInTheDocument()
  })

  it('a screen that throws shows a plain screen with its heading and Reload, and logs only the kind', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload })

    render(
      <ScreenErrorBoundary>
        <Broken />
      </ScreenErrorBoundary>,
    )

    expect(screen.getByRole('heading', { level: 1, name: copy.common.screenErrorTitle })).toBeInTheDocument()
    expect(screen.getByText(copy.common.screenErrorBody)).toBeInTheDocument()
    expect(logged).toHaveBeenCalledWith('[app] screen failed:', 'TypeError')
    // Our own log never carries the message (React's own report of the error is separate).
    const ours = logged.mock.calls.filter((call) => call[0] === '[app] screen failed:')
    expect(JSON.stringify(ours)).not.toContain('Metformin')

    fireEvent.click(screen.getByRole('button', { name: copy.common.screenErrorReload }))
    expect(reload).toHaveBeenCalledOnce()
  })
})
