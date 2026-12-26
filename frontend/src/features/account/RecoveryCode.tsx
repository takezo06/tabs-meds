import type { JSX } from 'react'
import { copy } from '../../copy'
import { download } from '../../lib/download'
import { Button } from '../../ui/Button'
import { useToast } from '../../ui/Toast'
import './account.css'

const a = copy.account

/** The recovery code in its groups, selectable and never translated, with Copy and Save as a file. */
export function RecoveryCode({ code, username }: { code: string; username: string }): JSX.Element {
  const toast = useToast()
  const groups = code.split('-')

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code)
      toast({ message: a.copied })
    } catch {
      toast({ message: a.copyFailed })
    }
  }

  const save = () => {
    try {
      download(new Blob([a.codeFileText(username, code)], { type: 'text/plain' }), a.codeFileName)
      toast({ message: a.savedFile(a.codeFileName) })
    } catch {
      toast({ message: a.saveFileFailed })
    }
  }

  return (
    <div className="account-stack">
      <ol className="account-code" aria-label={a.codeName} translate="no">
        {groups.map((group, index) => (
          // The groups never move, so the position is the key.
          <li key={index}>
            <span className="visually-hidden">{a.codeGroup(index + 1, groups.length)}: </span>
            {group}
          </li>
        ))}
      </ol>
      <div className="account-pair">
        <Button variant="secondary" onPress={() => void copyCode()}>
          {a.copyCode}
        </Button>
        <Button variant="secondary" onPress={save}>
          {a.saveFile}
        </Button>
      </div>
    </div>
  )
}
