import { describe, expect, it } from 'vitest'
import { ariaKeyshortcuts, formatShortcut, isMacLike, isTypingTarget, SHORTCUTS } from './keys'

describe('isMacLike', () => {
  it('is true on a Mac, an iPhone and an iPad', () => {
    expect(isMacLike({ platform: 'MacIntel' })).toBe(true)
    expect(isMacLike({ platform: 'iPhone' })).toBe(true)
    expect(isMacLike({ platform: 'iPad' })).toBe(true)
    expect(isMacLike({ platform: '', userAgentData: { platform: 'macOS' } })).toBe(true)
  })

  it('is false on Windows and Linux', () => {
    expect(isMacLike({ platform: 'Win32' })).toBe(false)
    expect(isMacLike({ platform: 'Linux x86_64' })).toBe(false)
    expect(isMacLike({ platform: 'MacIntel', userAgentData: { platform: 'Windows' } })).toBe(false)
  })
})

describe('formatShortcut', () => {
  it('writes the menu shortcut as ⌘K on a Mac and Ctrl+K elsewhere', () => {
    expect(formatShortcut({ mod: true, keys: ['K'] }, true)).toBe('⌘K')
    expect(formatShortcut({ mod: true, keys: ['K'] }, false)).toBe('Ctrl+K')
  })

  it('writes a sequence with "then", and a single key as itself', () => {
    expect(formatShortcut({ keys: ['G', 'T'] }, false)).toBe('G then T')
    expect(formatShortcut({ keys: ['G', 'T'] }, true)).toBe('G then T')
    expect(formatShortcut({ keys: ['N'] }, false)).toBe('N')
  })
})

describe('ariaKeyshortcuts', () => {
  it('names the keys as ARIA does, and leaves out sequences, which it cannot express', () => {
    expect(ariaKeyshortcuts({ mod: true, keys: ['K'] }, true)).toBe('Meta+K')
    expect(ariaKeyshortcuts({ mod: true, keys: ['K'] }, false)).toBe('Control+K')
    expect(ariaKeyshortcuts({ keys: ['N'] }, false)).toBe('N')
    expect(ariaKeyshortcuts({ keys: ['G', 'T'] }, false)).toBeUndefined()
  })
})

describe('SHORTCUTS', () => {
  it('has no shortcut for Take or Snooze (medication safety)', () => {
    expect(Object.keys(SHORTCUTS).sort()).toEqual(['history', 'medNew', 'meds', 'menu', 'people', 'settings', 'today'])
  })
})

describe('isTypingTarget', () => {
  const make = (html: string): Element => {
    const box = document.createElement('div')
    box.innerHTML = html
    document.body.append(box)
    return box.firstElementChild as Element
  }

  it('is true where keys type: text inputs, a textarea, a select, contenteditable and text-like roles', () => {
    expect(isTypingTarget(make('<input type="text">'))).toBe(true)
    expect(isTypingTarget(make('<input>'))).toBe(true)
    expect(isTypingTarget(make('<input type="search">'))).toBe(true)
    expect(isTypingTarget(make('<textarea></textarea>'))).toBe(true)
    expect(isTypingTarget(make('<select><option>a</option></select>'))).toBe(true)
    expect(isTypingTarget(make('<div contenteditable="true"></div>'))).toBe(true)
    expect(isTypingTarget(make('<p contenteditable><span id="inner">x</span></p>').querySelector('#inner'))).toBe(true)
    expect(isTypingTarget(make('<div role="spinbutton" tabindex="0"></div>'))).toBe(true)
    expect(isTypingTarget(make('<div role="textbox"></div>'))).toBe(true)
    expect(isTypingTarget(make('<div role="searchbox"></div>'))).toBe(true)
    expect(isTypingTarget(make('<div role="combobox"></div>'))).toBe(true)
  })

  it('is false on buttons, checkboxes, radios, plain elements and no target', () => {
    expect(isTypingTarget(make('<button>Take</button>'))).toBe(false)
    expect(isTypingTarget(make('<input type="checkbox">'))).toBe(false)
    expect(isTypingTarget(make('<input type="radio">'))).toBe(false)
    expect(isTypingTarget(make('<div contenteditable="false"></div>'))).toBe(false)
    expect(isTypingTarget(make('<a href="/meds">Meds</a>'))).toBe(false)
    expect(isTypingTarget(document.body)).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
    expect(isTypingTarget(window)).toBe(false)
  })
})
