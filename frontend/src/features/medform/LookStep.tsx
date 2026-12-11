import type { JSX } from 'react'
import { copy } from '../../copy'
import { lookLabel } from '../../domain/format'
import { COLORS, SHAPES, type Med, type MedColor, type Shape } from '../../domain/types'
import { ChoiceGroup } from '../../ui/ChoiceGroup'
import { MedIcon } from '../../ui/MedIcon'
import { DEFAULT_COLOR, DEFAULT_SHAPE, lookOf, type MedDraft } from './draft'
import './medform.css'

/**
 * Step 3, "How does it look?": the shape and the color, each a grid of pictures with
 * their names, over a preview of the med as it will show in lists, named in words
 * ("Yellow oval tablet"). Both are optional: picking one fills the other with the first
 * of its list, which the preview shows at once; Skip saves with no look.
 */
export function LookStep({
  draft,
  onChange,
  errorMessage,
  noLook = copy.meds.noLook,
}: {
  draft: MedDraft
  onChange: (change: Partial<MedDraft>) => void
  /** A look the app doesn't know (bad stored data), shown next to the shapes. */
  errorMessage?: string
  /** The preview's line before a shape or color is picked. The edit page has no Skip. */
  noLook?: string
}): JSX.Element {
  // The preview draws only a look the app knows.
  const look = known(lookOf(draft))
  const label = lookLabel(look, draft.unit)
  return (
    <div className="medform-fields">
      <div className="medform-preview">
        {/* The picture carries the words for screen readers; the line under it is for the eye. */}
        <MedIcon look={look} label={label} size={64} />
        <p className="medform-preview-text" aria-hidden={label !== null}>
          {label ?? noLook}
        </p>
      </div>
      <ChoiceGroup<Shape>
        label={copy.meds.shape}
        layout="grid"
        value={draft.shape}
        onChange={(shape) => onChange({ shape })}
        errorMessage={errorMessage}
        options={SHAPES.map((shape) => ({
          value: shape,
          label: (
            <>
              <MedIcon look={{ shape, color: look?.color ?? DEFAULT_COLOR }} label={null} size={40} />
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
        options={COLORS.map((color) => ({
          value: color,
          label: (
            <>
              <MedIcon look={{ shape: look?.shape ?? DEFAULT_SHAPE, color }} label={null} size={40} />
              {copy.format.colors[color]}
            </>
          ),
        }))}
      />
    </div>
  )
}

/** The look when its shape and color are both ones the app knows; otherwise none. */
function known(look: Med['look']): Med['look'] {
  return look !== undefined && SHAPES.includes(look.shape) && COLORS.includes(look.color) ? look : undefined
}
