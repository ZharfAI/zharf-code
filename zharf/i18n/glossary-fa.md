# Persian glossary for Zharf Code

One Persian name per thing, everywhere in the app (`apps/web/src/i18n/translations/fa.json`, the
desktop catalog, and any Persian text the fork writes). Agreed with the owner on 2026-11-29; the
bold rows are the owner's own choices. Change a row only with the owner, then re-check every string
that uses it.

| English | Persian | Notes |
|---|---|---|
| **agent** | **ایجنت** | plural ایجنت‌ها |
| **subagent** | **ساب‌ایجنت** | with a half-space |
| thread | گفت‌وگو | a conversation with an agent; "side chat" = گفت‌وگوی جانبی; spelled like جست‌وجو |
| chat | گفت‌وگو | the same word as thread |
| provider | ارائه‌دهنده | Claude, Codex, … as runtimes |
| instance | نمونه | one configured agent, e.g. one Claude account |
| model | مدل | |
| environment | محیط | where agents run (a computer, a remote host) |
| host | میزبان (code host) / سیستم راه دور (a remote machine) | «میزبان» only for GitHub, GitLab and the like |
| device | دستگاه | |
| machine | سیستم | |
| this computer | این کامپیوتر | never «رایانه» |
| project | پروژه | |
| workspace | فضای کار | |
| **session** | **سشن** | |
| turn | نوبت | one request and the agent's reply |
| plan (billing) | پلن | |
| plan (an agent's plan of work) | برنامه‌ی کار | plan mode = حالت برنامه‌ریزی |
| **task** | **تسک** | background task = تسک پس‌زمینه |
| review | بازبینی | |
| approve / approval | تأیید کردن / تأیید | |
| **repository** | **ریپو** | |
| **branch** | **برنچ** | |
| commit | کامیت | |
| diff | تغییرات | |
| **merge** | **مرج** | |
| pull request | پول ریکوئست | PR may stay "PR" where space is tight |
| worktree | worktree | in Latin script |
| checkout, rebase, push, pull | چک‌اوت، ریبیس، پوش، پول | git commands themselves stay in Latin (`git push`) |
| checkpoint | نقطه‌ی بازگشت | |
| terminal | ترمینال | |
| prompt | پرامپت | |
| composer | کادر پیام | |
| sidebar | نوار کناری | |
| **skill** | **اسکیل** | |
| tool | ابزار | |
| hook | هوک | |
| pairing / pairing code | اتصال / کد اتصال | |
| tunnel | تونل | |
| usage / limit / credits | مصرف / سقف مصرف / اعتبار | |
| settings | تنظیمات | |
| sign in / account | ورود / حساب | |
| update / install | به‌روزرسانی / نصب | |
| file / folder | فایل / پوشه | |
| browser / preview | مرورگر / پیش‌نمایش | |
| archive / pin | بایگانی / سنجاق کردن | |

## Terms settled while translating (follow these too)

| English | Persian | Notes |
|---|---|---|
| merge request / change request | مرج ریکوئست / درخواست تغییر | PR and MR stay Latin where short |
| PR review conversation | بحث | keeps it apart from agent threads (گفتگو) on the same screens |
| comment / reviewer / review guide | کامنت / بازبین / راهنمای بازبینی | |
| issue / label / maintainer / fork | ایشو / برچسب / مسئول ریپو / فورک | «نگهدارنده» reads as a preservative |
| workflow (GitHub Actions) / secrets | ورک‌فلو / سکرت‌ها | |
| CI check(s) | چک / چک‌ها | "Checking…" is «در حال بررسی…» |
| auto-merge / squash / revert / clone | مرج خودکار / اسکواش / برگرداندن / کلون | fast-forward stays Latin |
| conflict | تداخل | |
| base branch / draft | برنچ پایه / پیش‌نویس | Ready for review = آماده‌ی بازبینی |
| Changes requested / Review required / Approved | نیاز به تغییر / نیاز به بازبینی / تأییدشده | Passing / Failing = موفق / ناموفق |
| stacked PRs / stack | استک پول ریکوئست‌ها / استک | «پشته» reads as the call stack; "Stacked on X" = «بر پایه‌ی X» |
| source control | کنترل نسخه | Settings section «کنترل نسخه و ایشوها» |
| send | ارسال | the composer's Send button |
| command palette | پالت دستورها | |
| URL / paste / refresh | آدرس / جای‌گذاری / تازه‌سازی | update stays به‌روزرسانی |
| tab / client / desktop app | تب / کلاینت / نسخه‌ی دسکتاپ | |
| clipboard / character | کلیپ‌بورد / کاراکتر | media: see the row below |
| screenshot / recording / annotation | اسکرین‌شات / ضبط / یادداشت | |
| cache / cookies | کش / کوکی‌ها | Hard reload = بارگذاری دوباره بدون کش |
| timeline / activity / reference (#123) | خط زمانی / فعالیت / شناسه | |
| right panel | پنل کناری | no direction: the layout mirrors |
| link / unlink | لینک کردن / حذف لینک | environments, issues, pull requests; never وصل (= connect) or اتصال (= pair) |
| connect | وصل کردن / وصل شدن | not «متصل» |
| restart | راه‌اندازی دوباره | button; in a sentence «… را ببندید و دوباره باز کنید» is fine |
| refresh failed | به‌روز نشد | the button is تازه‌سازی |
| system browser | مرورگر پیش‌فرض | |
| recently used | اخیر | |
| permission modes | «با نظارت»، «پذیرش خودکار ویرایش‌ها»، «خودکار»، «دسترسی کامل» | Auto mode = حالت خودکار |
| Settings sections | «قابلیت‌های آزمایشی» (Labs)، «اتصال‌ها» (Connections)، «اشتراک‌گذاری و دسترسی» (Sharing & access)، «کنترل نسخه و ایشوها» | |
| linked environments | محیط‌های لینک‌شده | |
| steer / queue / queued message | هدایت / صف / پیام در صف | |
| context (model) / compact | کانتکست / فشرده‌سازی | |
| fetch / submodule / logs | فچ / ساب‌ماژول / لاگ | |
| credential | کلید | «کلید اتصال»، «کلید راه‌اندازی» (bootstrap credential); not «اعتبارنامه» (bookish) |
| scheduled task / webhook | تسک زمان‌بندی‌شده / وب‌هوک | |
| delegate, assign / interrupt | واگذار کردن / قطع کردن | |
| attachment / theme / preferences | پیوست / تم / ترجیحات | |
| operating system | سیستم‌عامل | |
| upload / load | آپلود / بارگذاری | «بارگذاری» alone was read as both |
| media (attached) | فایل | «رسانه» reads as news media; an image alone is «تصویر» |
| trust (a link, a host) | اعتماد | not «اطمینان» |
| turn | نوبت | for a counted exchange; "stop the current turn" = «توقف کار فعلی ایجنت» |
| settle / settled / un-settle / auto-settle | تمام کردن گفت‌وگو / تمام‌شده / فعال کردن دوباره‌ی گفت‌وگو / تمام کردن خودکار | not «اتمام» (bookish); sidebar group «تمام‌شده‌ها» |
| snooze / snoozed / wake | تعویق / به تعویق افتاده / پایان تعویق | |
| inbox | صندوق ورودی | |
| ref (git) | ref | in Latin; plural «ref‌ها» |
| remote (git) / remote branch | ریموت / برنچ ریموت | "origin" stays Latin; a remote machine is سیستم راه دور |
| tracked / untracked / ignored files | ردیابی‌شده / ردیابی‌نشده / نادیده‌گرفته‌شده | uncommitted = کامیت‌نشده |
| git stash / stashed prompts | استش / پرامپت‌های کنارگذاشته | two different features |
| patch / backend / relay | پچ / بک‌اند / رله | |
| project action / Actions (palette group) | اکشن / عملیات | Settings section for project actions = «اکشن‌ها» |
| update track / relaunch / About | کانال به‌روزرسانی / اجرای دوباره / درباره | release notes = یادداشت‌های انتشار |
| undo / Done (button) / Dismiss / Try again (button) | واگرد / تمام / بستن / تلاش دوباره | "Done" as a status = انجام شد |
| Back (leave a step) / Back (browser) / Forward (browser) | بازگشت / عقب / جلو | port forwarding = فوروارد |
| expand / collapse / Toggle X | باز کردن / جمع کردن / باز و بسته کردن X | |
| keybinding / shortcut | میان‌بر صفحه‌کلید / میان‌بر | |
| editor / integrated browser | ویرایشگر / مرورگر داخلی | |
| Fast / Standard / Ultrafast (speed) / Effort | سریع / عادی / فوق‌سریع / سطح استدلال | |
| parent thread / child thread | گفت‌وگوی اصلی / گفت‌وگوی فرعی | |
| guest / guest link / favorites | مهمان / لینک مهمان / علاقه‌مندی‌ها | |
| template / tool call / rate limit | قالب / فراخوانی ابزار / سقف تعداد درخواست | |
| sign-in code / one-time pairing token | کد ورود / توکن اتصال یک‌بارمصرف | |
| voice input / transcription | ورودی صوتی / تبدیل صدا به متن | |
| Settings labels quoted elsewhere | «محیط‌ها» (Environments)، «صدا» (Voice)، «ساخت لینک» (Create link)، «کلاینت‌های مجاز» (Authorized clients)، «انتشار ریپو» (Publish repository)، «خانه» (Home) | |
| "Provider" meaning GitHub/GitLab | میزبان | agent runtimes stay ارائه‌دهنده |
| Stable / Nightly (update tracks) | پایدار / شبانه | the track-switch "Review" button = بازبینی |
| integration / Integrations | یکپارچه‌سازی / یکپارچه‌سازی‌ها | not «اتصال», which is pairing |
| endpoint / bearer | endpoint / bearer | in Latin |
| upstream (git) / detached HEAD | ریموت / «HEAD روی هیچ برنچی نیست» | default branch = برنچ پیش‌فرض |
| child task / delegated task / goal / token budget | تسک فرعی / تسک واگذارشده / هدف / سقف توکن | |
| simulator / snapshot / hover / drag | شبیه‌ساز / اسنپ‌شات / هاور / کشیدن و رها کردن | browser dialog = دیالوگ |
| durations and sizes | «{count} ثانیه / دقیقه / ساعت / روز»، «مگابایت / کیلوبایت» | quantities in sentences take Persian digits; HTTP codes and versions stay Latin |
| issue tracker / tracker | ایشو ترکر / ایشو ترکرها | never «ترکر» alone |
| assignee / assigned to me | واگذارشده به / واگذارشده به من | change assignees = تغییر واگذاری |
| mention / mentioning me | منشن / مرا منشن کرده‌اند | |
| sheet / spreadsheet / cell | شیت / فایل صفحه‌گسترده / سلول | |
| notebook (Jupyter) / slide / chapter | نوت‌بوک / اسلاید / فصل | |
| file viewer / decode / parse / render | نمایشگر فایل / دیکود / پارس / رندر | |
| index / markup / metadata / font | ایندکس / مارک‌آپ / متادیتا / فونت | |
| Show source (Markdown, HTML) / Show source (CSV) | نمایش کد … / نمایش متن خام | |
| owner (of a shared thread) | صاحب گفت‌وگو | |
| word wrap / fit width | شکستن خط‌ها / متناسب با عرض | |
| archive (a file) | فایل فشرده | threads use بایگانی |

Inline confirmations are short questions: «مرج شود؟»، «بسته شود؟».

## Writing rules from the first readers

- Write long explanations from their meaning, not from the English sentence: no English imagery
  ("a tour of the changes with stops"), no office words (ارائه می‌دهد، به کار می‌رود، مجاز می‌داند،
  جهت). After the first pass, reread every entry longer than about twelve words on its own and
  rewrite any that follows the English word order.
- A failed action is «… نشد» only when it cannot read as a state; otherwise «… انجام نشد»
  («تأیید ورک‌فلوها انجام نشد», not «ورک‌فلوها تأیید نشد»).
- Ezafe after a loanword ending in a vowel takes «ی»: «ریپوی {repository}».
- No English-style comma before «و» or «یا».
- Agent tool rows have no subject on screen: the agent is the implied subject, in the past
  («{count} ایشو را خواند»، «سعی کرد … را بخواند»); an ongoing state in the present («زیر نظر دارد»).
- In Persian settings paths «→» becomes «←»; macOS names stay in Latin with their own arrow.
- No ezafe chains of three or more nouns («بستن پیام آماده بودن ارائه‌دهنده‌ی X»): break them into
  a clause or quote the label («بستن پیام «X آماده است»»).
- When a program is what runs, say so intransitively: «Zharf Code با نسخه‌ی Intel اجرا می‌شود», not
  «Zharf Code نسخه‌ی Intel را اجرا می‌کند».
- «پشتیبانی» takes «از»; check every verb's preposition.

Never translated: product and company names (Zharf Code, Claude, Claude Code, Codex, OpenAI,
Anthropic, GitHub, Git, MCP), file names, commands, keyboard keys, and every `{placeholder}`.
