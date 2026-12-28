import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ZharfTopUpOffer,
  ZharfTopUpPayment,
  ZharfTopUpStarted,
} from "@t3tools/contracts/zharf";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Spinner } from "../components/ui/spinner";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { ensureLocalApi } from "../localApi";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { topUpChoice, wholeAmount } from "./zharfTopUpAmount";

const CHECK_PAYMENT_MS = 4_000;
/** A browser may block the new window; the dialog then still has the button that opens the page. */
const openPage = (url: string) =>
  void ensureLocalApi()
    .shell.openExternal(url)
    .catch(() => undefined);

type Step =
  | { readonly step: "loading" }
  | { readonly step: "choose"; readonly offer: ZharfTopUpOffer }
  | { readonly step: "paying"; readonly started: ZharfTopUpStarted }
  | { readonly step: "ended"; readonly payment: ZharfTopUpPayment }
  | { readonly step: "refused"; readonly detail: string | null };

/**
 * «افزایش اعتبار» without leaving the app: choose an amount, pay at the bank in the browser, see it
 * arrive. A key made by hand cannot start a payment (its holder may not be the account's owner), so
 * it opens the wallet page.
 */
export function ZharfTopUpButton({
  environmentId,
  instanceId,
  platform,
  byHandMadeKey,
  className,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly platform: string;
  readonly byHandMadeKey: boolean;
  readonly className?: string;
}) {
  const gt = useGT();
  const numbers = new Intl.NumberFormat(useFormattingLocale(), { maximumFractionDigits: 2 });
  const readOffer = useAtomCommand(serverEnvironment.zharfTopUpOffer, { reportFailure: false });
  const startPayment = useAtomCommand(serverEnvironment.zharfTopUpStart, { reportFailure: false });
  const readPayment = useAtomCommand(serverEnvironment.zharfTopUpStatus, { reportFailure: false });
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const walletPage = `${platform}/wallet`;
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ step: "loading" });
  const [chosen, setChosen] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = async () => {
    setStep({ step: "loading" });
    setProblem(null);
    const result = await readOffer({ environmentId, input: { instanceId } });
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setStep({ step: "refused", detail: cause instanceof Error ? cause.message : null });
      return;
    }
    const offer = result.value;
    setChosen((offer.amounts[1] ?? offer.amounts[0])?.zharf ?? null);
    setTyped("");
    setStep(offer.open ? { step: "choose", offer } : { step: "refused", detail: null });
  };
  const paymentId = step.step === "paying" ? step.started.payment.id : null;
  const checkPayment = useEffectEvent(async (id: string) => {
    const result = await readPayment({ environmentId, input: { instanceId, paymentId: id } });
    // A lost connection is not an answer: asked again at the next turn.
    if (result._tag === "Success" && result.value.state !== "open") {
      setStep((current) =>
        current.step === "paying" && current.started.payment.id === id
          ? { step: "ended", payment: result.value }
          : current,
      );
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps in step with the payment at the bank
  useEffect(() => {
    if (!open || paymentId === null) return;
    const timer = setInterval(() => void checkPayment(paymentId), CHECK_PAYMENT_MS);
    return () => clearInterval(timer);
  }, [open, paymentId]);

  const offer = step.step === "choose" ? step.offer : null;
  const choice = offer
    ? topUpChoice(offer, typed.trim() === "" ? chosen : wholeAmount(typed))
    : null;

  const pay = async () => {
    if (choice === null) return;
    setStarting(true);
    setProblem(null);
    const result = await startPayment({
      environmentId,
      input: { instanceId, zharf: choice.zharf, bonus: choice.bonusZharf > 0 },
    });
    setStarting(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setProblem(
        cause instanceof Error ? cause.message : gt`The payment did not start. Try again.`,
      );
      return;
    }
    setStep({ step: "paying", started: result.value });
    openPage(result.value.payUrl);
  };

  const begin = () => {
    if (!canManage || byHandMadeKey) {
      openPage(walletPage);
      return;
    }
    setOpen(true);
    // A payment still open at the bank is what the user comes back to.
    if (step.step !== "paying") void load();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="xs" variant="ghost" {...(className ? { className } : {})} onClick={begin}>
        {gt({ context: "button, adds credit to a Zharf wallet" })`Top up`}
      </Button>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Top up your wallet</T>
          </DialogTitle>
          {step.step === "ended" ? null : (
            <DialogDescription>
              {step.step === "paying" ? (
                <T>Finish the payment in your browser. The result shows here by itself.</T>
              ) : (
                <T>You pay with your bank card, on the bank's own page in your browser.</T>
              )}
            </DialogDescription>
          )}
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3 text-sm">
            {step.step === "loading" ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                <Spinner className="size-4" />
                <T>Reading the prices...</T>
              </span>
            ) : null}
            {step.step === "refused" ? (
              <p role="alert">{step.detail ?? gt`Paying at the bank is closed right now.`}</p>
            ) : null}
            {offer ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {offer.amounts.map((amount) => (
                    <button
                      key={amount.zharf}
                      type="button"
                      aria-pressed={typed.trim() === "" && chosen === amount.zharf}
                      className="flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-start outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:border-primary aria-pressed:bg-accent"
                      onClick={() => {
                        setTyped("");
                        setChosen(amount.zharf);
                      }}
                    >
                      <span className="font-medium">
                        {gt`${{ offered: numbers.format(amount.zharf) }} ZHARF`}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {gt`${{ price: numbers.format(amount.totalToman) }} Toman`}
                      </span>
                      {amount.bonusZharf > 0 ? (
                        <span className="text-xs text-success-foreground">
                          {gt`+${{ bonus: numbers.format(amount.bonusZharf) }} ZHARF as a gift`}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
                <label className="flex flex-col gap-1.5">
                  <span className="text-xs text-muted-foreground">
                    {gt`Another amount, from ${{ min: numbers.format(offer.minZharf) }} to ${{ max: numbers.format(offer.maxZharf) }} ZHARF`}
                  </span>
                  <Input
                    inputMode="numeric"
                    value={typed}
                    aria-invalid={typed.trim() !== "" && choice === null}
                    onChange={(event) => setTyped(event.target.value)}
                  />
                </label>
                {problem ? (
                  <p role="alert" className="text-xs text-destructive-foreground">
                    {problem}
                  </p>
                ) : null}
              </>
            ) : null}
            {step.step === "paying" ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                <Spinner className="size-4" />
                <T>Waiting for the bank...</T>
              </span>
            ) : null}
            {step.step === "ended" ? (
              <p role="status">
                {step.payment.state === "paid"
                  ? gt`${{ added: numbers.format(step.payment.zharf + step.payment.bonusZharf) }} ZHARF was added to your wallet.`
                  : step.payment.state === "cancelled"
                    ? gt`The payment was cancelled at the bank.`
                    : step.payment.state === "expired"
                      ? gt`The time to pay ran out. Nothing was charged.`
                      : gt`The bank did not confirm the payment. Money taken from your card goes back to it within 72 hours.`}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          {offer ? (
            <Button disabled={choice === null || starting} onClick={() => void pay()}>
              {starting
                ? gt`Opening the bank...`
                : choice === null
                  ? gt`Pay`
                  : gt`Pay ${{ price: numbers.format(choice.totalToman) }} Toman, tax included`}
            </Button>
          ) : null}
          {step.step === "refused" ? (
            <>
              <Button variant="outline" onClick={() => openPage(walletPage)}>
                <T>Open the wallet page</T>
              </Button>
              <Button onClick={() => void load()}>
                <T>Try again</T>
              </Button>
            </>
          ) : null}
          {step.step === "paying" ? (
            <Button variant="outline" onClick={() => openPage(step.started.payUrl)}>
              <T>Open the bank's page again</T>
            </Button>
          ) : null}
          {step.step === "ended" ? (
            step.payment.state === "paid" ? (
              <Button onClick={() => setOpen(false)}>
                <T>Done</T>
              </Button>
            ) : (
              <Button onClick={() => void load()}>
                <T>Try again</T>
              </Button>
            )
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
