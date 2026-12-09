// كل نصوص واجهة تطبيق الطالب. لا نصّ عربيّ داخل المكوّنات.

/** Arabic counted noun: 1 → «بند واحد», 2 → «بندان», 3–10 → «3 بنود», 11+ (and 0) → «11 بندًا». */
function countText(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

/** «يوم واحد» · «يومان» · «5 أيام» · «12 يومًا» (0 → «0 يوم»). */
function daysText(n: number): string {
  return n === 0 ? `${n} يوم` : countText(n, 'يوم واحد', 'يومان', 'أيام', 'يومًا');
}

/** Habits still short of done (QA-29: a habit is a «ورد»; «بند» is a checklist item): «بقي ورد واحد» · «بقي وردان» ·
 * «بقي 3 أوراد» · «بقي 11 وردًا». */
function remainingText(n: number): string {
  return `بقي ${countText(n, 'ورد واحد', 'وردان', 'أوراد', 'وردًا')}`;
}

/** «8 أحرف أو أرقام» · «11 حرفًا أو رقمًا» (a password's minimum length). */
function charsOrDigits(n: number): string {
  return countText(n, 'حرفًا واحدًا أو رقمًا', 'حرفين أو رقمين', 'أحرف أو أرقام', 'حرفًا أو رقمًا');
}

/** The auth rate-limit copy, at sign-in and on the password change. */
const rateLimited = 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.';

const dash = '—';

/** Keeps a number (and its «%») in order inside RTL text on every platform. */
function isolate(text: string): string {
  return `\u2066${text}\u2069`;
}

/** «أسبوع واحد» · «أسبوعان» · «5 أسابيع» · «11 أسبوعًا». */
function weeksText(n: number): string {
  return n === 0 ? `${n} أسبوع` : countText(n, 'أسبوع واحد', 'أسبوعان', 'أسابيع', 'أسبوعًا');
}

const gregorianMonths = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;

const summaryStates = {
  achieved: 'مُنجَز',
  failed: 'غير مُنجَز',
  neutral: 'بلا تكليف',
  missing: 'غير مسجَّل',
  future: 'لم يأتِ بعد',
} as const;

export const ar = {
  app: {
    name: 'أوراد',
    /** The system name under the app name on the sign-in screens (spec §11.1 m01). */
    tagline: 'نظام متابعة الأوراد',
    /** The browser tab's title on web (QA-20): «اليوم — أوراد». */
    documentTitle: (screen: string) => `${screen} — أوراد`,
  },
  /** The web app installed on a phone's home screen (PWA brief 2026-11-30): its offline page (the manifest is the dashboard's). */
  pwa: {
    offlineTitle: 'لا اتصال بالإنترنت',
    offlineBody: 'تحقّق من الاتصال وأعد المحاولة. ستُفتح الصفحة وحدها حين يعود الاتصال.',
  },
  tabs: {
    today: 'اليوم',
    weekly: 'أسبوعي',
    summary: 'ملخّصي',
    history: 'السجلّ',
    settings: 'الإعدادات',
  },
  common: {
    comingSoon: 'قريبًا',
    /** A value that is not available (no data yet). */
    dash,
    retry: 'إعادة المحاولة',
  },
  auth: {
    loginTitle: 'تسجيل الدخول',
    loginSubtitle: 'اكتب اسم المستخدم وكلمة المرور اللذين أعطاك إياهما مشرفك.',
    usernameLabel: 'اسم المستخدم',
    passwordLabel: 'كلمة المرور',
    /** The password toggle: its constant name, and its constant visible label (a pressed state says it shows). */
    showPassword: 'إظهار كلمة المرور',
    show: 'إظهار',
    signIn: 'تسجيل الدخول',
    signingIn: 'جارٍ الدخول…',
    /**
     * «نسيت كلمة المرور؟» under the form: a quiet button that opens a small section, where the username goes to the
     * account's supervisor (request_password_reset). The answer reads the same whether or not the username exists. The
     * same copy as the dashboard's login page.
     */
    forgot: {
      button: 'نسيت كلمة المرور؟',
      explain: 'اكتب اسم المستخدم، فيصل طلبك إلى مشرفك ليعطيك كلمة مرور جديدة.',
      usernameLabel: 'اسم المستخدم',
      submit: 'أرسل الطلب إلى مشرفي',
      sending: 'جارٍ الإرسال…',
      sent: 'وصل طلبك إلى مشرفك، وسيرسل لك كلمة مرور جديدة. إن تأخّر فتواصل معه مباشرة.',
      errors: {
        INVALID: 'اسم المستخدم غير صحيح. اكتبه كما أعطاك إياه مشرفك.',
        NETWORK: 'تعذّر الاتصال. تحقّق من اتصالك وحاول مرة أخرى.',
        FAILED: 'تعذّر إرسال الطلب. حاول مرة أخرى بعد قليل.',
      },
    },
    errors: {
      INVALID: 'اسم المستخدم أو كلمة المرور غير صحيحة. إن تكرّر ذلك فتواصل مع مشرفك.',
      RATE_LIMITED: rateLimited,
      NETWORK: 'تعذّر الاتصال. تحقّق من اتصالك وحاول مرة أخرى.',
      FAILED: 'تعذّر تسجيل الدخول. حاول مرة أخرى بعد قليل.',
    },
    inactiveTitle: 'حسابك غير مفعَّل، تواصل مع المشرف',
    inactiveBody: 'لا يمكنك استخدام التطبيق حتى يُفعَّل حسابك.',
    staffTitle: 'لوحتك على الويب',
    staffBody: 'حسابك للإشراف، وأدواته متاحة في لوحة الإدارة على الويب.',
    openDashboard: 'افتح اللوحة',
    /** The one-site web (spec §7.3): a student whose tracking is paused stays here, told why, with sign-out. */
    trackingPaused: 'متابعتك متوقّفة الآن؛ تواصل مع مشرفك.',
    signOut: 'تسجيل الخروج',
    profileLoadFailed: 'تعذّر تحميل حسابك.',
    retry: 'إعادة المحاولة',
    loading: 'جارٍ التحميل…',
  },
  today: {
    loading: 'جارٍ تحميل أوراد اليوم…',
    loadFailed: 'تعذّر تحميل أوراد اليوم.',
    retry: 'إعادة المحاولة',
    empty: 'لا أوراد يومية لهذا التاريخ.',
    prevDay: 'اليوم السابق',
    nextDay: 'اليوم التالي',
    relToday: 'اليوم',
    relYesterday: 'أمس',
    weekdays: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
    gregorianMonths,
    /** «اليوم، الخميس» · «أمس، الأربعاء» · «الثلاثاء» */
    dayLabel: (relative: string | null, weekday: string) =>
      relative ? `${relative}، ${weekday}` : weekday,
    gregorianDate: (day: number, month: string, year: number) => `${day} ${month} ${year}`,
    /** Accessible summary of the row of habit marks in the header. */
    marksLabel: (done: number, total: number) => `تمّ ${done} من ${total}`,
    /** Accessible name of each habit mark state. */
    markState: {
      unset: 'لم يُسجَّل',
      done: 'تم',
      not_done: 'لم يتم',
      not_required: 'غير مطلوب',
    },
    tristate: {
      done: 'تم',
      notDone: 'لم يتم',
      notRequired: 'غير مطلوب',
    },
    checkAll: 'تعليم الكل',
    notRequiredToday: 'غير مطلوب اليوم',
    /** The same switch on a weekly checklist (QA-09). */
    notRequiredThisWeek: 'غير مطلوب هذا الأسبوع',
    /** Counters have no spaces (DESIGN.md §7 rule 4): «10/13». */
    // Wrapped in LRI…PDI so the bidi algorithm keeps it in order on every platform.
    counter: (done: number, total: number) => `\u2066${done}/${total}\u2069`,
    progressLabel: (done: number, total: number) => `أُنجز ${done} من ${total}`,
    markAllDone: 'تعليم الكل تم',
    save: 'حفظ اليوم',
    /** The one reason under a disabled save button (DESIGN.md §7 rule 6). */
    missingStatus: (habitName: string) => `بقي ${habitName} بلا حالة`,
    allSpecified: 'كل الأوراد محدَّدة.',
    noteLabel: 'ملاحظة (اختياري)',
    noteHelper: 'يراها الشيخ ومشرف مجموعتك فقط.',
    streak: (days: number) => `السلسلة الحالية ${daysText(days)}`,
    banner: {
      achieved: 'حُفظ ✓ — يوم مُنجَز',
      failed: (remaining: number) => `حُفظ ✓ — ${remainingText(remaining)}`,
      failedBody: 'الانتظام أهمّ من الكمال.',
      neutral: 'حُفظ ✓ — يوم بلا تكليف',
      errorTitle: 'تعذّر الحفظ',
      retry: 'أعد المحاولة',
      /** After LOG_CHANGED (QA-05): show the version saved on the other device or tab. */
      reload: 'أعد التحميل',
      /** Review M1: the reload replaces unsaved edits, so the banner asks first. */
      reloadConfirm: 'إعادة التحميل تحذف تعديلاتك غير المحفوظة على هذا الجهاز وتُظهر النسخة المحفوظة.',
      reloadConfirmAction: 'أعد التحميل واحذف تعديلاتي',
      reloadCancel: 'إلغاء',
      /** The SaveBar line after a failed save (QA-03): the title, then the reason. */
      errorLine: (message: string) => `تعذّر الحفظ: ${message}`,
      draftKept: 'حفظنا مسوّدتك على هذا الجهاز.',
      /** An unsaved edit restored from this device (newer than the saved log). */
      draftTitle: 'مسوّدة غير محفوظة',
      draftBody: 'هذه تعديلاتك المحفوظة على هذا الجهاز فقط. اضغط «حفظ» ليصل السجلّ.',
      readOnly: 'للقراءة فقط',
      readOnlyBody: 'انتهت مهلة التعديل لهذا اليوم.',
    },
  },
  weekly: {
    loading: 'جارٍ تحميل أوراد الأسبوع…',
    loadFailed: 'تعذّر تحميل أوراد الأسبوع.',
    retry: 'إعادة المحاولة',
    empty: 'لا أوراد أسبوعية لهذا الأسبوع.',
    /** «الأسبوع من 22 نوفمبر إلى 28 نوفمبر» */
    title: (from: string, to: string) => `الأسبوع من ${from} إلى ${to}`,
    /** «جمادى الأولى – جمادى الآخرة 1448» (one month when both ends share it). */
    hijriRange: (from: string, to: string) => (from === to ? from : `${from} – ${to}`),
    prevWeek: 'الأسبوع السابق',
    nextWeek: 'الأسبوع التالي',
    reviewLabel: 'مراجعة عامة للأسبوع',
    supportLabel: 'ما تحتاج فيه دعمًا من الشيخ',
    supportHelper: 'يصل إلى الشيخ والمشرف',
    /**
     * OQ-3 (owner decision): what became of the request saved with this week (logs.support_status). The staff's
     * internal note is never read by the app (support_notes, 0016).
     */
    supportStatus: {
      label: 'حالة طلب الدعم',
      open: 'أُرسل إلى الشيخ والمشرف',
      handled: 'اطّلع عليه الشيخ أو المشرف',
    },
    save: 'حفظ الأسبوع',
    missingStatus: (habitName: string) => `بقي ${habitName} بلا حالة`,
    allSpecified: 'كل الأوراد محدَّدة.',
    lastWeek: {
      /** «لم تسجّل أسبوع 15–21 نوفمبر» (QA-30: names the week, under the current week's heading). */
      titleFor: (range: string) => `لم تسجّل أسبوع ${range}`,
      body: 'ما زال بإمكانك تسجيله خلال مهلة السماح.',
      action: 'سجّله الآن',
    },
    banner: {
      achieved: 'حُفظ ✓ — أسبوع مُنجَز',
      failed: (remaining: number) => `حُفظ ✓ — ${remainingText(remaining)}`,
      neutral: 'أسبوع بلا تكليف',
      readOnly: 'للقراءة فقط',
      readOnlyBody: 'انتهت مهلة التعديل لهذا الأسبوع.',
    },
  },
  summary: {
    loading: 'جارٍ تحميل ملخّصك…',
    loadFailed: 'تعذّر تحميل ملخّصك. تحقّق من الاتصال وأعد المحاولة.',
    calendarFailed: 'تعذّر تحميل التقويم.',
    rangeLabel: 'مدى الملخّص',
    range: { d30: '30 يومًا', d90: '90 يومًا', all: 'الكل' },
    stats: {
      daysLogged: 'أيام مسجَّلة',
      completion: 'نسبة الإنجاز',
      attendance: 'نسبة الحضور',
      longestStreak: 'أطول سلسلة',
      currentStreak: 'السلسلة الحالية',
    },
    /** «91%» with the number kept in order. */
    pct: (n: number) => isolate(`${n}%`),
    habitsTitle: 'نسبة كل عادة',
    /** «الأسبوعي: 11 أسبوعًا · 84%» */
    weekly: (weeks: number, pct: number | null) =>
      `الأسبوعي: ${weeksText(weeks)} · ${pct === null ? dash : isolate(`${pct}%`)}`,
    prevMonth: 'الشهر السابق',
    nextMonth: 'الشهر التالي',
    /** «نوفمبر 2026» for a `YYYY-MM` month. */
    monthYear: (month: string) => {
      const [y, m] = month.split('-').map(Number);
      return `${gregorianMonths[(m ?? 1) - 1] ?? ''} ${y ?? ''}`;
    },
    /** One-letter weekday names indexed 0 = Sunday. */
    weekdayShort: ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'],
    state: summaryStates,
    /** A day before the student joined (QA-12): no state at all. */
    beforeJoin: 'قبل الانضمام',
    /** The legend under the calendar (QA-11, spec §11.1): the four shapes. */
    legendLabel: 'دليل الألوان',
    /** «26 نوفمبر: مُنجَز» */
    cellLabel: (dayLabel: string, stateLabel: string) => `${dayLabel}: ${stateLabel}`,
    todaySuffix: (stateLabel: string) => `${stateLabel}، اليوم`,
    emptyRange: 'لا تسجيلات في هذه الفترة',
    showAll: 'عرض الكل',
    empty: {
      title: 'لم تسجّل بعد',
      body: 'يظهر ملخّصك بعد أول تسجيل لوردك اليومي',
      action: 'سجّل يومك',
    },
  },
  history: {
    loading: 'جارٍ تحميل السجلّ…',
    loadFailed: 'تعذّر تحميل السجلّ. تحقّق من الاتصال وأعد المحاولة.',
    retry: 'إعادة المحاولة',
    tabsLabel: 'نوع السجلّ',
    tabs: { daily: 'يومي', weekly: 'أسبوعي' },
    empty: { title: 'لا سجلّات بعد', body: 'تظهر هنا الأيام والأسابيع التي تسجّلها.' },
    /** Badge on a row still open for editing, today included (QA-08, student guide §6). */
    editable: 'قابل للتعديل',
    /** Accessibility hint of a locked row. */
    readOnlyHint: 'للقراءة فقط',
    locked: 'مقفل',
    /** A weekly row's trailing text: weeks carry no day state. */
    weeklyLogged: 'مسجَّل',
    loadingMore: 'جارٍ تحميل المزيد…',
    chip: {
      achieved: 'مُنجَز',
      failed: 'غير مُنجَز',
      neutral: 'بلا تكليف',
      missing: 'غير مسجَّل',
    },
    /** A failed day with its share done (QA-29): «أُنجز 63%». */
    failedPct: (pct: number) => `أُنجز ${isolate(`${pct}%`)}`,
    back: 'رجوع',
    detailTitle: 'تفاصيل السجلّ',
    invalidLog: 'هذا السجلّ غير موجود.',
    /** QA-27: a date that has not come yet. */
    futureLog: 'لا يُسجَّل يوم لم يأتِ بعد.',
    futureWeekLog: 'لا يُسجَّل أسبوع لم يأتِ بعد.',
    backToToday: 'العودة إلى اليوم',
  },
  settings: {
    /** OQ-4 (owner decision): who is signed in, at the top of Settings (labels are read by screen readers). */
    account: {
      group: 'المجموعة',
      username: 'اسم المستخدم',
    },
    /**
     * The student's own new password: one visible field, no current password and no confirmation (brief 2026-12-07:
     * «اجعل تغيير كلمة المرور سهل وغير معقد على الطلاب»).
     */
    password: {
      title: 'كلمة المرور',
      next: 'كلمة المرور الجديدة',
      helper: (min: number) => `${charsOrDigits(min)} على الأقل. اختر كلمةً تتذكّرها.`,
      /** The toggle under the field: its constant visible label, inside its constant name (a pressed state says it shows). */
      show: 'إظهار',
      showLabel: 'إظهار كلمة المرور',
      save: 'حفظ كلمة المرور',
      saving: 'جارٍ الحفظ…',
      /** Followed by the new password, then `keepIt`. */
      saved: 'تم تغيير كلمة المرور. كلمتك الجديدة:',
      keepIt: 'احفظها؛ ستحتاجها حين تدخل من جهازٍ آخر.',
      errors: {
        TOO_SHORT: (min: number) => `كلمة المرور قصيرة: ${charsOrDigits(min)} على الأقل.`,
        SAME_PASSWORD: 'هذه كلمتك الحالية نفسها. اختر كلمةً جديدة.',
        RATE_LIMITED: rateLimited,
        FAILED: 'تعذّر تغيير كلمة المرور الآن. حاول مجددًا.',
      },
    },
    saveFailed: 'تعذّر حفظ التغيير، تحقّق من الاتصال وأعد المحاولة.',
    reminders: 'التذكيرات',
    dailyReminder: 'التذكير اليومي',
    reminderTime: 'الوقت',
    reminderTimeInvalid: 'الوقت غير صحيح',
    reminderTimeHint: 'اكتب الوقت بصيغة ٢٤ ساعة، مثل 21:00',
    /** A settings change reached the server (QA-13). */
    saved: 'حُفظ ✓',
    weeklyReminder: 'التذكير الأسبوعي',
    notifications: 'الإشعارات',
    pushDenied: 'لن تصلك التذكيرات: لم يُسمح بالإشعارات على هذا الجهاز. فعّلها من إعدادات الجهاز.',
    remindersNeedPush: 'لن تصلك التذكيرات حتى تفعّل الإشعارات على هذا الجهاز.',
    enablePush: 'تفعيل الإشعارات',
    pushUnavailable: 'الإشعارات غير متاحة في هذا الإصدار',
    openSettings: 'فتح الإعدادات',
    /** Web only (PWA review): the browser — installed on the home screen or not — gets no reminders; the store app does. */
    webRemindersNote: 'تصل التذكيرات عبر تطبيق أوراد للآيفون وأندرويد، لا عبر المتصفح ولا نسخة الويب المثبّتة على الشاشة.',
    channelName: 'التذكيرات',
    timezoneSection: 'المنطقة الزمنية',
    timezone: 'المنطقة الزمنية',
    groupDefault: 'افتراضي المجموعة',
    /** QA-43: the zones of src/lib/timezones.ts by city; any other zone shows its IANA id. */
    zoneNames: {
      'Asia/Riyadh': 'الرياض',
      'Asia/Amman': 'عمّان',
      'Asia/Jerusalem': 'القدس',
      'Africa/Cairo': 'القاهرة',
      'Asia/Dubai': 'دبي',
      'Asia/Kuwait': 'الكويت',
      'Asia/Qatar': 'الدوحة',
      'Asia/Bahrain': 'البحرين',
      'Asia/Muscat': 'مسقط',
      'Asia/Baghdad': 'بغداد',
      'Asia/Beirut': 'بيروت',
      'Asia/Damascus': 'دمشق',
      'Europe/Istanbul': 'إسطنبول',
      'Europe/London': 'لندن',
      'America/New_York': 'نيويورك',
    } as Record<string, string>,
    /** The group default's row names the zone it stands for (QA-43): «يسري الآن: الرياض». */
    effectiveZone: (name: string) => `يسري الآن: ${name}`,
    timezonePickerTitle: 'اختر المنطقة الزمنية',
    close: 'إغلاق',
    about: 'عن التطبيق',
    version: 'الإصدار',
    privacy: 'سياسة الخصوصية',
    /** Web, staff who record their own awrad (spec §7.4): back to the dashboard on the same site. */
    dashboard: 'لوحة الإشراف',
    support: 'الدعم: تواصل مع المشرف',
    /** QA-10: the in-app channel is the weekly review's support field. */
    supportHint: 'اكتب طلبك في المراجعة الأسبوعية',
    requestDeletion: 'طلب حذف حسابي',
    deletionPending: 'طلب الحذف قيد المعالجة',
    signOut: 'تسجيل الخروج',
    deleteTitle: 'طلب حذف الحساب',
    // QA-25: the admin (the sheikh) executes deletions (F-52), not the supervisor.
    deleteBody: 'سيُحذف حسابك وسجلّاتك نهائيًا بعد موافقة الشيخ خلال 30 يومًا',
    deleteAck: 'أفهم أن هذا لا يمكن التراجع عنه',
    deleteConfirm: 'أرسل طلب الحذف',
    deleteCancel: 'إلغاء',
    deleteFailed: 'تعذّر إرسال الطلب، تحقّق من الاتصال وأعد المحاولة.',
    deleteDone: 'استُلم طلبك وسيُنفَّذ خلال 30 يومًا',
    selected: 'المختار',
    done: 'تم',
  },
  errors: {
    missingEnv:
      'إعدادات الاتصال ناقصة: عيّن EXPO_PUBLIC_SUPABASE_URL وEXPO_PUBLIC_SUPABASE_ANON_KEY في ملف ‎.env',
    // RPC error codes (AGENTS.md §6) and anything unrecognised (usually no connection).
    FORBIDDEN: 'لا تملك صلاحية حفظ هذا السجلّ.',
    FUTURE_DATE: 'لا يمكن التسجيل ليوم لم يأتِ بعد.',
    DATE_OUT_OF_WINDOW: 'انتهت مهلة تعديل هذا اليوم، فلا يمكن حفظه.',
    INVALID_WEEK_START: 'بداية الأسبوع غير صحيحة.',
    FREQUENCY_MISMATCH: 'أحد الأوراد لا يتبع هذا السجلّ. حدّث الصفحة وحاول مرة أخرى.',
    INACTIVE_HABIT: 'تغيّرت قائمة الأوراد. حدّث الصفحة وحاول مرة أخرى.',
    INVALID_ITEM: 'تغيّرت بنود إحدى القوائم. حدّث الصفحة وحاول مرة أخرى.',
    INACTIVE_USER: 'حسابك غير مفعَّل، تواصل مع المشرف.',
    MISSING_ENTRY: 'بقي ورد بلا حالة. حدّد حالة كل ورد ثم احفظ.',
    // Raised only when the admin deletes a habit (dashboard); listed so every code has a message.
    HABIT_HAS_LOGS: 'تعذّر الحفظ، أعد المحاولة.',
    // QA-05: another tab or device saved this log after this screen loaded it.
    LOG_CHANGED: 'حُفظ هذا السجلّ من جهاز أو تبويب آخر بعد أن فتحته. أعد التحميل لترى آخر نسخة، ثم احفظ.',
    UNKNOWN: 'تعذّر الحفظ، تحقّق من الاتصال وأعد المحاولة.',
  },
} as const;

export const messages = { ar } as const;
export type Messages = typeof ar;
