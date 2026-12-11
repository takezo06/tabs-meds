/**
 * Every word the app shows. Voice: docs/BRAND.md "Voice and tone". No em dashes.
 *
 * One section per owner. Add keys only inside your own section, at its end; read
 * any section freely. Lines that take values are functions. Copy that is still
 * open (onboarding, permission, install guide, course end) is marked // DRAFT.
 */
export const copy = {
  // owner: Track B
  common: {
    undo: 'Undo',
    close: 'Close',
    back: 'Back', // only for the UI kit page, which no screen links back to
    // A back link names the screen it goes to: a tab screen by its tab (nav), these by name.
    medNew: 'Add a med',
    medEdit: 'Edit med',
    report: 'Report',
    missed: 'Missed dose',
    reminders: 'Reminders',
    undoFailed: 'Couldn’t undo that.', // the toast, when an Undo itself fails
  },

  // owner: lead
  nav: {
    label: 'Main',
    today: 'Today',
    meds: 'Meds',
    history: 'History',
    settings: 'Settings',
  },

  // owner: lead
  status: {
    taken: 'Taken',
    due: 'Due now',
    later: 'Later',
    missed: 'Missed',
    skipped: 'Skipped',
  },

  // owner: Track A
  format: {},

  // owner: Track E
  today: {
    title: 'Today',
    progress: (taken: number, total: number) => `${taken} of ${total} taken`,
    next: (time: string) => `Next\u00a0· ${time}`, // no line starts with the dot
    take: 'Take',
    snooze: 'Snooze 10\u00a0min', // "10 min" stays on one line
    allDoses: 'All doses today',
    asNeeded: 'As needed',
    logDose: 'Log a dose',
    lastTaken: (time: string) => `Last taken ${time}`,
    allDone: 'All done for today.',
    ingat: 'Ingat!',
    lastDay: (name: string) => `Last day of ${name}.`,
    logged: (time: string) => `Got it. Logged at ${time}.`,
    timeFor: (name: string, amount: string) => `Time for ${name}, ${amount}.`,
    empty: 'No meds yet. Add your first one, it takes a minute.',
    addFirst: 'Add your first med',
  },

  // owner: Track E
  missed: {
    title: 'Missed dose', // DRAFT
    youMissed: (time: string) => `You missed your ${time} dose.`,
    question: 'Take it now or skip it?',
    notSure: 'Not sure what to do? Ask your pharmacist or doctor.',
    take: 'Take it now',
    skip: 'Skip this dose',
    reviewLater: 'Review later',
  },

  // owner: Track D
  meds: {
    title: 'Meds',
    addTitle: 'Add a med',
    editTitle: 'Edit med', // DRAFT
  },

  // owner: Track F2
  history: {
    title: 'History',
    reportTitle: 'Tabs Meds report',
    printableReport: 'Printable report',
    csvFile: 'CSV file',
  },

  // owner: Track F1
  settings: {
    title: 'Settings',
  },

  // owner: Track I
  reminders: {
    title: 'Reminders', // DRAFT
    ask: (time: string, name: string) => `Want a reminder at ${time} for ${name}?`, // DRAFT
    turnOn: 'Turn on reminders', // DRAFT
    notNow: 'Not now', // DRAFT
  },

  // owner: Track H
  push: {
    checkMeds: 'Time to check your meds.',
  },
} as const
