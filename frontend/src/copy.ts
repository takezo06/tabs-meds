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
    // The one screen shown when the app's storage cannot open (start.tsx).
    storageTitle: "Tabs Meds can't save on this phone.", // DRAFT
    storageBody:
      "Your browser didn't let Tabs Meds open its storage. Check that private browsing is off and there is free space, then open the app again.", // DRAFT
    // A screen that failed to show (ScreenErrorBoundary). The tab bar still works.
    screenErrorTitle: "This screen didn't load.", // DRAFT
    screenErrorBody: 'Your meds and doses are safe. Reload the app, or pick another tab.', // DRAFT
    screenErrorReload: 'Reload',
  },

  // owner: lead
  nav: {
    label: 'Main',
    today: 'Today',
    meds: 'Meds',
    history: 'History',
    people: 'People', // only while signed in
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
    // How long ago, for "Backed up 5 min ago" (text/ago.ts).
    justNow: 'just now',
    minutesAgo: (minutes: number) => `${minutes}\u00a0min ago`,
    hoursAgo: (hours: number) => (hours === 1 ? '1 hour ago' : `${hours} hours ago`),
    daysAgo: (days: number) => (days === 1 ? '1 day ago' : `${days} days ago`),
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
    firstLogged: (time: string) => `Got it. Logged at ${time}. Your first dose.`, // the first dose ever taken (PLAN-delight.md)
    timeFor: (name: string, amount: string) => `Time for ${name}, ${amount}.`,
    empty: 'No meds yet. Add your first one, it takes a minute.',
    addFirst: 'Add your first med',
    takeAll: 'Take all',
    snoozed: (time: string) => `Snoozed until ${time}.`,
    skipped: 'Skipped.',
    cleared: 'Cleared.',
    nothingToday: 'Nothing scheduled today.',
    // No dose left today but one tomorrow, e.g. a med added after its time today.
    nextTomorrow: (time: string) => `No more doses today. The next one is tomorrow at ${time}.`, // DRAFT
    lastTakenYesterday: (time: string) => `Last taken yesterday, ${time}`,
    courseDone: (name: string) => `That was the last ${name}. Well done.`, // DRAFT
    timeForGroup: (time: string) => `Time for your ${time} meds`,
    // The log sheet: "Metformin, 8:00 AM", a time field, then Taken, Skipped and Clear.
    sheetTitle: (name: string, time: string) => `${name}, ${time}`,
    takenAt: 'Time taken',
    markTaken: 'Taken',
    markSkipped: 'Skipped',
    clear: 'Clear',
    enterTime: 'Enter the time you took it.', // DRAFT
    pickPast: 'Pick a time that has passed.', // DRAFT
    // R72: the last dose of a course was skipped. No praise for that.
    courseEnded: (name: string) => `That was the last ${name}.`, // DRAFT
    // R85: a dose write (or its Undo) failed; nothing changed.
    writeFailed: "That didn't save. Please try again.", // DRAFT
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
    // Above the heading when several doses were missed: "1 of 3".
    position: (position: number, total: number) => `${position} of ${total}`,
    // /missed with nothing left to ask about, e.g. opened from an old notification.
    nothingToReview: 'Nothing to review.', // DRAFT
    backToToday: 'Back to Today', // DRAFT
  },

  // owner: Track D
  meds: {
    title: 'Meds',
    editTitle: 'Edit med', // DRAFT
    // Add a med, in three steps. It is also the first run (onboarding), so all of it is open copy.
    step: (step: number, of: number) => `Step ${step} of ${of}`, // DRAFT
    whatTitle: 'What do you take?', // DRAFT
    whenTitle: 'When?', // DRAFT
    lookTitle: 'How does it look?', // DRAFT
    name: 'Name of the med', // DRAFT
    nameHint: 'As it says on the box, like Metformin.', // DRAFT
    amount: 'How much each time?', // DRAFT
    less: 'Less', // DRAFT: the amount, by ½
    more: 'More', // DRAFT
    // The signs on the stepper buttons, hidden from screen readers (the words above name them).
    minusSign: '\u2212', // DRAFT: the minus sign, wider than a hyphen
    plusSign: '+', // DRAFT
    unit: 'What kind?', // DRAFT
    // The unit choices. The amount itself reads through copy.format.units ("1 tablet").
    units: {
      tablet: 'Tablets', // DRAFT
      capsule: 'Capsules', // DRAFT
      ml: 'Liquid (ml)', // DRAFT
      drop: 'Drops', // DRAFT
      puff: 'Puffs', // DRAFT
      injection: 'Injections', // DRAFT
      sachet: 'Sachets', // DRAFT
      patch: 'Patches', // DRAFT
    },
    howOften: 'How often?', // DRAFT
    kinds: {
      daily: 'Every day', // DRAFT
      weekdays: 'Some days', // DRAFT
      interval: 'Every few hours', // DRAFT
      asNeeded: 'As needed', // DRAFT
    },
    kindHints: {
      weekdays: 'Like Monday, Wednesday and Friday', // DRAFT
      interval: 'Like every 8 hours', // DRAFT
      asNeeded: 'Only when you need it', // DRAFT
    },
    days: 'Which days?', // DRAFT
    times: 'What time?', // DRAFT
    time: (n: number | null) => (n === null ? 'Time' : `Time ${n}`), // DRAFT: one time field, or the nth of several
    addTime: 'Add a time', // DRAFT
    remove: 'Remove', // DRAFT: the word on the button beside a time
    removeTime: (time: string) => `Remove ${time}`, // DRAFT: its name for screen readers, "Remove 8:00 AM"
    emptyTime: 'empty time', // DRAFT: the time removeTime names when it is not filled in
    everyHours: 'Every how many hours?', // DRAFT
    hours: (n: number) => (n === 1 ? 'Every hour' : `Every ${n} hours`), // DRAFT
    fewerHours: 'Fewer hours', // DRAFT
    moreHours: 'More hours', // DRAFT
    firstDose: 'First dose of the day', // DRAFT
    note: 'When do you take it?', // DRAFT
    noteHint: 'You can leave this empty. For example, after breakfast.', // DRAFT
    startsToday: 'Starts today', // DRAFT
    separator: '\u00b7', // DRAFT: the dot between "Starts today" and Change, hidden from screen readers
    change: 'Change', // DRAFT
    changeStart: 'Change start date', // DRAFT: Change's name for screen readers
    startDate: 'Start date', // DRAFT
    stopOnDate: 'Stop on a date', // DRAFT
    endDate: 'Last day', // DRAFT
    endDateHint: 'The last day you take it.', // DRAFT
    shape: 'Shape', // DRAFT
    color: 'Color', // DRAFT
    shapes: {
      round: 'Round', // DRAFT
      oval: 'Oval', // DRAFT
      capsule: 'Capsule', // DRAFT
      liquid: 'Liquid', // DRAFT
      injection: 'Injection', // DRAFT
      inhaler: 'Inhaler', // DRAFT
      other: 'Other', // DRAFT
    },
    noLook: 'No look yet. Pick a shape or a color, or skip this.', // DRAFT: the preview before either is picked
    next: 'Next', // DRAFT
    back: 'Back', // DRAFT
    skip: 'Skip', // DRAFT
    save: 'Save', // DRAFT
    added: (name: string) => `${name} added.`, // DRAFT
    welcome: (name: string) => `${name} added. You're set.`, // the first med (PLAN-delight.md)
    saveFailed: "That didn't save. Please try again.", // DRAFT: any write in this section that fails (R85)
    // Shown next to the field, in words, when Next or Save is pressed.
    errors: {
      name: 'Type the name of the med.', // DRAFT
      amount: 'Pick an amount from \u00bd to 100.', // DRAFT
      unit: 'Pick what kind it is.', // DRAFT
      schedule: 'Pick how often you take it.', // DRAFT
      days: 'Pick at least one day.', // DRAFT
      everyHours: 'Pick a number of hours from 1 to 24.', // DRAFT
      noTimes: 'Add a time you take it.', // DRAFT
      badTime: 'Fill in this time, or remove it.', // DRAFT
      tooManyTimes: (max: number) => `You can add up to ${max} times. Remove some.`, // DRAFT
      startTime: 'Fill in the time of the first dose.', // DRAFT
      startDate: 'Fill in the whole start date.', // DRAFT
      endDate: 'Fill in the whole last day, or turn off Stop on a date.', // DRAFT
      endBeforeStart: 'Pick a last day on or after the start date.', // DRAFT
      year: 'Check the year.', // DRAFT: a date's year is before 2000 or more than 5 years ahead
      look: 'Pick the shape and the color again, or press Skip.', // DRAFT: a look the app does not know
    },
    // The Meds list (Task D2): three sections, each shown only when it has a med.
    addMed: 'Add a med',
    active: 'Active',
    asNeeded: 'As needed',
    finished: 'Finished',
    empty: 'No meds yet. Add your first one, it takes a minute.',
    restart: 'Restart',
    restartMed: (name: string) => `Restart ${name}`, // Restart's name for screen readers, beside each finished med
    // Edit med (Task D2): the add flow's three questions on one page, then Save, Finish and Delete.
    saved: 'Saved.',
    newTimes: 'New times start now. Earlier doses stay as they were.', // DRAFT
    finish: (name: string) => `Finish ${name}`,
    finishHint: "It won't show on Today. Its history stays.", // DRAFT
    finishedLine: 'Finished. Restart to take it again.', // DRAFT
    finishedToast: (name: string) => `${name} is finished.`,
    restarted: (name: string) => `${name} restarted.`,
    deleteMed: (name: string) => `Delete ${name}`,
    deleted: (name: string) => `${name} deleted, with its history.`,
    notFound: 'This med no longer exists.',
    goToMeds: 'Go to your meds',
    noLookEdit: 'No look yet. Pick a shape or a color.', // DRAFT: the edit page's preview, which has no Skip
  },

  // owner: Track F2
  history: {
    title: 'History',
    reportTitle: 'Tabs Meds report',
    printableReport: 'Printable report',
    csvFile: 'CSV file',
    // No past day has a dose yet: History has nothing to show or export.
    empty: 'No past doses yet. Each day shows here once it is over.', // DRAFT
    progress: (taken: number, total: number) => `${taken} of ${total} taken`,
    showEarlier: 'Show earlier',
    export: 'Export',
    exportTitle: 'Export your history', // DRAFT
    range: 'Which days',
    last7: 'Last 7 days',
    last30: 'Last 30 days',
    everything: 'Everything',
    fileName: (date: string) => `tabs-meds-history-${date}.csv`,
    saved: (fileName: string) => `Saved ${fileName}.`, // DRAFT
    // An as-needed dose: its status in the report and the CSV file.
    asNeeded: 'As needed',
    // The CSV file's first line, one column each.
    csvHeader: ['Date', 'Scheduled time', 'Med', 'Amount', 'Status', 'Taken at'],
    // The report: its days, "Wednesday, 11 November to Thursday, 10 December".
    reportRange: (from: string, to: string) => `${from} to ${to}`,
    reportNothing: 'Nothing to show for these days.', // DRAFT
    print: 'Print or save as PDF',
    columns: { time: 'Time', med: 'Med', amount: 'Amount', status: 'Status', takenAt: 'Taken at' },
    // A dose taken on another date than its own (late, past midnight): "6 Dec, 12:05 AM".
    takenOn: (date: string, time: string) => `${date}, ${time}`,
    // Under CSV file: what the file is for.
    csvHint: 'For a spreadsheet app.', // DRAFT
  },

  // owner: Track F1
  settings: {
    title: 'Settings',
    remindersHeading: 'Reminders',
    // What the reminder channel does now, by the notifier's state (Task I adds the actions).
    reminderState: {
      unsupported: "This browser can't show reminders when Tabs is closed. Keep it open, or try Chrome.", // DRAFT
      on: 'Reminders are on for this phone.', // DRAFT
      off: 'Reminders are off.', // DRAFT
      denied: 'Reminders are blocked in your browser settings.', // DRAFT
      needsInstall: 'Add Tabs to your home screen first, then turn reminders on.', // DRAFT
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
    privacy: 'No account needed. No ads. Your meds never leave this phone readable.',
    // The same lines while signed in to an account.
    dataNoteSignedIn:
      'Your meds are on this device and in your encrypted backup. Restoring a file replaces the meds on every device you use. Deleting all data clears this device and signs you out.',
    privacySignedIn: 'No ads. Your meds are encrypted on this device before they are backed up. Only you and your caretakers can read them.',
    deletedSignedIn: 'All data deleted from this device. Your online backup is still there.',
  },

  // owner: Track I
  reminders: {
    title: 'Reminders', // DRAFT
    ask: (time: string, name: string) => `Want a reminder at ${time} for ${name}?`, // DRAFT
    turnOn: 'Turn on reminders', // DRAFT
    notNow: 'Not now', // DRAFT
    // /reminders without a med (from Today's line or Settings).
    askAll: 'Want reminders for your meds, even when Tabs is closed?', // DRAFT
    turningOn: 'Turning on\u2026', // DRAFT: Turn on while the browser and the server answer
    on: 'Reminders are on.', // DRAFT: the toast, and /reminders when they are on already
    // enable() answered off although the person allowed notifications: the server or the push service failed.
    failed: "Couldn't reach Tabs. Check your connection and try again.", // DRAFT
    continue: 'Continue', // DRAFT
    backToToday: 'Back to Today', // DRAFT
    // How to allow notifications again in Chrome on Android, under "Reminders are blocked...".
    allowTitle: 'To allow them in Chrome:', // DRAFT
    allowSteps: [
      'Tap the icon at the left of the web address.', // DRAFT
      'Tap Permissions, then Notifications.', // DRAFT
      'Choose Allow, then come back to Tabs.', // DRAFT
    ],
    // The iPhone install guide: the words in `strong` are the ones on the phone's screen.
    installLead: 'Add Tabs to your home screen first, then turn reminders on.', // DRAFT
    installSteps: [
      { before: 'Tap ', strong: 'Share', after: ' in Safari.' }, // DRAFT: the Share icon shows before the word
      { before: 'Tap ', strong: 'Add to Home Screen', after: '.' }, // DRAFT
      { before: 'Open ', strong: 'Tabs', after: ' from your home screen, then turn reminders on there.' }, // DRAFT
    ],
    gotIt: 'Got it', // DRAFT
    // Settings, when Tabs is not on the home screen yet: opens the guide.
    showHow: 'Show me how', // DRAFT
    // Today's line: "Reminders are off · Turn on", and a button that hides it for 7 days.
    offLine: 'Reminders are off', // DRAFT
    turnOnShort: 'Turn on', // DRAFT
    separator: '\u00b7', // the dot between "Reminders are off" and Turn on, hidden from screen readers
    hide: 'Hide', // DRAFT: the button's word on screen
    hideName: 'Hide for a week', // DRAFT: what screen readers hear for it (it starts with the word on screen)
    saveFailed: "That didn't save. Please try again.", // DRAFT: hiding the line failed (R85)
  },

  // owner: Track H
  push: {
    checkMeds: 'Time to check your meds.',
    // The notification the service worker shows. One dose: "Time for Metformin, 1 tablet."
    timeFor: (name: string, amount: string) => `Time for ${name}, ${amount}.`,
    // Several doses at once: "Time for your 8:00 AM meds", then "Metformin 1 tablet · Vitamin D 1 capsule".
    timeForGroup: (time: string) => `Time for your ${time} meds`,
    groupBody: (doses: { name: string; amount: string }[]) => doses.map(({ name, amount }) => `${name} ${amount}`).join(' · '),
    // The notification's buttons (where the phone shows them; iPhone does not).
    taken: 'Taken',
    snooze: 'Snooze 10 min',
  },

  // owner: UX pass (command menu and keyboard shortcuts)
  commands: {
    // The command menu (Ctrl+K, or ⌘K on a Mac): a search over screens and the next dose's actions.
    title: 'Command menu',
    search: 'Search commands',
    placeholder: 'Type to search',
    goHeading: 'Go to',
    doHeading: 'Next dose',
    noMatch: 'Nothing matches that.',
    // A key sequence, as the hint shows it: "G then T".
    sequence: (keys: readonly string[]) => keys.join(' then '),
    // Keys pressed with ⌘ (a Mac, an iPhone, an iPad) or Ctrl (elsewhere): "⌘K", "Ctrl+K".
    withMod: (mac: boolean, keys: readonly string[]) => (mac ? `⌘${keys.join('')}` : `Ctrl+${keys.join('+')}`),
    // Settings, on a computer (a mouse or trackpad): the keyboard shortcuts, and a way into the menu.
    shortcutsHeading: 'Keyboard shortcuts',
    shortcutsNote: 'Letter shortcuts are off while you type in a field.',
    openMenu: 'Open command menu',
    goTo: (screen: string) => `Go to ${screen}`,
    // The menu's search could not load (offline before the app had saved it, or an old version).
    loadFailed: "Couldn't open the menu. Check your connection.", // DRAFT
  },

  // owner: accounts, order 5 (plans/accounts)
  account: {
    heading: 'Account',
    // The offer, once, on Today.
    offerTitle: "Back up your meds so you don't lose them.",
    offerBody: 'An account keeps a copy only you can read. It also lets someone you trust check on your meds.',
    create: 'Create an account',
    haveOne: 'I have an account',
    notNow: 'Not now',
    // Create an account, step 1.
    createTitle: 'Create an account',
    username: 'Username',
    usernameHint: "3 to 20 letters or numbers. People use it to find you, and you can't change it later.",
    password: 'Password',
    passwordHint: 'At least 10 characters. Nobody can reset it for you, so the next step gives you a recovery code.',
    show: 'Show password',
    hide: 'Hide password',
    continue: 'Continue',
    makingKeys: 'Making your keys\u2026',
    // Step 2: the recovery code.
    codeTitle: 'Save your recovery code',
    codeBody: "If you forget your password, this code is the only way back to your backup. We can't see it or send it again.",
    codeName: 'Recovery code',
    codeGroup: (group: number, of: number) => `Group ${group} of ${of}`, // for screen readers, before each group
    copyCode: 'Copy',
    copied: 'Copied.',
    copyFailed: "Couldn't copy it. Write it down, or save it as a file.",
    saveFile: 'Save as a file',
    savedFile: (fileName: string) => `Saved ${fileName}.`,
    saveFileFailed: "Couldn't save the file. Copy the code, or write it down.",
    codeFileName: 'tabs-meds-recovery-code.txt',
    codeFileText: (username: string, code: string) =>
      `Tabs Meds recovery code\nUsername: ${username}\nCode: ${code}\n\nKeep this somewhere safe. Anyone with this code can open your backup.\n`,
    confirmLast: 'Type the last group to confirm',
    confirmWrong: "That isn't the last group. Check the code above.",
    finish: 'Finish',
    finishing: 'Creating your account\u2026',
    finishNote: 'Your account is created when you finish.',
    created: "You're set. Your meds are backed up.",
    // Sign in.
    signInTitle: 'Sign in',
    signIn: 'Sign in',
    signingIn: 'Signing in\u2026',
    forgot: 'I forgot my password',
    joinNote: 'The meds on this phone stay, and join the ones in your account.',
    signedIn: (username: string) => `Signed in as ${username}.`,
    // Use the recovery code.
    recoverTitle: 'Use your recovery code',
    code: 'Recovery code',
    codeHint: 'The 25 letters and numbers you saved when you made the account.',
    newPassword: 'New password',
    newPasswordHint: 'At least 10 characters.',
    recover: 'Set new password',
    recovering: 'Opening your backup\u2026',
    recovered: 'New password set.',
    recoveredNotSet: "You're signed in, but the new password didn't save. Set it here in Settings.",
    // What went wrong, next to the field or above the button.
    errors: {
      usernameShape: 'Use 3 to 20 letters or numbers, starting with a letter. A dot or underscore can go in the middle.',
      passwordShort: (min: number) => `Use at least ${min} characters.`,
      passwordLong: (max: number) => `Use at most ${max} characters.`,
      codeShape: 'Check the code. It has 5 groups of 5.',
      taken: 'Someone already has that username. Try another one.',
      wrong: "That username and password don't match.",
      wrongCode: "That username and code don't match.",
      offline: "Couldn't reach Tabs. Check your connection and try again.",
      busy: 'Too many tries. Wait a minute, then try again.',
      failed: "That didn't work. Please try again.",
    },
    // Settings, signed out.
    settingsLine: 'Keep an encrypted backup, and let someone you trust check on your meds.',
    // Settings, signed in.
    backedUp: (ago: string) => `Backed up ${ago}`, // "Backed up 5 min ago"
    notBackedUp: 'Not backed up yet',
    changePassword: 'Change password',
    changePasswordBody: 'Your other devices are signed out. You sign in there again with the new password.',
    changePasswordSave: 'Save new password',
    changePasswordDone: 'New password saved.',
    newCode: 'New recovery code',
    newCodeBody: 'You get a new code, and the old one stops working.',
    newCodeMake: 'Make a new code',
    newCodeDone: 'Your new recovery code works now.',
    newCodeSaved: 'I saved it',
    signOut: 'Sign out',
    signedOutToast: 'Signed out. Your meds are still on this phone.',
    signedOutLine: 'You were signed out. Your meds are safe on this phone.',
    signInAgain: 'Sign in again',
    updateNeeded: 'Reload Tabs to keep backing up.',
    reload: 'Reload',
    deleteAccount: 'Delete account',
    deleteTitle: 'Delete your account?',
    deleteBody:
      "This erases your online backup and ends your caretakers' access, on every device. It can't be undone. The meds on this phone stay.",
    deleteConfirm: (username: string) => `Type ${username} to confirm`,
    deleteMismatch: "That isn't your username.",
    deletePermanently: 'Delete account',
    keepAccount: 'Keep my account',
    deleted: 'Account deleted. Your meds are still on this phone.',
    // What the server can and can't see, on the account screens.
    whatWeSeeTitle: 'What we can see',
    whatWeSee: [
      'We can never read your meds, amounts, doses or history.',
      'We can see your username, who cares for whom, when your devices sync, and which dates have entries.',
      'If you turn on alerts for a caretaker, we also see your reminder times and whether each one was logged. Never which med.',
    ],
  },

  // owner: accounts, order 6 (plans/accounts)
  people: {
    title: 'People',
    // The search on top: the exact username, never a guess while typing.
    search: 'Find someone by username',
    find: 'Find',
    finding: 'Finding\u2026',
    // Requests waiting for me.
    requests: 'Waiting for you',
    wantsToCare: (name: string) => `${name} wants to care for you`,
    wantsYourCare: (name: string) => `${name} asks you to care for them`,
    review: 'Review',
    // Requests I sent.
    waitingFor: (name: string) => `Waiting for ${name} to allow it`,
    cancelRequest: 'Cancel request',
    // The people I care for, each with their latest med update.
    careFor: 'People you care for',
    latestTaken: (med: string, time: string) => `${med}, taken ${time}`,
    latestSkipped: (med: string, time: string) => `${med}, skipped ${time}`,
    latestNotLogged: (med: string, time: string) => `${med} ${time}, not logged yet`,
    noUpdateYet: 'No doses in the last two days',
    updateFailed: "Couldn't load the latest update",
    remindersOff: "You won't get alerts here until reminders are on.",
    turnOnReminders: 'Turn on reminders',
    // The people who see my meds.
    caretakers: 'Your caretakers',
    alerts: "Alert if I haven't logged",
    alertsFor: (name: string) => `Alert ${name} if I haven't logged`, // the switch's name for screen readers
    alertsHint: 'About an hour after a dose time. It says you have not logged it, never which med.',
    remove: 'Remove',
    removeName: (name: string) => `Remove ${name}`,
    removed: (name: string) => `${name} can no longer see your meds.`,
    empty: 'Share your link with someone you trust, or find them by username.',
    // Share my link.
    share: 'Share my link',
    shareTitle: 'Share my link',
    shareBody: 'Send this to someone you trust. They can ask to care for you, and you decide.',
    qrName: (username: string) => `QR code with the link to ${username}`,
    shareButton: 'Share',
    shareText: (username: string) => `Find me on Tabs Meds: ${username}`,
    copyLink: 'Copy link',
    linkCopied: 'Link copied.',
    copyFailed: "Couldn't copy it.",
    // One person, before we are linked.
    onTabs: 'On Tabs Meds',
    careTitle: (name: string) => `Care for ${name}`,
    careBody: "If they allow it, you can see their meds for today and their history. You can't change anything.",
    askToCare: (name: string) => `Ask to care for ${name}`,
    letTitle: (name: string) => `Let ${name} care for you`,
    letBody: (name: string) => `${name} will see all your meds and your whole history.`,
    askToBeCaretaker: (name: string) => `Ask ${name} to be your caretaker`,
    asked: (name: string) => `Asked. ${name} decides next.`,
    thisIsYou: 'This is you.',
    alreadyCaring: (name: string) => `You already care for ${name}.`,
    alreadyCaretaker: (name: string) => `${name} is already your caretaker.`,
    signInFirst: (name: string) => `Sign in to connect with ${name}.`,
    copyUsername: 'Copy username',
    usernameCopied: 'Username copied.',
    homeScreenHint: 'If Tabs is on your home screen, open it there and search for this username.',
    // Approving someone who wants to care for me.
    approveTitle: (name: string) => `${name} wants to care for you`,
    approveLead: (name: string) => `If you allow this, ${name} can see:`,
    approveList: ['every med you have, with its times', 'what you logged, today and before'],
    approveLimits: (name: string) => `${name} can't log or change anything. You can remove them at any time.`,
    checkReally: "Check it's really them",
    safetyCode: 'Safety code',
    safetyBody: (name: string) => `Ask ${name} to read theirs to you. If both codes match, it's really them.`,
    allow: 'Allow',
    decline: 'Decline',
    allowed: (name: string) => `${name} can now see your meds.`,
    declined: 'Declined.',
    // Approving someone who asks me to care for them.
    approveCareTitle: (name: string) => `Care for ${name}?`,
    approveCareBody: (name: string) => `You will see ${name}'s meds and history. They don't see yours.`,
    accept: 'Accept',
    // One person I care for.
    updated: (ago: string) => `Updated ${ago}`, // "Updated 5 min ago"
    neverUpdated: 'No update yet',
    noUpdateSince: (when: string) => `No update since ${when}`,
    offline: (ago: string) => `You're offline. Last loaded ${ago}.`,
    loadFailed: "Couldn't load this. Check your connection and try again.",
    tryAgain: 'Try again',
    loading: 'Loading',
    progress: (taken: number, total: number) => `${taken} of ${total} taken`,
    notLogged: 'Not logged', // never "Missed": their phone may be offline
    nothingThatDay: 'Nothing scheduled',
    noMeds: (name: string) => `${name} has no meds yet.`,
    localTime: (name: string) => `Times are ${name}'s local time.`,
    loadMore: 'Load more',
    loadingMore: 'Loading\u2026',
    moreLoaded: (days: number) => (days === 1 ? '1 more day' : `${days} more days`),
    start: 'That is everything.',
    nameFor: (username: string) => `Name for ${username}`,
    nameHint: 'Only you see this name, on this device.',
    saveName: 'Save name',
    nameSaved: 'Name saved.',
    stopCaring: (name: string) => `Stop caring for ${name}`,
    stopped: (name: string) => `You no longer see ${name}'s meds.`,
    gone: "You can't see this person's meds any more.",
    backToPeople: 'Back to People',
    // What went wrong.
    errors: {
      notFound: 'Nobody has that username. Check the spelling.',
      usernameShape: 'Type the whole username, like ana.reyes.',
      already: "You're already connected, or a request is waiting.",
      limit: "You've reached the most people you can connect with.",
      keyMismatch: "This isn't the account the link was made for. Ask them to send you a new link, and don't go on until it works.",
      offline: "Couldn't reach Tabs. Check your connection and try again.",
      busy: 'Too many tries. Wait a minute, then try again.',
      failed: "That didn't work. Please try again.",
    },
  },

  // owner: accounts, order 7 (plans/accounts)
  alerts: {
    // The notification a caretaker gets. Never "missed": the phone may be offline.
    notLogged: (name: string, time: string) => `${name} hasn't logged the ${time} dose yet.`,
    body: 'Tap to see their day.',
  },
} as const
