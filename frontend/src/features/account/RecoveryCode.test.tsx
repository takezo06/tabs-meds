import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { copy } from '../../copy'
import { download } from '../../lib/download'
import { ToastProvider } from '../../ui/Toast'
import { RecoveryCode } from './RecoveryCode'

vi.mock('../../lib/download', () => ({ download: vi.fn() }))

const code = 'K7QXM-2RT9V-HN4WC-8YBDE-3PGJZ'

describe('RecoveryCode', () => {
  it('lists the groups, copies and saves', async () => {
    const writeText = vi.fn(async (_text: string) => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(
      <ToastProvider>
        <RecoveryCode code={code} username="ana.reyes" />
      </ToastProvider>,
    )
    const list = screen.getByRole('list', { name: copy.account.codeName })
    expect(list).toHaveAttribute('translate', 'no')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toContain(`${copy.account.codeGroup(5, 5)}: 3PGJZ`)

    fireEvent.click(screen.getByRole('button', { name: copy.account.copyCode }))
    expect(writeText).toHaveBeenCalledWith(code)

    fireEvent.click(screen.getByRole('button', { name: copy.account.saveFile }))
    expect(download).toHaveBeenCalledWith(expect.any(Blob), copy.account.codeFileName)
  })
})
