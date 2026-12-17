import { errorKind } from '@tabs-meds/shared'
import { Component, createRef, lazy, Suspense, useEffect, useRef, useState, type ComponentType, type JSX, type ReactNode } from 'react'
import { Dialog, Input, Modal, ModalOverlay, SearchField } from 'react-aria-components'
import { copy } from '../../copy'
import { Button } from '../../ui/Button'
import { sheetFocusReturn } from '../../ui/sheetFocus'
import type { Command } from './commands'
import './commands.css'

type SearchProps = { onChoose: (command: Command) => void; initialQuery?: string }

// The search and its list are a chunk of their own (some 20 kB), kept out of what the app needs
// to start: most people, on a phone, never open the menu. It loads once the app is idle, from
// the offline cache, so the menu usually opens with its search ready. Opened sooner than that,
// the menu shows a search field of its own until it comes (Suspense), and what is typed there
// carries over: no key typed into the menu is lost.
let searchModule: typeof import('./CommandSearch') | null = null
const loadSearch = () =>
  import('./CommandSearch').then((module) => {
    searchModule = module
    return module
  })
const makeLazySearch = () => lazy(() => loadSearch().then((module) => ({ default: module.CommandSearch })))
// A lazy component keeps its first failure for good: after one (offline before the app had
// saved the chunk, or a chunk of an older version), the next open tries again with a new one.
let LazySearch = makeLazySearch()

/** The search to show in a menu opening now: the loaded one at once, or the lazy one. */
const searchForThisOpen = (): ComponentType<SearchProps> => searchModule?.CommandSearch ?? LazySearch

/** Runs `load` once the browser is idle (or soon, where it can't say). */
function whenIdle(load: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(load, { timeout: 2000 })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(load, 200)
  return () => clearTimeout(id)
}

/**
 * The command menu (Ctrl+K, ⌘K on a Mac): a dialog near the top of the screen with a search
 * field over two sections, Go to (the screens) and Next dose (the Next card's own actions,
 * when it shows any). Typing filters the items; arrows move through them; Enter or a press
 * chooses one. Choosing closes the menu, then runs the command; Esc or a press outside closes
 * it. Focus then goes back where it was, except after a Go command: it rests on the page's
 * heading until the new screen focuses its own (App), so a second Enter can't press the
 * button the menu was opened from (the Next card's Take). On a computer with a mouse or
 * trackpad each item shows its shortcut. The menu reads today's doses only while open.
 */
export function CommandMenu({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }): JSX.Element {
  const chosen = useRef<Command | null>(null)
  // Whether the last choice was a Go command; kept until the menu opens again, as React Aria
  // asks where focus goes a frame after the menu has closed.
  const wentElsewhere = useRef(false)
  // A sheet's opener, when the menu opens while a sheet still falls: focus is on nothing then
  // (body), so that is what React Aria would give back. Read as the menu opens.
  const sheetOpener = useRef<HTMLElement | null>(null)

  useEffect(() => whenIdle(() => void loadSearch().catch(() => {})), [])

  // The chosen command runs two frames after the menu has closed: after React Aria has put focus
  // back (a frame after the menu leaves the page, which may itself be a render after isOpen goes
  // false). Run any sooner, a command that changes screens would have its new heading's focus
  // taken back by that restore.
  useEffect(() => {
    if (isOpen) {
      wentElsewhere.current = false
      sheetOpener.current = sheetFocusReturn.get()
    }
    if (isOpen || chosen.current === null) return
    const { run } = chosen.current
    chosen.current = null
    requestAnimationFrame(() => requestAnimationFrame(run))
  }, [isOpen])

  // CommandSearch makes one choice per open.
  const choose = (command: Command) => {
    chosen.current = command
    wentElsewhere.current = command.section === 'go'
    onClose()
  }

  // Where focus goes as the menu closes: where it was, but for a Go command the page's heading
  // (or nowhere, if it has none that takes focus), never the button that was focused before.
  // Where it was is nothing (body) when the menu opened as a sheet fell: then the sheet's opener,
  // where the sheet would have given it, or the page's heading if that opener has gone. With no
  // sheet about, nothing stays nothing (focusing the heading would scroll the page to the top).
  const heading = () => document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('main')
  const restoreTarget = (defaultTarget: HTMLElement | null): HTMLElement | null => {
    if (wentElsewhere.current) return heading() ?? defaultTarget
    const lost = defaultTarget === null || defaultTarget === document.body || !defaultTarget.isConnected
    if (!lost || sheetOpener.current === null) return defaultTarget
    return sheetOpener.current.isConnected ? sheetOpener.current : (heading() ?? defaultTarget)
  }

  return (
    <ModalOverlay
      className="command-overlay"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      isDismissable
      restoreFocus={({ defaultTarget }) => restoreTarget(defaultTarget as HTMLElement | null)}
    >
      <Modal className="command-modal">
        <Dialog className="command-dialog" aria-label={copy.commands.title}>
          <MenuBody onChoose={choose} onClose={onClose} />
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}

/**
 * The menu's content for one open. Which search it shows is fixed for the open (state), so the
 * chunk arriving while the menu is open never swaps the search for another mid-use. Until the
 * search has loaded, a field just like its own takes what is typed, and the search starts from
 * that. A chunk that fails to load shows a line and a Close, inside the menu; the app around it stays.
 */
function MenuBody({ onChoose, onClose }: Omit<SearchProps, 'initialQuery'> & { onClose: () => void }): JSX.Element {
  const [Search] = useState(searchForThisOpen)
  const [typed, setTyped] = useState('')
  return (
    <LoadFailed onClose={onClose}>
      <Suspense fallback={<WaitingSearch value={typed} onChange={setTyped} />}>
        <Search onChoose={onChoose} initialQuery={typed} />
      </Suspense>
    </LoadFailed>
  )
}

/**
 * The search field while the search loads: the same field, label and place as the real one,
 * focused, keeping what is typed. It has nothing to choose yet, so Enter does nothing.
 */
function WaitingSearch({ value, onChange }: { value: string; onChange: (value: string) => void }): JSX.Element {
  return (
    <SearchField className="command-search" aria-label={copy.commands.search} autoFocus value={value} onChange={onChange}>
      <Input className="command-input" placeholder={copy.commands.placeholder} />
    </SearchField>
  )
}

/** Catches the search failing to load (or to show): says so, and lets the next open try again. */
class LoadFailed extends Component<{ onClose: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  private failedLine = createRef<HTMLDivElement>()

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    // Its kind only (ChunkLoadError, TypeError): never a message, which could hold anything.
    console.error('The command menu failed to load:', errorKind(error))
    LazySearch = makeLazySearch()
  }

  // The field that had focus went with the search: focus Close, so it stays in the menu (Esc
  // still closes it, and no letter shortcut acts on the page behind). Before paint, as a layout effect would.
  componentDidMount(): void {
    this.focusClose()
  }

  componentDidUpdate(_props: unknown, previous: { failed: boolean }): void {
    if (!previous.failed) this.focusClose()
  }

  private focusClose(): void {
    if (this.state.failed) this.failedLine.current?.querySelector<HTMLElement>('button')?.focus()
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <div className="command-failed" ref={this.failedLine}>
        <p role="alert" className="command-failed-text">
          {copy.commands.loadFailed}
        </p>
        <Button variant="quiet" onPress={this.props.onClose}>
          {copy.common.close}
        </Button>
      </div>
    )
  }
}
