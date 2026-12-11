import { afterEach, describe, expect, it } from 'vitest'
import { applyTheme } from './theme'

describe('applyTheme', () => {
  const root = document.documentElement

  afterEach(() => {
    root.removeAttribute('data-theme')
  })

  it('sets data-theme="dark" on <html> for Dark', () => {
    applyTheme('dark')

    expect(root).toHaveAttribute('data-theme', 'dark')
  })

  it('sets data-theme="light" for Light, whatever was there before', () => {
    applyTheme('dark')

    applyTheme('light')

    expect(root).toHaveAttribute('data-theme', 'light')
  })

  it('removes data-theme for System, so the page follows the phone (prefers-color-scheme)', () => {
    applyTheme('dark')

    applyTheme('system')

    expect(root).not.toHaveAttribute('data-theme')
  })
})
