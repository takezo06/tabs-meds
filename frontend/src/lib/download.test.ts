import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { download } from './download'

const clicked: { download: string; href: string; inDocument: boolean; hidden: boolean }[] = []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  clicked.length = 0
  URL.createObjectURL = vi.fn(() => 'blob:file')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ download: this.download, href: this.href, inDocument: document.body.contains(this), hidden: this.hidden === true })
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('download', () => {
  it('clicks a hidden link to the blob with the file name, then removes the link', () => {
    const blob = new Blob(['{}'], { type: 'application/json' })
    download(blob, 'backup.json')
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob)
    expect(clicked).toEqual([{ download: 'backup.json', href: 'blob:file', inDocument: true, hidden: true }])
    expect(document.querySelector('a')).toBeNull()
  })

  it('lets the blob go only after 40 s, as WebKit and an installed app may read it late', () => {
    download(new Blob(['x']), 'a.csv')
    vi.advanceTimersByTime(39_999)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file')
  })

  it('still removes the link and lets the blob go when the click throws', () => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => download(new Blob(['x']), 'a.csv')).toThrow('blocked')
    expect(document.querySelector('a')).toBeNull()
    vi.advanceTimersByTime(40_000)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file')
  })
})
