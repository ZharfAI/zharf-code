/**
 * The welcome page's first band: the app's language. Each language is named in its own script and
 * the band's title is in both, so it reads the same whichever one is on screen; these words are
 * never translated. The choice is the same `language` client setting Settings -> General changes.
 */
import { useEffect } from "react";

import { textDirection } from "./zharfLocale";
import { Button } from "../components/ui/button";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";

const TITLE = { fa: "زبان", en: "Language" } as const;
const CHOICES = [
  { locale: "fa", name: "فارسی" },
  { locale: "en", name: "English" },
] as const;
const GROUP_LABEL = `${TITLE.fa} · ${TITLE.en}`;
/** Set once the computer's language has been considered, so choosing English later sticks. */
let systemLanguageApplied = false;

export function ZharfLanguageSection() {
  const language = useClientSettings((settings) => settings.language);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- first run only: copies the computer's language (navigator.languages, outside React) into the saved setting once, so a Persian system opens the welcome page in Persian
  useEffect(() => {
    if (systemLanguageApplied) return;
    systemLanguageApplied = true;
    if (language === "en" && /^fa\b/i.test(navigator.languages?.[0] ?? navigator.language ?? "")) {
      void updateClientSettings({ language: "fa" });
    }
  }, [language]);
  return (
    <section className="grid gap-x-10 border-b border-border/60 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
      <h2 className="flex items-center gap-2 text-sm leading-10 text-muted-foreground">
        <span lang="fa" dir="rtl">
          {TITLE.fa}
        </span>
        <span aria-hidden="true">·</span>
        <span lang="en" dir="ltr">
          {TITLE.en}
        </span>
      </h2>
      <div className="flex min-w-0 items-center gap-2" role="radiogroup" aria-label={GROUP_LABEL}>
        {CHOICES.map((choice) => {
          const selected = language === choice.locale;
          return (
            <Button
              key={choice.locale}
              role="radio"
              aria-checked={selected}
              variant={selected ? "default" : "outline"}
              lang={choice.locale}
              dir={textDirection(choice.locale)}
              onClick={() => void updateClientSettings({ language: choice.locale })}
            >
              {choice.name}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
