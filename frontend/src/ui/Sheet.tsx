import {
  AnimatePresence,
  domDrag,
  LazyMotion,
  m,
  useDragControls,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type PanInfo,
  type Transition,
} from 'motion/react'
import { useLayoutEffect, useRef, useState, type JSX, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { copy } from '../copy'
import { Button } from './Button'
import { sheetFocusReturn } from './sheetFocus'
import { shouldDismiss } from './sheetGesture'
import './ui.css'

// React Aria's modal, moved by motion: a transform that springs, and a drag.
const MotionModal = m.create(Modal)

// Springs without bounce: one would lift the sheet off the bottom of the screen. A spring
// that is interrupted (Close while the sheet rises) turns from where it is, at the speed
// it has.
const RISE: Transition = { type: 'spring', visualDuration: 0.3, bounce: 0 }
const FALL: Transition = { type: 'spring', visualDuration: 0.25, bounce: 0 }
const FADE_IN: Transition = { duration: 0.2, ease: 'easeOut' }
const FADE_OUT: Transition = { duration: 0.2, ease: 'easeIn' }
// The spring a sheet let go short of closing goes back with (from the speed it was let go at).
const SNAP_BACK = { bounceStiffness: 400, bounceDamping: 40 }

/**
 * A bottom sheet over the screen (React Aria's modal dialog), titled by `title`. It
 * closes on its Close button, on Esc, on a tap outside it and on a swipe down (its grab
 * handle or title, past a third of its height or flicked), and calls `onClose` once for
 * each; the caller then sets `isOpen` to false. While open, focus stays inside and the
 * page behind is inert; when it closes, focus goes back to whatever opened it.
 *
 * It springs up as it opens and down as it closes, over a scrim that fades; any of these
 * turns back from where it is when interrupted, and none holds up a press. As it leaves,
 * the page behind is live again at once (React Aria lifts `inert` when the sheet closes),
 * presses go through the leaving overlay to the page (ui.css), and the leaving sheet itself
 * is inert (AnimatePresence); focus goes back once it is gone. With reduced motion it
 * appears and goes at once, and a drag still follows the finger.
 */
export function Sheet({
  isOpen,
  onClose,
  title,
  children,
}: {
  isOpen: boolean
  onClose: () => void
  title: string
  children: ReactNode
}): JSX.Element {
  // Each opening gets a panel of its own: one opened while the last still leaves mounts
  // afresh beside it, and React Aria moves focus into it. React Aria then hangs the new
  // sheet's focus scope under the leaving one's, and the leaving one, as it goes, would give
  // focus back to its own opener. So every sheet gives focus back to the latest opener: what
  // had focus as the latest opening began (read during render, before focus moves in, as
  // React Aria reads it).
  const [opening, setOpening] = useState<{ count: number; isOpen: boolean; opener: Element | null }>({
    count: 0,
    isOpen,
    opener: null,
  })
  if (opening.isOpen !== isOpen) {
    setOpening(isOpen ? { count: opening.count + 1, isOpen, opener: document.activeElement } : { ...opening, isOpen })
  }
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const { opener: element } = opening
    opener.current = element instanceof HTMLElement && element !== document.body ? element : null
    if (opening.isOpen) sheetFocusReturn.set(opener.current)
  }, [opening])
  // A sheet that goes with its screen (open or leaving) gives focus back to no one: forget its opener.
  useLayoutEffect(() => () => sheetFocusReturn.clear(opener.current), [])
  // Two sheets leaving together go in one commit, and React Aria, having lost track of which
  // scope is active, gives focus back to nothing. Once they have gone (and React Aria has had
  // its frame to give focus back), focus still on nothing goes to the latest opener. The
  // opener is kept for an overlay opened during the fall (sheetFocus.ts) until then.
  const giveFocusBack = () => {
    requestAnimationFrame(() => {
      const lost = document.activeElement === null || document.activeElement === document.body
      const gone = !document.querySelector('.sheet')
      if (lost && opener.current?.isConnected && gone) opener.current.focus()
      if (gone) sheetFocusReturn.clear(opener.current)
    })
  }

  return (
    <LazyMotion features={domDrag} strict>
      {/* Keeps the sheet while it leaves, with the content it had. */}
      <AnimatePresence onExitComplete={giveFocusBack}>
        {isOpen && (
          <SheetPanel key={opening.count} onClose={onClose} title={title} restoreTo={opener}>
            {children}
          </SheetPanel>
        )}
      </AnimatePresence>
    </LazyMotion>
  )
}

function SheetPanel({
  onClose,
  title,
  restoreTo,
  children,
}: {
  onClose: () => void
  title: string
  restoreTo: RefObject<HTMLElement | null>
  children: ReactNode
}) {
  // False from the moment the sheet closes until it has left.
  const isPresent = useIsPresent()
  // Read as the sheet opens.
  const still = useReducedMotion() === true
  const dragControls = useDragControls()
  const y = useMotionValue(0)
  const sheet = useRef<HTMLDivElement>(null)

  // The page lights up again as the sheet is pulled away from it, and dims as it is let back:
  // the scrim answers the finger too, not only the release. y is px in a drag, a % on its way in or out.
  const dim = useTransform(y, (value: number | string) => {
    const height = sheet.current?.offsetHeight ?? 0
    const down = String(value).endsWith('%') ? parseFloat(String(value)) / 100 : height > 0 ? Number.parseFloat(String(value)) / height : 0
    return 1 - 0.7 * Math.min(1, Math.max(0, down))
  })

  const close = () => {
    if (isPresent) onClose()
  }

  // A drag still under way as the sheet closes (Esc, a tap outside) lets go of the sheet
  // where it is, with no spring of its own, so the fall takes over from there.
  useLayoutEffect(() => {
    if (!isPresent) dragControls.cancel()
  }, [isPresent, dragControls])

  // The grab handle and the title start a drag; Close and the content never do.
  const grab = (event: PointerEvent) => dragControls.start(event)

  // Let go: closes past a third of the sheet's height or on a flick down; otherwise the
  // sheet springs back (motion's dragSnapToOrigin, from the speed it was let go at).
  const letGo = (_event: globalThis.PointerEvent, { offset, velocity }: PanInfo) => {
    const dismiss = shouldDismiss(offset.y, velocity.y, sheet.current?.offsetHeight ?? 0)
    if (still) {
      if (dismiss) y.stop()
      else y.jump(0)
    }
    if (dismiss) close()
  }

  return (
    <ModalOverlay
      className="sheet-overlay"
      // Open while present; closing, React Aria keeps it mounted until AnimatePresence lets go.
      isOpen={isPresent}
      isExiting={!isPresent}
      onOpenChange={(open) => {
        if (!open) close()
      }}
      isDismissable
      restoreFocus={restoreTo}
    >
      <m.div className="sheet-dim" aria-hidden="true" style={{ opacity: dim }}>
        <m.div
          className="sheet-scrim"
          initial={still ? false : { opacity: 0 }}
          animate={{ opacity: 1, transition: FADE_IN }}
          exit={still ? undefined : { opacity: 0, transition: FADE_OUT }}
        />
      </m.div>
      <MotionModal
        ref={sheet}
        className="sheet"
        style={{ y }}
        initial={still ? false : { y: '100%' }}
        animate={{ y: 0, transition: RISE }}
        exit={still ? undefined : { y: '100%', transition: FALL }}
        drag="y"
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0 }}
        // With reduced motion a release starts no animation of motion's own: letGo puts the
        // sheet back, or closes it, at once.
        dragElastic={still ? 0 : { top: 0.1, bottom: 0 }}
        dragMomentum={!still}
        dragSnapToOrigin={!still}
        dragTransition={SNAP_BACK}
        onDragEnd={letGo}
      >
        <Dialog className="sheet-dialog">
          <div className="sheet-handle" aria-hidden="true" onPointerDown={grab} />
          <div className="sheet-header">
            <Heading slot="title" level={2} className="sheet-title" onPointerDown={grab}>
              {title}
            </Heading>
            <Button variant="quiet" onPress={close}>
              {copy.common.close}
            </Button>
          </div>
          {children}
        </Dialog>
      </MotionModal>
    </ModalOverlay>
  )
}
