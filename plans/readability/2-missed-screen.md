# Readability 2: the missed-dose screen says things once

## Decisions

- Remove the "Missed" chip: the heading says "You missed your 1:00 PM dose."
- Remove "Take it now or skip it?": the two buttons say it.
- Remove the "Today" back link: "Review later" does the same. The empty screen has "Back to Today".
- Keep "Review later", the position ("1 of 3") and "Not sure what to do? Ask your pharmacist or doctor."

## Steps

1. Tests: neither the chip nor any link shows; drop the back link's own tests.
2. Remove them from `frontend/src/screens/Missed.tsx`, with the click handler the link needed, its styles and its copy.
3. Update the screen's sketch in `docs/design/GUIDELINES.md`.

Leaving by the browser's or phone's back still counts as Review later.
