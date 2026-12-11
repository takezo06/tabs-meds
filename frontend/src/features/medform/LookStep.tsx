import type { JSX } from 'react'
import { copy } from '../../copy'
import { lookLabel } from '../../domain/format'
import { COLORS, SHAPES, type MedColor, type Shape } from '../../domain/types'
import { ChoiceGroup } from '../../ui/ChoiceGroup'
import { MedIcon } from '../../ui/MedIcon'
import type { MedDraft } from './draft'
import './medform.css'

/**
 * Step 3, "How does it look?": the shape and the color, each a grid of pictures with
 * their names, over a preview of the med as it will show in lists, named in words
 * ("Yellow oval tablet"). Both are optional together: Skip saves with no look.
 */
export function LookStep({
  draft,
  onChange,
  errors,
}: {
  draft: MedDraft
  onChange: (change: Partial<MedDraft>) => void
  errors: { shape?: string; color?: string }
}): JSX.Element {
  const look = draft.shape !== null && draft.color !== null ? { shape: draft.shape, color: draft.color } : undefined
  const label = lookLabel(look, draft.unit)
  return (
    <div className="medform-fields">
      <div className="medform-preview">
        {/* The picture carries the words for screen readers; the line under it is for the eye. */}
        <MedIcon look={look} label={label} size={64} />
        <p className="medform-preview-text" aria-hidden={label !== null}>
          {label ?? copy.meds.noLook}
        </p>
      </div>
      <ChoiceGroup<Shape>
        label={copy.meds.shape}
        layout="grid"
        value={draft.shape}
        onChange={(shape) => onChange({ shape })}
        errorMessage={errors.shape}
        options={SHAPES.map((shape) => ({
          value: shape,
          label: (
            <>
              <MedIcon look={{ shape, color: draft.color ?? 'white' }} label={null} size={40} />
              {copy.meds.shapes[shape]}
            </>
          ),
        }))}
      />
      <ChoiceGroup<MedColor>
        label={copy.meds.color}
        layout="grid"
        value={draft.color}
        onChange={(color) => onChange({ color })}
        errorMessage={errors.color}
        options={COLORS.map((color) => ({
          value: color,
          label: (
            <>
              <MedIcon look={{ shape: draft.shape ?? 'round', color }} label={null} size={40} />
              {copy.format.colors[color]}
            </>
          ),
        }))}
      />
    </div>
  )
}
