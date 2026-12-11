import type { JSX, ReactNode } from 'react'
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components'
import { copy } from '../copy'
import { Button } from './Button'
import './ui.css'

/**
 * A bottom sheet over the screen (React Aria's modal dialog), titled by `title`. It
 * closes on its Close button, on Esc and on a tap outside it, and calls `onClose` for
 * each; the caller then sets `isOpen` to false. While open, focus stays inside and the
 * page behind is inert; when it closes, focus goes back to whatever opened it. It slides
 * up, except with reduced motion.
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
  return (
    <ModalOverlay
      className="sheet-overlay"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      isDismissable
    >
      <Modal className="sheet">
        <Dialog className="sheet-dialog">
          <div className="sheet-header">
            <Heading slot="title" level={2} className="sheet-title">
              {title}
            </Heading>
            <Button variant="quiet" onPress={onClose}>
              {copy.common.close}
            </Button>
          </div>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
