/**
 * Where a sheet open or still leaving will give focus back: its latest opener. Null once no
 * sheet is open or leaving. As a sheet falls focus is on nothing (body), so an overlay opened
 * then (the command menu) would give focus back to nothing; it asks here instead.
 */
let opener: HTMLElement | null = null

export const sheetFocusReturn = {
  get: (): HTMLElement | null => opener,
  set: (element: HTMLElement | null): void => {
    opener = element
  },
  /** Forgets `element`, if it is still the one kept (a newer sheet's opener stays). */
  clear: (element: HTMLElement | null): void => {
    if (opener === element) opener = null
  },
}
