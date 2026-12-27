# Readability 1: one time on a taken dose

A taken dose showed two nearly equal times ("1 tablet · 8:00 AM" beside "Taken 8:02 AM"), which wrapped the row to three lines on a phone.

## Decisions

- A taken dose shows only when it was taken, on Today, in History and in the caretaker's view.
- It shows the scheduled time as well when the two are more than 60 minutes apart, early or late.
- It also shows both when the dose was taken on another date than its own (11:50 PM, taken 12:10 AM).
- Every other status keeps the scheduled time.
- The list's heading is "All doses": the screen is already titled Today.
- The log sheet, the printable report and the CSV file always keep both times.

## Steps

1. `showsSlotTime` in `frontend/src/domain/doses.ts`, with tests at both edges of the hour and across midnight.
2. Use it in `DoseRow` (Today, History) and `DoseLine` (caretaker's view).
3. Update `docs/DESIGN.md` and `docs/design/GUIDELINES.md`.

## Not changed

The dock keeps its words, and statuses and buttons keep theirs: icons always come with a label (`docs/BRAND.md`).
