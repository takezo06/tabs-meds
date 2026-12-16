import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubMatchMedia } from '../test/matchMedia'
import { FINE_POINTER, useMediaQuery } from './useMediaQuery'

function Probe() {
  return <p>{useMediaQuery(FINE_POINTER) ? 'fine' : 'coarse'}</p>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useMediaQuery', () => {
  it('says whether the query matches, and follows it as it changes', () => {
    const setMatching = stubMatchMedia([FINE_POINTER])
    render(<Probe />)
    expect(screen.getByText('fine')).toBeInTheDocument()
    act(() => setMatching([]))
    expect(screen.getByText('coarse')).toBeInTheDocument()
  })

  it('is false where the browser has no matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined)
    render(<Probe />)
    expect(screen.getByText('coarse')).toBeInTheDocument()
  })
})
