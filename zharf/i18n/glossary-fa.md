# Persian glossary for Zharf Code

One Persian name per thing, everywhere in the app (`apps/web/src/i18n/translations/fa.json`, the
desktop catalog, and any Persian text the fork writes). Agreed with the owner on 2026-11-29; the
bold rows are the owner's own choices. Change a row only with the owner, then re-check every string
that uses it.

| English | Persian | Notes |
|---|---|---|
| **agent** | **ایجنت** | plural ایجنت‌ها |
| **subagent** | **ساب‌ایجنت** | with a half-space |
| thread | گفتگو | a conversation with an agent; "side chat" = گفتگوی جانبی |
| chat | گفتگو | the same word as thread |
| provider | ارائه‌دهنده | Claude, Codex, … as runtimes |
| instance | نمونه | one configured agent, e.g. one Claude account |
| model | مدل | |
| environment | محیط | where agents run (a computer, a remote host) |
| host | میزبان | |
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
| issue / label / maintainer / fork | ایشو / برچسب / نگهدارنده / فورک | |
| workflow (GitHub Actions) / secrets | ورک‌فلو / سکرت‌ها | |
| CI check(s) | چک / چک‌ها | "Checking…" is «در حال بررسی…» |
| auto-merge / squash / revert / clone | مرج خودکار / اسکواش / برگرداندن / کلون | fast-forward stays Latin |
| conflict | تداخل | |
| base branch / draft | برنچ پایه / پیش‌نویس | Ready for review = آماده‌ی بازبینی |
| Changes requested / Review required / Approved | نیاز به تغییر / نیاز به بازبینی / تأییدشده | Passing / Failing = موفق / ناموفق |
| stacked PR / stack | پول ریکوئست پشته‌ای / پشته | "Stacked on X" = «بر پایه‌ی X» |
| source control | کنترل نسخه | Settings section «کنترل نسخه و ایشوها» |
| send | ارسال | the composer's Send button |
| command palette | پالت دستورها | |
| URL / paste / refresh | آدرس / جای‌گذاری / تازه‌سازی | update stays به‌روزرسانی |
| tab / client / desktop app | تب / کلاینت / نسخه‌ی دسکتاپ | |
| clipboard / media / character | کلیپ‌بورد / رسانه / کاراکتر | |
| screenshot / recording / annotation | اسکرین‌شات / ضبط / یادداشت | |
| cache / cookies | کش / کوکی‌ها | Hard reload = بارگذاری دوباره بدون کش |
| timeline / activity / reference (#123) | خط زمانی / فعالیت / شناسه | |
| right panel | پنل کناری | no direction: the layout mirrors |

Inline confirmations are short questions: «مرج شود؟»، «بسته شود؟».

Never translated: product and company names (Zharf Code, Claude, Claude Code, Codex, OpenAI,
Anthropic, GitHub, Git, MCP), file names, commands, keyboard keys, and every `{placeholder}`.
