import { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import {
  Autocomplete,
  Header,
  Input,
  Keyboard,
  Menu,
  MenuItem,
  MenuSection,
  SearchField,
  Text,
  useFilter,
} from 'react-aria-components'
import { copy } from '../../copy'
import { FINE_POINTER, useMediaQuery } from '../../ui/useMediaQuery'
import { useCommands, type Command } from './commands'
import { formatShortcut, isMacLike } from './keys'

const c = copy.commands

/** The search and the list, mounted only while the menu is open (so its data hooks run only then). */
export function CommandSearch({
  onChoose,
  initialQuery = '',
}: {
  onChoose: (command: Command) => void
  /** What was typed while this search loaded (CommandMenu): it starts from that. */
  initialQuery?: string
}): JSX.Element {
  const commands = useCommands()
  const { contains } = useFilter({ sensitivity: 'base' })
  const hints = useMediaQuery(FINE_POINTER)
  const mac = isMacLike()
  const [query, setQuery] = useState(initialQuery)
  const input = useRef<HTMLInputElement>(null)
  // Focus in the field as it mounts, the caret after any text typed while it loaded (so the next
  // key adds to it). The field that stood in for it had focus and is gone: React Aria's autoFocus
  // alone does not always bring it back. Before paint, so a key typed in the frame the search
  // comes in can't land on the page.
  useLayoutEffect(() => {
    const field = input.current
    if (field === null) return
    if (document.activeElement !== field) field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
  }, [])
  const picked = useRef(false) // one choice per open: once something is chosen, nothing else is
  const topMatchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => clearTimeout(topMatchTimer.current ?? undefined), [])
  // True once this Enter has met a Take or Snooze not yet settled: that key press then runs nothing,
  // the top match neither. Every Enter starts afresh (in the capture phase, before anything chooses).
  const ignoredThisPress = useRef(false)
  useEffect(() => {
    const start = (event: KeyboardEvent) => {
      if (event.key === 'Enter') ignoredThisPress.current = false
    }
    document.addEventListener('keydown', start, true)
    return () => document.removeEventListener('keydown', start, true)
  }, [])
  const sections = [
    { id: 'go', heading: c.goHeading, items: commands.filter((command) => command.section === 'go') },
    { id: 'do', heading: c.doHeading, items: commands.filter((command) => command.section === 'do') },
  ].filter((section) => section.items.length > 0)

  // The item pressed, or under the arrows on Enter. A Take or Snooze that has only just appeared
  // (R120, commands.ts isReady) does nothing, and the menu stays open: the person sees what is there.
  const pick = (command: Command) => {
    if (picked.current) return
    if (command.isReady?.() === false) {
      ignoredThisPress.current = true
      return
    }
    picked.current = true
    onChoose(command)
  }
  // Enter in the search with no item under the arrows (typed faster than the list moved its
  // highlight): the first Go item that matches. Never with nothing typed: an empty search matches
  // every item, and Enter there would go somewhere the person never asked for. Never a Take or Snooze, which runs only when the
  // person has it highlighted or presses it (medication safety). It waits for the end of the key
  // press: an item under the arrows is chosen during it, and then wins, even when that item is a
  // Take or Snooze that ignores the choice (the person meant it, not the top match).
  const pickTopMatch = () => {
    const typed = query
    clearTimeout(topMatchTimer.current ?? undefined)
    if (typed.trim() === '') return
    topMatchTimer.current = setTimeout(() => {
      if (picked.current || ignoredThisPress.current) return
      const top = commands.find((command) => command.section === 'go' && !command.isDisabled && contains(command.label, typed))
      if (top !== undefined) pick(top)
    }, 0)
  }

  return (
    <Autocomplete filter={contains} inputValue={query} onInputChange={setQuery}>
      <SearchField className="command-search" aria-label={c.search} autoFocus onSubmit={pickTopMatch}>
        <Input ref={input} className="command-input" placeholder={c.placeholder} />
      </SearchField>
      <Menu
        className="command-list"
        aria-label={c.title}
        onAction={(key) => {
          const command = commands.find((each) => each.id === key)
          if (command !== undefined) pick(command)
        }}
        renderEmptyState={() => <p className="command-empty">{c.noMatch}</p>}
      >
        {sections.map((section) => (
          <MenuSection key={section.id} id={section.id} className="command-section">
            <Header className="command-heading">{section.heading}</Header>
            {section.items.map((command) => (
              <MenuItem
                key={command.id}
                id={command.id}
                textValue={command.label}
                isDisabled={command.isDisabled}
                className="command-item"
              >
                <Text slot="label" className="command-label">
                  {command.label}
                </Text>
                {hints && command.shortcut !== undefined ? (
                  <Keyboard className="command-keys">{formatShortcut(command.shortcut, mac)}</Keyboard>
                ) : null}
              </MenuItem>
            ))}
          </MenuSection>
        ))}
      </Menu>
    </Autocomplete>
  )
}
