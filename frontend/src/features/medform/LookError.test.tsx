import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { addMed } from '../../data/meds'
import type { Shape } from '../../domain/types'
import { MedFormScreen } from '../../screens/MedForm'
import { resetDb } from '../../test/db'
import { ToastProvider } from '../../ui/Toast'

// A look the app doesn't know, as a draft built from bad stored data (Task D2's edit
// page) could hold: the flow starts with one here.
vi.mock('./draft', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./draft')>()
  return {
    ...actual,
    newDraft: (now: number, tz: string) => ({ ...actual.newDraft(now, tz), shape: 'star' as Shape, color: 'white' }),
  }
})
vi.mock('../../data/meds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/meds')>()
  return { ...actual, addMed: vi.fn(actual.addMed) }
})

const t = copy.meds
const NOW = Date.parse('2026-12-11T09:20:00+08:00')

function pressKey(element: HTMLElement) {
  act(() => element.focus())
  fireEvent.keyDown(element, { key: 'Enter' })
  fireEvent.keyUp(element, { key: 'Enter' })
}

beforeEach(async () => {
  await resetDb()
  vi.mocked(addMed).mockClear()
})

describe('Add a med, with a look the app does not know', () => {
  it('shows the look error in words next to the shapes on Save, focuses them, and saves nothing', async () => {
    history.pushState(null, '', '/meds/new')
    render(
      <NowProvider value={NOW}>
        <ToastProvider>
          <main>
            <MedFormScreen />
          </main>
        </ToastProvider>
      </NowProvider>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: t.name }), { target: { value: 'Metformin' } })
    for (const title of [t.whenTitle, t.lookTitle]) {
      pressKey(screen.getByRole('button', { name: t.next }))
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title))
    }
    // The preview never draws a look it doesn't know.
    expect(screen.queryByRole('img')).toBeNull()

    pressKey(screen.getByRole('button', { name: t.save }))

    const round = screen.getByRole('radio', { name: t.shapes.round })
    await waitFor(() => expect(round).toHaveFocus())
    expect(screen.getByRole('radiogroup', { name: t.shape })).toHaveAccessibleDescription(
      expect.stringContaining(t.errors.look),
    )
    expect(addMed).not.toHaveBeenCalled()
  })
})
