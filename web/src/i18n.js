// ALL user-facing strings live here (ar-EG). No string literals in UI code. Medical wording must be approved by the physician.
// The caregiver is addressed by the word the family chose (settings -> "مين اللي بيتابعك"), default "بنتي":
// the app used to call her "ابني" everywhere, including on the emergency button.
const cgWord = () => { try { return JSON.parse(localStorage.getItem('cbm_ui') || '{}').cg || 'بنتي'; } catch { return 'بنتي'; } };
const num = n => Number(n).toLocaleString('ar-EG');
const cgIsF = () => cgWord() !== 'ابني';   // verb agreement for the two words we offer
// In body text the app speaks TO the mother, so the word takes her possessive: بنتي (my daughter, on the dialer) -> بنتك (your daughter).
const cgTo = () => (cgIsF() ? 'بنتك' : 'ابنك');
export const T = {
  appName: 'رعاية ماما',
  home: 'الرئيسية',
  dueNow: 'مواعيد الدوا دلوقتي',
  addMed: 'إضافة فيتامين أو دوا',
  logReading: 'تسجيل قياس (ضغط / سكر)',
  get emergency() { return `طوارئ / اتصل ب${cgWord()}`; },
  taken: 'خدت الدوا',
  skip: 'تخطي',
  alreadyTaken: 'انتي خدتي الدوا ده خلاص ✔',
  notTakenYet: 'لسه ما خدتيش الدوا ده النهاردة',
  get pendingReview() { return `بانتظار مراجعة ${cgWord()}`; },
  systolic: 'الضغط العالي (الأول)', diastolic: 'الضغط الواطي (التاني)', pulse: 'النبض',
  glucose: 'السكر (mg/dL)', fasting: 'صائم', afterMeal: 'بعد الأكل بساعتين', unknownCtx: 'مش عارفة',
  save: 'حفظ', back: 'رجوع', bp: 'ضغط', sugar: 'سكر',
  invalidReading: 'القراءة دي مش منطقية، اتأكدي من الرقم وجرّبي تاني',
  get sev() { const cg = cgWord(), v = cgIsF() ? 'هتتبلغ' : 'هيتبلغ';
    return { NORMAL: 'القراءة طبيعية', WARNING_HIGH: `القراءة عالية — ${cg} ${v}`, WARNING_LOW: `القراءة واطية — ${cg} ${v}`,
      CRITICAL_HIGH: `القراءة عالية جدًا — ${cg} ${v} فورًا`, CRITICAL_LOW: `القراءة واطية جدًا — ${cg} ${v} فورًا` }; },
  sevShort: { NORMAL: 'طبيعي', WARNING_HIGH: 'عالي', CRITICAL_HIGH: 'عالي جدًا', CRITICAL_LOW: 'واطي جدًا' },
  get callSon() { return `اتصل ب${cgWord()}`; },
  savedOk: 'تم الحفظ ✓', doseOk: 'تم تسجيل الدواء ✓', get medAdded() { return `تمت الإضافة، ${cgTo()} ${cgIsF() ? 'هتراجعها' : 'هيراجعها'}`; },
  confirmReading: 'الرقم ده عالي أو واطي قوي. هل الرقم صح؟', confirmYes: 'أيوه، الرقم صح', confirmAgain: 'لأ، هقيس تاني',
  rejectedTitle: 'تسجيلات ما اتقبلتش', noRejected: 'مفيش حاجة', clear: 'مسح', editSchedule: 'تعديل الميعاد', graceMin: 'مهلة (دقايق)', days: 'الأيام',
  dayNames: ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'], byPart: 'الالتزام حسب وقت اليوم',
  parts: { morning: 'صباحًا', afternoon: 'ظهرًا', evening: 'مساءً', night: 'ليلًا' }, bpChart: 'ضغط الدم', sugarChart: 'السكر', systolic2: 'الكبير', diastolic2: 'الصغير', noData: 'مفيش بيانات كفاية',
  trajNote: 'مقارنة تقريبية بين آخر ١٤ يوم والـ ١٤ يوم قبلهم. مش نصيحة طبية.', range: 'المدة', daysN: n => `${num(n)} ${n >= 3 && n <= 10 ? 'أيام' : 'يوم'}`, num,
  cgWho: 'مين اللي بيتابعك',
  diag: 'حالة التطبيق', readings: 'القياسات', lastReadings: 'آخر القياسات', showReading: 'شوف القياس', cgMarkTaken: 'ماما خدت الدوا', diagOutbox: 'تسجيلات مستنية الإرسال', diagRejected: 'تسجيلات ما اتقبلتش', diagLastSync: 'آخر مزامنة', diagServer: 'السيرفر', diagPush: 'تذكيرات الدوا',
  // Which build this phone is running, and the one way out of a stale service-worker shell (ADR-013).
  diagBuild: 'نسخة التطبيق', diagBuilt: 'وقت البناء', buildDev: 'نسخة تطوير', diagRefresh: 'إعادة الفحص',
  updateApp: 'تحديث التطبيق',
  updateAppHint: 'بينزّل نسخة جديدة من التطبيق على التليفون ده. مش بيمسح قياساتك ولا أدويتك ولا صورك.',
  updateOffline: 'التحديث محتاج نت. جرّبي تاني لما النت يرجع.',
  diagRole: 'الدور', diagThr: 'الحدود الطبية', ok: 'شغال', down: 'مش متصل', never: 'لسه', thrReviewed: 'اتراجعت من دكتور', thrUnreviewed: 'افتراضية، لسه ما اتراجعتش',
  pushOn: 'شغالة', pushOff: 'مش شغالة', pushNA: 'مش مدعومة', agoMin: n => `من ${n} دقيقة`, agoHr: n => `من ${n} ساعة`, agoDay: n => `من ${n} يوم`, justNow: 'دلوقتي', retry: 'تحديث',
  drugHint: 'اقتراحات من قاعدة بيانات عامة. اتأكد من العلبة.', drugUnavailable: 'البحث مش متاح دلوقتي (السيرفر أوفلاين). تقدر تكتب الاسم بإيدك.',
  altBtn: 'نفس المادة الفعالة', altTitle: 'أسماء تانية بنفس المادة الفعالة',
  altWarn: 'ده مش بديل موصوف. الأسماء دي بنفس المادة الفعالة والتركيز حسب اسم المنتج بس. اسأل الصيدلي أو الدكتور قبل أي تغيير.',
  get sosSent() { return `وصل التنبيه ل${cgWord()}`; },
  get sendAlert() { return `ابعت تنبيه ل${cgWord()}`; },
  get noMeds() { return `مفيش أدوية متسجلة. ${cgTo()} ${cgIsF() ? 'هتضيفها' : 'هيضيفها'}.`; },
  offline: 'مفيش إنترنت — هيتبعت لما النت يرجع',
  alerts: 'التنبيهات', medsAndSchedules: 'الأدوية والمواعيد', doctorSummary: 'ملخص للدكتور', print: 'طباعة',
  approve: 'موافقة', reject: 'رفض', ack: 'تم الاطلاع', addSchedule: 'إضافة ميعاد', stock: 'المخزون', newMed: 'إضافة دواء جديد',
  // The red tile dials her daughter (ADR-010); the SOS beside it is its own action. The number is a setting,
  // shipped as a default in config.json, so she never has to type it.
  cgPhone: 'رقم الطوارئ (رقم بنتك)', cgPhoneHint: 'الزرار الأحمر بيتصل بالرقم ده. لازم يتكتب، وإلا الزرار مش هيتصل بحد.',
  cgPhoneReset: 'رجّع الرقم الأصلي', cgPhoneResetDone: 'رجعنا للرقم الأصلي', cgPhoneMissing: 'اكتبي رقمك في الإعدادات',
  // No number, no call. Said on the home screen, not just in Settings, because an emergency is the worst time to
  // discover the button has nowhere to dial.
  cgPhoneMissingTitle: 'رقم الطوارئ مش متظبط',
  cgPhoneMissingBody: 'الزرار الأحمر مش هيعرف يتصل بحد غير لما الرقم يتكتب في الإعدادات.',
  cgPhoneGo: 'افتحي الإعدادات',
  // Photos on a reading or a medication (ADR-011). They stay on this phone: nothing here is uploaded, and no
  // number or drug name is ever read out of a picture.
  photoReading: 'صوّر العدّاد (اختياري)', photoMed: 'صوّر العلبة (اختياري)',
  photoTake: 'صوّر', photoFromLibrary: 'من الصور', photoRetake: 'صوّر تاني', photoRemove: 'امسح الصورة', photoAlt: 'صورة',
  photoStaysLocal: 'الصورة بتتخزن على التليفون بس. مش بتتبعت للسيرفر ولا لأي حد، ومفيش حاجة بتتقري منها.',
  photoNotSaved: 'القياس اتسجل، بس الصورة ما اتخزنتش', close: 'اقفل',
  // The camera on the home screen, beside «تسجيل قياس»: same reading, photo first (ADR-015).
  photoTile: 'صوّر القياس',
  // A box left empty is named, instead of calling the whole reading impossible (ADR-015).
  missingField: { sys: 'اكتبي الضغط العالي الأول', dia: 'اكتبي الضغط الواطي الأول', glu: 'اكتبي السكر الأول' },
  // The morning line (docs/DECISIONS.md ADR-009). The line itself is in shared/greetings.json, not here: the
  // server sends the same words, so the bank has to be readable from both languages.
  greetTitle: 'رسالة الصبح',
  greetNote: 'سطر صغير من بنتك كل صبح. مش سؤال، ومش مطلوب منك حاجة.',
  greetYes: 'عايزاها', greetNo: 'مش عايزاها',
  enablePush: 'تفعيل تذكيرات الدوا', pushOk: 'تم تفعيل التذكيرات', pushFail: 'مش قادر أفعّل التذكيرات على التليفون ده',
  // The alarm. It rings only for a dose that is due and not logged; stopping the sound never records anything.
  alarmTitle: 'ميعاد الدوا', alarmHint: 'خدي الدوا دلوقتي وسجّليه', alarmDismiss: 'اسكت دلوقتي',
  alarmDismissed: 'التنبيه اتقفل. الجرعة لسه ما اتسجلتش.',
  notifAskTitle: 'تنبيه بصوت في ميعاد الدوا',
  notifAskBody: 'محتاجة إذن التنبيهات عشان التطبيق يصوّت في ميعاد الدوا. الإذن للتليفون ده بس، مش بيتبعت لحد.',
  notifAskYes: 'أيوه، اسمحي بالتنبيهات', notifAskNo: 'مش دلوقتي', notifOn: 'التنبيهات اتفعّلت ✓',
  notifDenied: 'التنبيهات مقفولة من إعدادات المتصفح. تقدري تفتحيها من هناك في أي وقت.',
  notifIosInstall: 'على الآيفون التنبيه برّه التطبيق بيشتغل بس لو رعاية ماما متضافة على الشاشة الرئيسية (iOS 16.4 أو أحدث).',
  notifUnsupported: 'المتصفح ده مش بيدعم تنبيهات الويب. التنبيه الصوتي هيشتغل والتطبيق مفتوح.',
  diagAlarm: 'التنبيه الصوتي', alarmReady: 'جاهز', alarmNeedsTap: 'محتاج لمسة واحدة',
  listen: 'اسمعي', chooseContext: 'اختاري وقت القياس', get rejectedNote() { return `في تسجيلات السيرفر ما قبلهاش — راجعي ${cgTo()}`; },
  signoffWarn: 'تنبيه: حدود الإنذار لم يراجعها الطبيب بعد', noAlerts: 'لا توجد تنبيهات جديدة', loadFail: 'تعذر الاتصال بالسيرفر',
  adherence: 'الالتزام بالدوا', avgBP: 'متوسط الضغط', avgSugar: 'متوسط السكر', prescribed: 'أدوية بروشتة الدكتور',
  otc: 'فيتامينات وأدوية أضافتها ماما', discontinued: 'أدوية متوقفة', last30: 'آخر 30 يوم', trend: 'الاتجاه',
  IMPROVING: 'بيتحسن', STABLE: 'ثابت', WORSENING: 'بيسوء', INSUFFICIENT_DATA: 'بيانات غير كافية', time: 'الميعاد (24 ساعة)',
  disable: 'إيقاف', enable: 'تشغيل', disabledLabel: 'موقوف',
  appearance: 'المظهر', theme: 'الألوان', accent: 'لون التطبيق', textSize: 'حجم الخط', momName: 'اسم الأم (للترحيب)',
  nextDose: 'الدوا الجاي', overdueDose: 'فات ميعاده', todayDoses: 'أدوية النهاردة', allDone: 'ما شاء الله! خلصتي كل أدوية النهاردة',
  allDoneSub: 'برافو عليكي 💚', noDosesToday: 'مفيش أدوية متسجلة النهاردة', emptyTitle: 'لسه مفيش أدوية', get emptyHint() { return `${cgTo()} ${cgIsF() ? 'هتضيف' : 'هيضيف'} أدويتك وهتظهر هنا. تقدري كمان تضيفي فيتامين بنفسك.`; },
  takeNow: 'خدت الدوا',
  takeLate: 'خدته دلوقتي', slotTaken: 'خدتي الدوا ده خلاص ✔', slotMissed: 'فات ميعاده — لسه ما خدتيهوش',
  slotSkipped: 'انتي قلتِ مش هتاخديه', skipConfirm: 'متأكدة إنك مش هتاخدي الجرعة دي؟',
  skipYes: 'أيوه، مش هاخدها', skipNo: 'لأ، رجّعيني', notYet: 'لسه ميعاده ما جاش',
  notSaved: 'القراءة مش محفوظة — جرّبي تاني', get sosFailed() { return `التنبيه ما اتوصلش — اتصل ب${cgWord()} دلوقتي`; },
  // the same failure when there is no number to call: never tell her to dial a number the app does not have
  sosFailedNoNumber: 'التنبيه ما اتوصلش — جرّبي تاني، أو اطلبي من حد جنبك يساعدك', previewText: 'ده شكل الكلام بالحجم ده',
  setup: 'الإعدادات', serverUrl: 'عنوان السيرفر', token: 'رمز الدخول',
  // The voice assistant (docs/DECISIONS.md ADR-014). It hears, it reads back what is logged, and it never advises.
  // The recording leaves the phone and goes to the family's own server, and the screen says so before the first tap.
  voice: 'اسأل بصوتك', voiceTileSub: 'الدوا الجاي، آخر قياس',
  voiceIntro: 'تقدري تقولي: «الدوا الجاي امتى؟» أو «آخر قياس كام؟»',
  voiceWhatLeaves: 'بنسجل ٨ ثواني بس. التسجيل بيروح لسيرفر البيت بتاعنا عشان يتحوّل لكلام، وبيتمسح بعدها على طول. مش بيروح لأي حد تاني ومش بيتخزن.',
  voiceConsentYes: 'موافقة، يلا نتكلم', voiceConsentNo: 'مش دلوقتي',
  voiceStart: 'اتكلمي', voiceStop: 'خلاص كفاية', voiceListening: 'بسمعك…', voiceThinking: 'لحظة واحدة…',
  voiceYouSaid: 'اللي سمعته', voiceAnswer: 'الرد', voiceAgain: 'اسمعي الرد تاني', voiceAskAgain: 'اسألي تاني',
  voiceMicNote: 'التليفون هيسألك تسمحي بالميكروفون. السؤال ده بييجي كل مرة تفتحي التطبيق، وده طبيعي.',
  voiceNoMic: 'مش قادرة أفتح الميكروفون. اقفلي التطبيق وافتحيه تاني وجرّبي، أو اكتبي سؤالك تحت.',
  voiceUnsupported: 'التليفون ده مش بيسجل صوت من المتصفح.',
  voiceOffServer: 'المساعد الصوتي مش متفعّل على السيرفر دلوقتي. باقي التطبيق شغال عادي.',
  voiceOffline: 'المساعد الصوتي محتاج نت. باقي التطبيق شغال من غيره عادي.',
  voiceShort: 'ما سمعتش كلام. جرّبي تاني وقولي جملة قصيرة.',
  voiceFailed: 'مش قادرة أوصل للسيرفر. جرّبي تاني بعد شوية.',
  voiceType: 'أو اكتبي سؤالك هنا', voiceSend: 'ابعت',
  voiceNoAdviceNote: 'المساعد مبيقولش نصايح طبية ولا جرعات. لو سألتيه عن دوا، هيقولك تسألي الدكتور.',
};
