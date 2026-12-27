# Readability 3: Settings and the med form say things once

## Decisions

- "Your data" no longer repeats where the meds are kept. The privacy line under About is the one place for it.
  - Signed out: "Save a backup file now and then."
  - Signed in: only what Restore and Delete all data do.
- Remove the sample line under Time format ("A dose at 8 in the evening shows as...").
- Med form: remove "The last day you take it." under Last day, and "Only when you need it" under As needed.
- The Account line stays: it says why to make an account.

## Steps

1. Tests: signed out, "this phone" appears once in Settings; the radios show the stored time format.
2. Remove the lines from `frontend/src/copy.ts`, `Settings.tsx`, `settings.css` and `ScheduleStep.tsx`.
3. Remove the date field's hint, which nothing else uses.
