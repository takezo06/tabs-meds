import { describe, expect, it } from 'vitest'
import { DISMISS_DISTANCE_RATIO, DISMISS_VELOCITY, shouldDismiss } from './sheetGesture'

// A sheet 600 px tall: a third of it is 200 px.
const HEIGHT = 600

describe('shouldDismiss', () => {
  it('closes past a third of the sheet, or on a quick flick down', () => {
    expect(DISMISS_DISTANCE_RATIO).toBe(1 / 3)
    expect(DISMISS_VELOCITY).toBe(500)
  })

  it('keeps a sheet that was not moved', () => {
    expect(shouldDismiss(0, 0, HEIGHT)).toBe(false)
  })

  it('keeps a sheet let go just short of a third of its height', () => {
    expect(shouldDismiss(199, 0, HEIGHT)).toBe(false)
  })

  it('closes a sheet let go just past a third of its height', () => {
    expect(shouldDismiss(201, 0, HEIGHT)).toBe(true)
  })

  it('closes a sheet flicked down, however short the drag', () => {
    expect(shouldDismiss(50, 600, HEIGHT)).toBe(true)
  })

  it('keeps a sheet flicked back up at the end of a short drag down', () => {
    expect(shouldDismiss(50, -600, HEIGHT)).toBe(false)
  })

  it('keeps a sheet dragged past a third, then flicked back up', () => {
    expect(shouldDismiss(300, -600, HEIGHT)).toBe(false)
  })

  it('keeps a sheet dragged up, however fast it moves down as it is let go', () => {
    expect(shouldDismiss(-20, 900, HEIGHT)).toBe(false)
  })
})
