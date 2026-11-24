import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Check,
  Clock,
  Copy,
  Gift,
  MessageCircle,
  Share2,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import {
  getUserReferralDashboardFn,
  requestReferralWithdrawalFn,
} from "@/lib/referrals.functions";
import { formatDate, formatDateTime, formatUGX } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ms/PageHeader";

function RewardStatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    approved: "bg-success/15 text-success",
    paid: "bg-success/15 text-success",
    pending: "bg-warning/15 text-warning",
    awaiting_subscription: "bg-muted text-muted-foreground",
    rejected: "bg-destructive/15 text-destructive",
    reversed: "bg-destructive/15 text-destructive",
  };
  const label =
    status === "awaiting_subscription"
      ? "Awaiting subscription"
      : status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${styles[status] ?? "bg-muted text-muted-foreground"}`}>
      {label}
    </span>
  );
}

function WithdrawalStatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    pending: "bg-warning/15 text-warning",
    approved: "bg-blue-500/15 text-blue-400",
    processing: "bg-blue-500/15 text-blue-400",
    paid: "bg-success/15 text-success",
    rejected: "bg-destructive/15 text-destructive",
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[status] ?? "bg-muted text-muted-foreground"}`}>
      {status}
    </span>
  );
}

export function ReferAndEarnPanel() {
  const qc = useQueryClient();
  const loadDashboard = useServerFn(getUserReferralDashboardFn);
  const submitWithdrawal = useServerFn(requestReferralWithdrawalFn);

  const [copiedKey, setCopiedKey] = useState<"code" | "link" | null>(null);
  const [network, setNetwork] = useState<"MTN" | "AIRTEL">("MTN");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [amountInput, setAmountInput] = useState("");

  const query = useQuery({
    queryKey: ["user-referral-dashboard"],
    queryFn: () => loadDashboard(),
  });

  const withdrawMutation = useMutation({
    mutationFn: async () => {
      const numericAmount = Math.floor(Number(amountInput));
      if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
        throw new Error("Enter a valid withdrawal amount in UGX.");
      }
      return submitWithdrawal({
        data: {
          amount: numericAmount,
          paymentNetwork: network,
          phoneNumber: phoneNumber.trim(),
        },
      });
    },
    onSuccess: () => {
      toast.success("Withdrawal request submitted! Our team will process your Mobile Money payout.");
      setAmountInput("");
      qc.invalidateQueries({ queryKey: ["user-referral-dashboard"] });
    },
    onError: (err: Error) => {
      toast.error(err.message || "Could not submit withdrawal request.");
    },
  });

  async function copyText(text: string, key: "code" | "link") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(key === "code" ? "Referral code copied!" : "Referral link copied!");
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  async function shareNative(referralLink: string, referralCode: string) {
    const shareText = `Stream movies & series on Movie Room! Use my referral code ${referralCode} or sign up here: ${referralLink}`;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "Join Movie Room",
          text: shareText,
          url: referralLink,
        });
        return;
      } catch {
        // user cancelled or unavailable -> fallback to copy
      }
    }
    await copyText(referralLink, "link");
  }

  function onWithdrawSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    withdrawMutation.mutate();
  }

  if (query.isLoading) {
    return (
      <div className="py-16">
        <Spinner />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-center">
        <p className="font-semibold text-destructive">Could not load your Refer &amp; Earn dashboard.</p>
        <Button className="mt-4" variant="secondary" onClick={() => query.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const d = query.data;
  const hasActiveWithdrawal = d.withdrawals.some(
    (w) => w.status === "pending" || w.status === "approved" || w.status === "processing",
  );
  const canWithdrawNow =
    d.programEnabled &&
    d.withdrawalsEnabled &&
    !hasActiveWithdrawal &&
    d.stats.availableBalance >= d.minimumWithdrawal;

  return (
    <div className="space-y-6">
      {!d.programEnabled && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-warning">
          The referral rewards program is currently paused by the administrator. Existing earned balances remain visible below.
        </div>
      )}

      {/* Hero Balance + Referral Code / Share Card */}
      <div className="grid gap-4 lg:grid-cols-5">
        {/* Referral Code & Share Card */}
        <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-surface via-surface to-primary/10 p-5 sm:p-6 lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-semibold text-primary">
              <Gift className="size-3.5" /> Earn {formatUGX(d.rewardPerReferral)} per subscriber
            </span>
            <span className="text-xs text-muted-foreground">
              Reward credited after friend&apos;s confirmed subscription
            </span>
          </div>

          <h2 className="mt-3 font-display text-3xl tracking-wide sm:text-4xl">
            Invite Friends. Earn UGX Rewards.
          </h2>
          <p className="mt-1.5 max-w-xl text-sm text-muted-foreground">
            Share your unique Movie Room referral link. When a new friend signs up with your link and purchases a qualifying plan, you earn{" "}
            <span className="font-semibold text-foreground">{formatUGX(d.rewardPerReferral)}</span> straight to your rewards balance.
          </p>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-background/80 p-3.5">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Your Referral Code</p>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="font-mono text-2xl font-bold tracking-widest text-foreground">
                  {d.referralCode}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText(d.referralCode, "code")}
                >
                  {copiedKey === "code" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                  {copiedKey === "code" ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-background/80 p-3.5">
              <p className="text-xs uppercase tracking-wider text-muted-foreground">Your Referral Link</p>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-mono text-xs text-muted-foreground sm:text-sm">
                  {d.referralLink}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => copyText(d.referralLink, "link")}
                >
                  {copiedKey === "link" ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
                  {copiedKey === "link" ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2.5">
            <Button asChild variant="hero" className="gap-2">
              <a href={d.whatsAppShareUrl} target="_blank" rel="noopener noreferrer">
                <MessageCircle className="size-4" /> Share on WhatsApp
              </a>
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="gap-2"
              onClick={() => shareNative(d.referralLink, d.referralCode)}
            >
              <Share2 className="size-4" /> Share Invite Link
            </Button>
          </div>
        </div>

        {/* Available Balance Highlight Card */}
        <div className="flex flex-col justify-between rounded-2xl border border-primary/30 bg-gradient-to-b from-primary/15 via-surface to-surface p-5 sm:p-6 lg:col-span-2">
          <div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Wallet className="size-4 text-primary" /> Available Withdrawal Balance
              </span>
            </div>
            <p className="mt-3 font-display text-4xl tracking-wide text-foreground sm:text-5xl">
              {formatUGX(d.stats.availableBalance)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Minimum withdrawal: <span className="font-semibold text-foreground">{formatUGX(d.minimumWithdrawal)}</span> · MTN &amp; Airtel Money
            </p>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-border/70 pt-4 text-sm">
            <div>
              <p className="text-xs text-muted-foreground">Pending rewards</p>
              <p className="mt-0.5 font-semibold text-warning">{formatUGX(d.stats.pendingRewards)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Reserved / Paid out</p>
              <p className="mt-0.5 font-semibold text-foreground">
                {formatUGX(d.stats.reservedWithdrawals + d.stats.totalWithdrawn)}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 5 Referral KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard icon={Users} label="Total Referrals" value={String(d.stats.totalReferrals)} />
        <StatCard
          icon={TrendingUp}
          label="Successful Subscriptions"
          value={String(d.stats.successfulSubscriptions)}
          accent="text-success"
        />
        <StatCard
          icon={Gift}
          label="Total Rewards Earned"
          value={formatUGX(d.stats.totalEarned)}
          accent="text-primary"
        />
        <StatCard
          icon={Clock}
          label="Pending Rewards"
          value={formatUGX(d.stats.pendingRewards)}
          accent="text-warning"
        />
        <StatCard
          icon={Wallet}
          label="Available Balance"
          value={formatUGX(d.stats.availableBalance)}
          accent="text-foreground"
        />
      </div>

      {/* Mobile Money Withdrawal Section */}
      <div className="grid gap-5 lg:grid-cols-5">
        <form
          onSubmit={onWithdrawSubmit}
          className="space-y-4 rounded-2xl border border-border bg-surface p-5 sm:p-6 lg:col-span-2"
        >
          <div>
            <h3 className="text-2xl font-display">Withdraw Rewards</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Request a Mobile Money payout to MTN Mobile Money or Airtel Money. Requests are verified and paid by our finance team.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Mobile Money Network</Label>
            <div className="grid grid-cols-2 gap-2.5">
              {(["MTN", "AIRTEL"] as const).map((net) => {
                const selected = network === net;
                return (
                  <button
                    key={net}
                    type="button"
                    onClick={() => setNetwork(net)}
                    className={`rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition ${
                      selected
                        ? "border-primary bg-primary/15 text-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {net === "MTN" ? "MTN Mobile Money" : "Airtel Money"}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ref-momo-phone">Mobile Money Phone Number</Label>
            <Input
              id="ref-momo-phone"
              type="tel"
              placeholder={network === "MTN" ? "0772 123456" : "0701 123456"}
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              required
              className="h-11 bg-background"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="ref-momo-amount">Withdrawal Amount (UGX)</Label>
              {d.stats.availableBalance > 0 && (
                <button
                  type="button"
                  className="text-xs font-semibold text-primary hover:underline"
                  onClick={() => setAmountInput(String(d.stats.availableBalance))}
                >
                  Use max ({formatUGX(d.stats.availableBalance)})
                </button>
              )}
            </div>
            <Input
              id="ref-momo-amount"
              type="number"
              min={d.minimumWithdrawal}
              max={Math.max(d.minimumWithdrawal, d.stats.availableBalance)}
              step={100}
              placeholder={String(d.minimumWithdrawal)}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              required
              className="h-11 bg-background"
            />
          </div>

          {hasActiveWithdrawal && (
            <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
              You already have a withdrawal request in progress. Once it is paid or resolved, you can submit another.
            </p>
          )}
          {!d.withdrawalsEnabled && (
            <p className="rounded-lg border border-border bg-background p-3 text-xs text-muted-foreground">
              Withdrawals are temporarily paused by the administrator.
            </p>
          )}

          <Button
            type="submit"
            variant="hero"
            className="w-full"
            disabled={!canWithdrawNow || withdrawMutation.isPending}
          >
            {withdrawMutation.isPending ? "Submitting request…" : "Request Mobile Money Withdrawal"}
          </Button>
        </form>

        {/* Withdrawal History */}
        <div className="rounded-2xl border border-border bg-surface p-5 sm:p-6 lg:col-span-3">
          <h3 className="text-2xl font-display">Withdrawal History</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Track the status of your Mobile Money payout requests.
          </p>

          {d.withdrawals.length === 0 ? (
            <p className="mt-6 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No withdrawal requests yet. Once your available balance reaches {formatUGX(d.minimumWithdrawal)}, you can cash out to MTN or Airtel Money.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[540px] text-sm">
                <thead className="bg-background/70 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="p-3">Date</th>
                    <th className="p-3">Network &amp; Phone</th>
                    <th className="p-3">Amount</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Reference / Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {d.withdrawals.map((w) => (
                    <tr key={w.id} className="border-t border-border">
                      <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">
                        {formatDateTime(w.created_at)}
                      </td>
                      <td className="whitespace-nowrap p-3">
                        <span className="font-semibold">{w.payment_network}</span>{" "}
                        <span className="text-muted-foreground">{w.phone_number}</span>
                      </td>
                      <td className="whitespace-nowrap p-3 font-semibold">{formatUGX(w.amount)}</td>
                      <td className="whitespace-nowrap p-3">
                        <WithdrawalStatusBadge status={w.status} />
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">
                        {w.transaction_reference ? (
                          <span className="font-mono text-foreground">{w.transaction_reference}</span>
                        ) : w.admin_notes ? (
                          <span>{w.admin_notes}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Referral History Table */}
      <div className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-2xl font-display">Referral History</h3>
            <p className="text-xs text-muted-foreground">
              Friends who registered using your referral link. Personal account details are masked for privacy.
            </p>
          </div>
          <span className="text-xs text-muted-foreground">
            {d.stats.successfulSubscriptions} of {d.stats.totalReferrals} subscribed
          </span>
        </div>

        {d.history.length === 0 ? (
          <p className="mt-5 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            No referrals yet. Share your link on WhatsApp to start earning {formatUGX(d.rewardPerReferral)} per paying subscriber!
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-background/70 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="p-3">Referred User</th>
                  <th className="p-3">Registration Date</th>
                  <th className="p-3">Subscription Status</th>
                  <th className="p-3">Reward Amount</th>
                  <th className="p-3">Reward Status</th>
                  <th className="p-3">Payment Date</th>
                </tr>
              </thead>
              <tbody>
                {d.history.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="whitespace-nowrap p-3 font-medium">{row.referredUserLabel}</td>
                    <td className="whitespace-nowrap p-3 text-muted-foreground">
                      {formatDate(row.registrationDate)}
                    </td>
                    <td className="whitespace-nowrap p-3 capitalize">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          row.subscriptionStatus === "subscribed"
                            ? "bg-success/15 text-success"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {row.subscriptionStatus === "subscribed" ? "Subscribed" : "Registered"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap p-3 font-semibold">
                      {row.rewardAmount > 0 ? formatUGX(row.rewardAmount) : "—"}
                    </td>
                    <td className="whitespace-nowrap p-3">
                      <RewardStatusBadge status={row.rewardStatus} />
                    </td>
                    <td className="whitespace-nowrap p-3 text-muted-foreground">
                      {row.paymentDate ? formatDateTime(row.paymentDate) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  accent = "text-foreground",
}: {
  icon: typeof Users;
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="size-3.5 text-primary" />
        <span className="truncate">{label}</span>
      </div>
      <p className={`mt-2 font-display text-2xl sm:text-3xl ${accent}`}>{value}</p>
    </div>
  );
}
