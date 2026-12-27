# Brand kit: Tabs Meds, a medication reminder PWA (working draft)

Status: core brand direction decided (see "Decisions log"). Exact final colors and final copy are still open. Anything marked "candidate" or "open" is a direction to explore, not a decision.

## Notes for the AI agent reading this

- Use this file to understand what the app should feel like and who it serves.
- Treat everything in "Decisions log" as settled. Do not change those on your own.
- For anything still open (final hex values, final copy), use a neutral placeholder (for example `--color-primary`) or present two or three options and ask.
- When something here conflicts with accessibility, accessibility wins.
- If a request seems to go against the vision below, point it out before building it.

## Decisions log

| Topic | Decision |
|---|---|
| Name | **Tabs** inside the app and in conversation. **Tabs Meds** in every public place (domain, store, socials, site title), so it never reads alone as drug slang. |
| Store listing | "Tabs Meds: Pill Reminder" |
| Domain | `tabsmeds.app` (looked unregistered as of 2026-12-05; register soon) |
| Tagline | "Took it? Tabs knows." |
| Core promise | Certainty, not reminders. Every screen answers "did I take it?" in under a second. |
| Hero user | Busy adults who forget doses because life gets in the way |
| Accessibility | Non-negotiable defaults for everyone: large text, AA contrast, 48px targets, labeled icons |
| Market | Philippines first |
| Language | English at launch. Light Taglish only in friendly, non-critical moments. Filipino in phase 2. |
| Business model | Free forever, open source, supported by donations. No ads. |
| Donations | Only in Settings, the About Us page and the website. Never in the daily flow. |
| Account | Optional. Offered once, after the first med is added, to back up, sync across devices and let someone you trust check on your meds. Username and password, no email. |
| Privacy | End-to-end encrypted. Only the user's devices, and the caretakers they approve, can read their data. |
| Caretakers | One way, and the person being cared for always approves. They look only. Screen words: "Your caretakers" and "People you care for". |
| Mascot | None. Personality comes from voice and the logo mark. |
| Primary color | Blue-teal `#0E6E8C` (light), about `#5BB8D4` (dark). Still to be checked against the status colors. |
| Typeface | Atkinson Hyperlegible Next, one family for everything |
| Status words | Taken, Due now, Later, Missed, Skipped |
| Build decisions | See `DESIGN.md` (stack, milestones, offline and reminders, screens) |

## The vision in a few lines

A medication reminder for busy people who have a lot going on, built so that anyone, from a teen on antibiotics to a grandparent on five daily meds, can use it comfortably. It should feel calm and dependable, like a reliable friend who quietly reminds you, never a hospital system and never a nagging game.

The app does one thing well: it helps people take the right medicine at the right time and **know for sure that they did**.

## Who it's for

**Hero (who the brand, marketing and tone speak to):** busy adults in the Philippines who forget doses because life gets in the way. They are modern and in a hurry. They are often tired, unwell or using one hand.

**Also supported (the design must work for them too):**

- Older adults with weaker eyesight, less confident with phones, often on several meds.
- Teens and young adults on short-term or ongoing meds.
- People with low tech literacy or who use the phone in a second language.
- Caretakers (adult children, parents, nurses), who can check on someone's meds with that person's approval.

The hero sets the tone. It does not lower the accessibility bar. Accessible by default, for everyone.

## What it should help with

- Remembering to take a dose on time.
- Knowing whether a dose was already taken (the "did I take it?" worry). This is the core promise.
- Telling meds apart without reading long drug names.
- Keeping going when there's no signal.
- Not losing your meds and history when you change or lose your phone (optional account).
- Letting someone else help without taking over.

## Brand personality

The app is calm, warm, reliable, clear and respectful.

It is never clinical or cold, never childish, never preachy, never guilt-tripping, and never loud.

A good mental picture: a kind pharmacist who knows you by name.

## Voice and tone

Write in plain words with short sentences. Say what to do, not how the user feels.

- Name the med and the amount: "Time for Metformin, 1 tablet."
- Tie doses to everyday moments when helpful: "after breakfast," "before bed."
- After a missed dose, be neutral and helpful, with no shame: "You missed your 8 AM dose. Take it now or skip it?"
- Celebrate briefly: a check that draws itself and a soft ripple when a dose is taken, a calm "All done for today." when the day is done. Never confetti, streaks or guilt.
- Avoid medical jargon, exclamation marks everywhere, and emoji-heavy copy.
- Never give medical advice. For anything about dosing changes, point to a doctor or pharmacist.

### Language

- English at launch.
- Light Taglish is allowed only in friendly, non-critical moments, for example "All done for today. Ingat!"
- Never use Taglish, idioms or puns in dose instructions, reminders or missed-dose messages.
- Write all copy so it is easy to translate. Filipino comes in phase 2, translated by the community.

### Words to avoid

- "Watcher," "follower," "friend" or "patient" for either side of a caretaker link. Use "caretaker" and "people you care for." ("Keeping tabs on" someone is fine, decided 2026-12-26.)
- "Missed" in anything a caretaker is told. The phone may only be offline, so say "hasn't logged."
- "Tabs" alone in public-facing or marketing contexts (it is drug slang for LSD or ecstasy). Use "Tabs Meds."

### Sample lines (tone reference, not final copy)

- Reminder: "Time for Amlodipine, 1 tablet."
- Notification actions: "Taken" and "Snooze 10 min"
- Empty state: "No meds yet. Add your first one, it takes a minute."
- Confirmation: "Got it. Logged at 8:02 AM." with an Undo button
- Account offer (after first med): "Back up your meds so you don't lose them."
- Trust line: "Only you can read your meds. Not even us."
- Caretaker alert: "Lola hasn't logged the 8:00 AM dose yet."

## Name

**Decided: Tabs / Tabs Meds.** Tabs means tablets, and it also means keeping track.

Rules:

- **"Tabs"**: inside the app, in UI copy, and in the tagline.
- **"Tabs Meds"**: domain, store listing, social handles, website title, press.

Name check findings (2026-12-05):

- No direct conflict among medication apps. The closest is "Tablets App: Pill Reminder" on iOS.
- `tabs.app`, `usetabs.app` and `gettabs.app` are taken. `tabsmeds.app` appeared unregistered.
- "Tabs" is crowded in search by tabs.com, a US finance company.
- "Tabby" is a large buy-now-pay-later brand in the UAE and Saudi Arabia. Avoid it as a public name.
- "Tabs" is established drug slang, which is why the "Tabs Meds" rule exists.
- **To do before launch:** a trademark search with IPOPHL (the Philippine trademark office) for "TABS" in classes 5, 9, 10 and 44.

## Visual direction

### Principles

- Calm before cute. The look should lower stress, not add stimulation.
- High contrast and large type by default, not as a hidden setting.
- Color never carries meaning alone. Every status also has an icon and a word.
- Lots of white space, few elements per screen.
- Works equally well in light and dark mode.
- Modern and quick for the busy-adult hero, but never small grey text or thin icons.

### Color

**Decided direction: blue-teal.** It feels like "meds" and stays clearly apart from the status greens and reds.

- Primary, light mode: `#0E6E8C` (about 5.2:1 on the background, so white text on it passes AA)
- Primary, dark mode: about `#5BB8D4`
- Background off-white: `#F3F3EF`
- Text dark slate: `#1F2937`
- The PWA theme color and splash screen use the primary color.

Why not the original teal `#0F766E`: it sat too close to "Taken" green, especially for colorblind users and older eyes.

Status colors (fixed, consistent everywhere):

- Taken: green (for example `#15993F`) with a check icon
- Later: amber (for example `#C96D04`) with a clock icon
- Due now: amber with a clock icon, for up to 60 minutes after the scheduled time, then Missed
- Missed: red (for example `#DC2626`) with an alert icon
- Skipped: grey with a skip icon

Open: final shades for the primary color and all four status colors, checked together in light and dark mode.

All text and essential icons must meet WCAG AA contrast (4.5:1 for body text, 3:1 for large text and icons).

### Typography

**Decided: Atkinson Hyperlegible Next**, one family for everything. Headings are set apart by weight and size only.

- It was designed for low-vision readers, and its open license suits an open-source project.
- Base text size around 17 to 18px. The layout must respect the phone's system font size. Never lock the text size.

### Mascot

**Decided: no mascot.** Personality comes from the voice and the logo mark. (A cat character is parked with Tabby; see "Parked ideas".)

### Logo and icon

**Decided:** the app icon is the main logo: the white and light blue capsule on the teal tile, its halves split by a check-shaped seam. It is used for the app, the browser tab and the README. Files: `frontend/public/icon.svg`, `icon-maskable.svg` (Android) and `apple-touch-icon.png` (iPhone). Artwork rules: [design/GUIDELINES.md](./design/GUIDELINES.md) "Logo".

Icon requirements:

- One bold, simple shape that still reads at 48px.
- A maskable version for Android (safe zone inside the center 80%).
- Works on light and dark home screens.
- No thin lines or small text inside the icon.

## UI and UX principles

### Readability
- Large text, high contrast, plain labels.
- Icons always come with a text label.

### Interaction
- Tap targets at least 48 by 48px, with space between them.
- One main action per screen, usually a big "Take" button.
- No gesture-only actions (swipe, long-press). There is always a visible button too.
- Prefer Undo after an action over "Are you sure?" pop-ups.
- Forgiving: easy to fix a wrong log.

### Onboarding
- First med added in three steps or fewer: name, time, done. No account needed.
- After the first med is added, offer the optional account: "Back up your meds so you don't lose them."
- The account setup shows a recovery code with friendly guidance: "Save this somewhere safe, like a photo or on paper." Without it, encrypted data can't be recovered.
- Everything else (photos, caregivers, refills) can come later.
- On iPhone, guide users to "Add to Home Screen", because PWA push notifications on iOS only work after install (iOS 16.4 and later).

### PWA behavior
- Works offline. Logging, Today and History never depend on signal or on having an account.
- Reminders: web push needs a brief connection when the reminder arrives. The Android app (Capacitor) gives fully offline alarms. See `DESIGN.md`.
- Splash screen and theme color match the primary brand color.
- Feels like a native app once installed.

## Trust and safety

- The app is a reminder tool, not a medical advisor. It never suggests changing a dose.
- **Trust line:** "Only you can read your meds. Not even us." Next to anything about caretakers, say that the people you approve can read them too.
- **Second line:** "Open source. Free forever. Supported by donations."
- Health data is end-to-end encrypted. Anything that ever sends data off the device must be opt-in and named clearly.
- No ads, no dark patterns, no guilt-based nudges.
- Donations appear only in Settings, the About Us page and the website. At most, one gentle, dismissible note a year, never right after a dose action or a missed-dose screen. Example: "Tabs is free and has no ads. If it helps you, you can support it here."
- Missed doses are reported calmly and honestly.

## Roadmap

### Phase 1: launch
- Reminders with Taken and Snooze inside the notification
- Today view that answers "did I take it?" at a glance
- Logging with Undo, and easy fixes for a wrong log
- Telling meds apart by shape and color
- Calm missed-dose handling
- Optional end-to-end encrypted account for backup and multi-device use
- English
- iPhone "Add to Home Screen" guide

### Phase 2
- Caretakers (built): someone you approve can see your meds and history, and can be alerted when a dose hasn't been logged
- Photo-based med identification
- Refill reminders (for example "5 tablets left")
- Simple history the user can export to show their doctor
- Filipino language, translated by the community

## Parked ideas

### Tabby (set aside, not on the roadmap)

An in-app assistant named Tabby, possibly with a cat avatar. Parked on 2026-12-05. If it comes back, these conflicts were raised and must be resolved first:

- **Medical advice:** an "AI med chatbot" clashes with "never give medical advice." The safe scope is an app helper only (set up meds and log by chat, answer "did I take it?"), with a fixed reply for anything medical: "I can't advise on that. Ask your pharmacist or doctor."
- **Privacy:** a chatbot needs to read med data, which conflicts with end-to-end encryption. It would need to be off by default with clear opt-in, or run on the phone.
- **Cost:** AI usage costs money, which strains "free forever" on donations.
- **Mascot rules:** if it has a cat avatar, the cat appears only in the Tabby chat, has one calm look, and never reacts emotionally to missed doses.
- **Name:** "Tabby" stays in-app only because of the Tabby finance brand.

## Open questions

- Final hex values for the primary and status colors, checked together in light and dark.
- IPOPHL trademark search for "TABS."
- Register `tabsmeds.app` (and check social handles for "tabsmeds").
- Final copy for onboarding, the account offer and the recovery code screen.
