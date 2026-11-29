import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Loader2, Ticket } from "lucide-react";
import { toast } from "sonner";
import { redeemPromoCodeFn } from "@/lib/promo.functions";
import { normalizePromoCode } from "@/lib/promo-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function PromoRedeemForm({
  compact = false,
  onRedeemed,
}: {
  compact?: boolean;
  onRedeemed?: () => void;
}) {
  const qc = useQueryClient();
  const redeemFn = useServerFn(redeemPromoCodeFn);
  const [code, setCode] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const redeem = useMutation({
    mutationFn: (rawCode: string) => redeemFn({ data: { code: rawCode } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setSuccessMsg(null);
        setErrorMsg(res.message);
        return;
      }
      setErrorMsg(null);
      setSuccessMsg(res.message);
      setCode("");
      toast.success(res.message);
      void qc.invalidateQueries({ queryKey: ["promo-status"] });
      void qc.invalidateQueries({ queryKey: ["subscription"] });
      void qc.invalidateQueries({ queryKey: ["viewing-access"] });
      void qc.invalidateQueries({ queryKey: ["stream"] });
      void qc.invalidateQueries({ queryKey: ["stream-ep"] });
      onRedeemed?.();
    },
    onError: (err) => {
      setSuccessMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Could not redeem promo code.");
    },
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    const clean = normalizePromoCode(code);
    if (!clean) {
      setErrorMsg("Invalid promo code. Please check the code and try again.");
      return;
    }
    redeem.mutate(clean);
  }

  return (
    <form onSubmit={onSubmit} className={compact ? "space-y-2.5" : "space-y-3"} suppressHydrationWarning>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Ticket className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={code}
            onChange={(e) => {
              setErrorMsg(null);
              setCode(normalizePromoCode(e.target.value));
            }}
            placeholder="Enter promo code"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            disabled={redeem.isPending}
            className="h-11 bg-background pl-9 font-mono text-base uppercase tracking-wider sm:text-sm"
          />
        </div>
        <Button
          type="submit"
          variant={compact ? "secondary" : "hero"}
          className="h-11 shrink-0 px-5"
          disabled={redeem.isPending}
        >
          {redeem.isPending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Redeeming…
            </>
          ) : (
            "Redeem Code"
          )}
        </Button>
      </div>

      {errorMsg && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive sm:text-sm"
        >
          {errorMsg}
        </p>
      )}

      {successMsg && (
        <p className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-xs text-success sm:text-sm">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{successMsg}</span>
        </p>
      )}
    </form>
  );
}
