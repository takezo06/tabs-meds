import { useRef, useState, type JSX } from 'react'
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
export function CommandSearch({ onChoose }: { onChoose: (command: Command) => void }): JSX.Element {
  const commands = useCommands()
  const { contains } = useFilter({ sensitivity: 'base' })
  const hints = useMediaQuery(FINE_POINTER)
  const mac = isMacLike()
  const [query, setQuery] = useState('')
  const picked = useRef(false) // an item was chosen (by press, or Enter with the arrows on it)
  const sections = [
    { id: 'go', heading: c.goHeading, items: commands.filter((command) => command.section === 'go') },
    { id: 'do', heading: c.doHeading, items: commands.filter((command) => command.section === 'do') },
  ].filter((section) => section.items.length > 0)

  const pick = (command: Command) => {
    picked.current = true
    onChoose(command)
  }
  // Enter in the search with no item under the arrows (the person typed faster than the list
  // filled in, e.g. "take" before today's doses had loaded): the first match that is on, as
  // listed. An item that has the arrows wins: chosen just before or just after this, it is the
  // one that runs (CommandMenu keeps the last choice).
  const pickTopMatch = () => {
    if (picked.current) return
    const top = sections
      .flatMap((section) => section.items)
      .find((command) => !command.isDisabled && contains(command.label, query))
    if (top !== undefined) onChoose(top)
  }

  return (
    <Autocomplete filter={contains} inputValue={query} onInputChange={setQuery}>
      <SearchField className="command-search" aria-label={c.search} autoFocus onSubmit={pickTopMatch}>
        <Input className="command-input" placeholder={c.placeholder} />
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
