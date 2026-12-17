/** A sheet let go past this share of its own height closes. */
export const DISMISS_DISTANCE_RATIO = 1 / 3

/** A sheet flicked down at least this fast (px/s) closes, however short the drag. */
export const DISMISS_VELOCITY = 500

/**
 * Whether a sheet let go after a drag closes. `offsetY` is how far it was dragged (px,
 * positive down), `velocityY` how fast it moved as it was let go (px/s, positive down).
 * It closes when dragged down past a third of its height, or flicked down; a sheet that
 * ends above where it started, or is flicked back up, stays.
 */
export function shouldDismiss(offsetY: number, velocityY: number, sheetHeight: number): boolean {
  if (offsetY <= 0 || velocityY <= -DISMISS_VELOCITY) return false
  return offsetY > sheetHeight * DISMISS_DISTANCE_RATIO || velocityY >= DISMISS_VELOCITY
}
