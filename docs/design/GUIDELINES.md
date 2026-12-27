# Design guidelines

**Source of truth:** [`brand-kit.html`](./brand-kit.html). Open it in a browser. It is the **final design**.
This file writes down what the kit shows so it can be read without opening it. If the two disagree, the kit wins, except where accessibility says otherwise (see BRAND.md: accessibility wins).

The kit has 8 pages: Brand overview, Logo, Color, Typography, Voice and tone, and three mobile screens (Today light, Missed dose light, All done dark).

## Logo

- One capsule. **The seam between its halves is the check mark.**
- Grid: a 38 × 86 capsule on a 100 grid, tilted 30°. The seam is 7 units wide.
- Two flat colors: dark top, light bottom. No gradients, shadows or outlines.
- Lockups: primary, dark, one-color (print and stamps). "Tabs" lockup in-app only; public use says "Tabs Meds".
- App icon checked at 96, 48 and 16 px, maskable (circle crop), and on a dark home screen.
- The app icon is the main logo, the browser tab included. The kit shows the bare capsule at 16 px; the app uses the tile there too.
- **Never add:** a second check, sparkles, a face, or text inside the icon.

## Color

| Role | Light | Dark |
|---|---|---|
| Primary | `#0E6E8C`, white text on it (5.8:1) | `#5BB8D4`, **dark** text on it (8.1:1). White on it fails (2.3:1). |
| Background | `#F3F3EF` | `#0B1620` |
| Surface | `#FFFFFF` | `#16212B` |
| Text | `#1F2937` (14:1) | `#F3F4F6` |
| Secondary text | `#4B5563` (7.2:1) | `#9CA3AF` |
| Border | `#E5E7EB` | — |

**Status colors: always color + icon + word.**

| Status | Icon-only (3:1) | Text-safe, light | Dark | Chip background (light / dark) |
|---|---|---|---|---|
| Taken | `#15993F` | `#15803D` | `#4ADE80` | `#DCFCE7` / `#12301F` |
| Later / Due now | `#C96D04` | `#B45309` | `#FBBF24` | `#FEF3C7` / — |
| Missed | `#DC2626` | `#B91C1C` | `#F87171` | — / `#2A1215` |
| Skipped | `#6B7280` | `#4B5563` | `#9CA3AF` | `#F3F4F6` / — |

- The icon-only shades (about 3:1) pass for icons but **fail as text**. Status words use the text-safe row.
- Primary and the darker green have almost the same lightness. Show status in **tinted chips with icons**, never as plain colored text next to teal.
- Cells marked "—" are not in the kit. Pick them at build time and check AA.

## Typography

Atkinson Hyperlegible Next, one family. Headings differ by weight and size only.

| Style | Size / weight | Example |
|---|---|---|
| Display | 40 / 800 | All done for today. |
| Title | 28 / 700 | Time for Metformin, 1 tablet |
| Heading | 22 / 700 | After breakfast · 8:00 AM |
| Body | 18 / 400 | You missed your 8 AM dose. Take it now or skip it? |
| Label | 18 / 700 | Taken · Snooze 10 min · Undo |
| Small | 16 / 400 | Logged at 8:02 AM. |

- Chips and tabs may go down to 15px, **never below**.
- Base text 17–18px, set in `rem`. Follow the phone's font size; never lock it.
- No light weights, no small grey text. Layouts wrap when text grows to 200%.
- The font tells look-alikes apart (`Il1 O0 rn m 5S`), which matters for amounts and drug names.

## Voice

See BRAND.md "Voice and tone". The kit's samples: "Time for Amlodipine, 1 tablet.", "You missed your 8 AM dose. Take it now or skip it?", "Got it. Logged at 8:02 AM." + Undo, "All done for today. Ingat!", "No meds yet. Add your first one, it takes a minute."

## Screens

### Today (light)

```
Saturday, 5 December
Today                                 (34 / 800)
2 of 4 taken                          (progress)

┌ Next · 1:00 PM  after lunch ──────────┐
│ [icon] Amlodipine                     │
│        1 tablet                       │
│ [        Take        ] [Snooze 10 min]│
└───────────────────────────────────────┘

All doses today
[icon] Metformin   1 tablet · 8:00 AM   (✓ Taken 8:02)
[icon] Vitamin D   1 capsule · 8:00 AM  (✓ Taken 8:03)
[icon] Metformin   1 tablet · 9:00 PM   (◷ Later)

[ Today ] [ Meds ] [ History ] [ Settings ]   bottom nav, icon + word
```

- Med icons carry an `aria-label` describing the look ("White oval tablet", "Yellow soft capsule").
- Cards use a 24px radius, sheets 32px, buttons and fields 16px; chips are pills (999px). An inner corner is the outer one less the padding between them.
- Cards have no outline: they are white on a slightly gray page (`#F3F3EF`; the board's `#FAFAF7` until 2026-12-28). Rows of one kind share one card, with thin dividers.

### Missed dose (light), full screen

```
← Today
(! Missed)
You missed your 8 AM dose.            (32 / 800)
Take it now or skip it?
[icon] Metformin · 1 tablet · after breakfast
Not sure what to do? Ask your pharmacist or doctor.
[        Take it now        ]
[      Skip this dose       ]
```

### All done (dark)

```
Today · 4 of 4 taken
All done for today.
Ingat!
(all four rows, ✓ Taken with times)
toast: Got it. Logged at 9:01 PM.  [Undo]
```

## Differences between the kit and the build decisions

- The kit's color page still says **"Upcoming"**. The build uses **"Later"**, plus a **"Due now"** state (DESIGN.md).
- The kit's mockup secondary text is 15px. Body text in the build is at least 16px. Only chips and tabs go to 15px, as the typography page allows.
- The mockup tab bar matches the decision: Today · Meds · History · Settings.
