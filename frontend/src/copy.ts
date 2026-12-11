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
    // Add a med, in three steps. It is also the first run, so most of it is open copy.
    step: (step: number, of: number) => `Step ${step} of ${of}`, // DRAFT
    whatTitle: 'What do you take?', // DRAFT
    whenTitle: 'When?', // DRAFT
    lookTitle: 'How does it look?', // DRAFT
    name: 'Name of the med', // DRAFT
    nameHint: 'As it says on the box, like Metformin.', // DRAFT
    amount: 'How much each time?', // DRAFT
    less: 'Less', // the amount, by ½
    more: 'More',
    unit: 'What kind?', // DRAFT
    // The unit choices. The amount itself reads through copy.format.units ("1 tablet").
    units: {
      tablet: 'Tablets',
      capsule: 'Capsules',
      ml: 'Liquid (ml)',
      drop: 'Drops',
      puff: 'Puffs',
      injection: 'Injections',
      sachet: 'Sachets',
      patch: 'Patches',
    },
    howOften: 'How often?', // DRAFT
    kinds: {
      daily: 'Every day',
      weekdays: 'Some days',
      interval: 'Every few hours',
      asNeeded: 'As needed',
    },
    kindHints: {
      weekdays: 'Like Monday, Wednesday and Friday', // DRAFT
      interval: 'Like every 8 hours', // DRAFT
      asNeeded: 'Only when you need it', // DRAFT
    },
    days: 'Which days?', // DRAFT
    times: 'What time?', // DRAFT
    time: (n: number | null) => (n === null ? 'Time' : `Time ${n}`), // one time field, or the nth of several
    addTime: 'Add a time',
    remove: 'Remove', // the word on the button beside a time
    removeTime: (time: string) => `Remove ${time}`, // its name for screen readers: "Remove 8:00 AM"
    emptyTime: 'empty time', // the time removeTime names when it is not filled in
    everyHours: 'Every how many hours?', // DRAFT
    hours: (n: number) => (n === 1 ? 'Every hour' : `Every ${n} hours`),
    fewerHours: 'Fewer hours',
    moreHours: 'More hours',
    firstDose: 'First dose of the day', // DRAFT
    note: 'When do you take it?', // DRAFT
    noteHint: 'You can leave this empty. For example, after breakfast.', // DRAFT
    startsToday: 'Starts today',
    change: 'Change',
    changeStart: 'Change start date', // Change's name for screen readers
    startDate: 'Start date',
    stopOnDate: 'Stop on a date', // DRAFT
    endDate: 'Last day', // DRAFT
    endDateHint: 'The last day you take it.', // DRAFT
    shape: 'Shape',
    color: 'Color',
    shapes: {
      round: 'Round',
      oval: 'Oval',
      capsule: 'Capsule',
      liquid: 'Liquid',
      injection: 'Injection',
      inhaler: 'Inhaler',
      other: 'Other',
    },
    noLook: 'Pick a shape and a color, or skip this.', // DRAFT
    next: 'Next',
    back: 'Back',
    skip: 'Skip',
    save: 'Save',
    added: (name: string) => `${name} added.`,
    saveFailed: "Couldn't save it. Try again.", // DRAFT
    // Shown next to the field, in words, when Next or Save is pressed.
    errors: {
      name: 'Type the name of the med.',
      amount: 'Pick an amount of ½ or more.',
      unit: 'Pick what kind it is.',
      schedule: 'Pick how often you take it.',
      days: 'Pick at least one day.',
      everyHours: 'Pick a number of hours from 1 to 24.',
      noTimes: 'Add a time you take it.',
      badTime: 'Fill in this time, or remove it.',
      tooManyTimes: (max: number) => `You can add up to ${max} times. Remove some.`,
      startTime: 'Fill in the time of the first dose.',
      startDate: 'Fill in the whole start date.',
      endDate: 'Fill in the whole last day, or turn off Stop on a date.',
      endBeforeStart: 'Pick a last day on or after the start date.',
      look: 'Pick a shape and a color again.',
      lookShape: 'Pick a shape too, or press Skip.',
      lookColor: 'Pick a color too, or press Skip.',
    },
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
