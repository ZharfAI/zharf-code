/**
 * The welcome page's first band: the app's language. Both names are shown in their own script and
 * the band's title is in both languages, so it reads the same whichever one is on screen.
 * The choice is the same `language` client setting Settings -> General changes.
 */
import { textDirection } from "./zharfLocale";
import { Button } from "../components/ui/button";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";

const CHOICES = [
  { locale: "fa", name: "فارسی" },
  { locale: "en", name: "English" },
] as const;

export function ZharfLanguageSection() {
  const language = useClientSettings((settings) => settings.language);
  return (
    <section className="grid gap-x-10 border-b border-border/60 py-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
      <h2 className="flex items-center gap-2 text-sm leading-10 text-muted-foreground">
        <span lang="fa" dir="rtl">
          زبان
        </span>
        <span aria-hidden="true">·</span>
        <span lang="en" dir="ltr">
          Language
        </span>
      </h2>
      <div
        className="flex min-w-0 items-center gap-2"
        role="radiogroup"
        aria-label="زبان · Language"
      >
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
