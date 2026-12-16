import { lazy, Suspense, useEffect, useRef, type JSX } from 'react'
import { Dialog, Modal, ModalOverlay } from 'react-aria-components'
import { copy } from '../../copy'
import type { Command } from './commands'
import './commands.css'

// The search and its list are a chunk of their own (some 20 kB), kept out of what the app needs
// to start: most people, on a phone, never open the menu. It loads once the app is idle, from
// the offline cache, so the menu opens with its search ready and no key typed into it is lost;
// opened sooner than that, the menu waits for it (Suspense).
let searchModule: typeof import('./CommandSearch') | null = null
const loadSearch = () =>
  import('./CommandSearch').then((module) => {
    searchModule = module
    return module
  })
const LazySearch = lazy(() => loadSearch().then((module) => ({ default: module.CommandSearch })))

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
 * it. Either way focus goes back to where it was, and a screen the command goes to then
 * focuses its heading (App). On a computer with a mouse or trackpad each item shows its
 * shortcut. The menu reads today's doses only while open.
 */
export function CommandMenu({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }): JSX.Element {
  const chosen = useRef<(() => void) | null>(null)

  useEffect(() => whenIdle(() => void loadSearch().catch(() => {})), [])

  // The chosen command runs once the menu has closed and React Aria has put focus back where it
  // was (a frame after the menu leaves the page). Run any sooner, a command that changes screens
  // would have its new heading's focus taken back by that restore.
  useEffect(() => {
    if (isOpen || chosen.current === null) return
    const run = chosen.current
    chosen.current = null
    requestAnimationFrame(() => requestAnimationFrame(run))
  }, [isOpen])

  // The last choice counts: Enter can choose twice in one press (CommandSearch's top match, then the item under the arrows).
  const choose = (command: Command) => {
    chosen.current = command.run
    onClose()
  }

  return (
    <ModalOverlay
      className="command-overlay"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      isDismissable
    >
      <Modal className="command-modal">
        <Dialog className="command-dialog" aria-label={copy.commands.title}>
          {searchModule !== null ? (
            <searchModule.CommandSearch onChoose={choose} />
          ) : (
            <Suspense fallback={null}>
              <LazySearch onChoose={choose} />
            </Suspense>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
