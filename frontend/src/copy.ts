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
    undoFailed: "Couldn't undo that.", // the toast, when an Undo itself fails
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
  format: {
    today: 'Today',
    yesterday: 'Yesterday',
    everyDay: 'Every day',
    asNeeded: 'As needed',
    everyHoursFrom: (hours: number, time: string) =>
      hours === 1 ? `Every hour from ${time}` : `Every ${hours} hours from ${time}`,
    until: (date: string) => `until ${date}`, // "until 7 Dec"
    // Weekdays start at Sunday (0), as schedules store them. Months start at January.
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    weekdaysShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    months: [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ],
    monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    // The unit after an amount: "1 tablet", "2 tablets". Millilitres have no plural.
    units: {
      tablet: { one: 'tablet', other: 'tablets' },
      capsule: { one: 'capsule', other: 'capsules' },
      ml: { one: 'ml', other: 'ml' },
      drop: { one: 'drop', other: 'drops' },
      puff: { one: 'puff', other: 'puffs' },
      injection: { one: 'injection', other: 'injections' },
      sachet: { one: 'sachet', other: 'sachets' },
      patch: { one: 'patch', other: 'patches' },
    },
    colors: {
      white: 'White',
      yellow: 'Yellow',
      orange: 'Orange',
      pink: 'Pink',
      red: 'Red',
      blue: 'Blue',
      green: 'Green',
      brown: 'Brown',
    },
    // What a med looks like, color first, with the unit in the singular: "White oval tablet".
    // Round, oval and other name the unit. The rest are the medicine itself,
    // so "Yellow capsule", never "Yellow capsule capsule".
    look: {
      round: (color: string, unit: string) => `${color} round ${unit}`,
      oval: (color: string, unit: string) => `${color} oval ${unit}`,
      capsule: (color: string) => `${color} capsule`,
      liquid: (color: string) => `${color} liquid`,
      injection: (color: string) => `${color} injection`,
      inhaler: (color: string) => `${color} inhaler`,
      other: (color: string, unit: string) => `${color} ${unit}`,
    },
  },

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
    remindersHeading: 'Reminders',
    // What the reminder channel does now, by the notifier's state (Task I adds the actions).
    reminderState: {
      unsupported: 'Reminders while the app is open.', // DRAFT
      on: 'Reminders are on, even when the app is closed.', // DRAFT
      off: 'Reminders are off. You only get them while the app is open.', // DRAFT
      denied: "Reminders are blocked in your phone's settings. You only get them while the app is open.", // DRAFT
      needsInstall: 'To get reminders when the app is closed, add Tabs Meds to your home screen.', // DRAFT
    },
    displayHeading: 'Display',
    theme: 'Theme',
    themeSystem: 'System',
    themeSystemNote: 'Same as your phone', // DRAFT
    themeLight: 'Light',
    themeDark: 'Dark',
    timeFormat: 'Time format',
    timeDevice: 'Device default',
    time12: '12-hour',
    time24: '24-hour',
    timeExample: (time: string) => `A dose at 8 in the evening shows as ${time}.`, // DRAFT
    dataHeading: 'Your data',
    dataNote: 'Your meds stay on this phone. Save a backup file now and then.', // DRAFT
    saveBackup: 'Save a backup file',
    restore: 'Restore from file',
    deleteAll: 'Delete all data',
    // Why a file could not be restored, by parseBackup's reason. Nothing was changed.
    restoreFailed: {
      not_json: "Couldn't read that file. Pick a backup file saved from Tabs Meds. Nothing changed.", // DRAFT
      not_tabs: "That file isn't a Tabs Meds backup. Pick a backup file saved from Tabs Meds. Nothing changed.", // DRAFT
      newer_version: 'That backup is from a newer Tabs Meds. Update the app, then try again. Nothing changed.', // DRAFT
      invalid: 'Part of that backup file is damaged. Nothing changed. Try another backup file.', // DRAFT
    },
    restoreError: "Couldn't restore that file. Nothing changed. Try again.", // DRAFT
    deleteError: "Couldn't delete your data. Nothing changed. Try again.", // DRAFT
    saveError: "Couldn't save a backup file. Try again.", // DRAFT
    restored: (meds: number, doses: number, day: string) =>
      `Restored ${meds} ${meds === 1 ? 'med' : 'meds'} and ${doses} ${doses === 1 ? 'dose' : 'doses'} from ${day}.`,
    deleted: 'All data deleted.', // DRAFT
    aboutHeading: 'About',
    version: (version: string) => `Version ${version}`,
    source: 'Free and open source',
    donate: 'Donate',
    newTab: '(opens in a new tab)',
    privacy: 'No account. No ads. Your meds never leave this phone readable.',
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
