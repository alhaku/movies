import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, RefreshCw, ShieldCheck } from "lucide-react";
import { memo, useState } from "react";
import { toast } from "sonner";
import {
  adminApprovePaymentFn,
  adminReconcilePaymentsFn,
  adminVerifyPaymentFn,
  getAdminPaymentsFn,
} from "@/lib/admin.functions";
import { formatDateTime, formatUGX } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ms/PageHeader";
import { AdminPagination } from "@/components/ms/admin/AdminPagination";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

export const Route = createFileRoute("/_authenticated/admin/payments")({ component: AdminPayments });

type PaymentRowItem = Awaited<ReturnType<typeof getAdminPaymentsFn>>["items"][number];

const PaymentRow = memo(function PaymentRow({
  p,
  verifyingId,
  approvingId,
  onVerify,
  onRequestApprove,
}: {
  p: PaymentRowItem;
  verifyingId: string | null;
  approvingId: string | null;
  onVerify: (paymentId: string) => void;
  onRequestApprove: (p: PaymentRowItem) => void;
}) {
  const user = p.profiles as { full_name?: string; email?: string } | null;
  const plan = p.subscription_plans as { name?: string; duration_days?: number } | null;
  const isOk = p.status === "successful" || p.status === "completed";
  const isVerifying = verifyingId === p.id;
  const isApproving = approvingId === p.id;

  return (
    <tr className="border-t border-border">
      <td className="p-3 whitespace-nowrap">{formatDateTime(p.created_at)}</td>
      <td className="p-3">
        <p className="font-medium">{user?.full_name || user?.email || p.phone || "—"}</p>
        {user?.full_name && user?.email && (
          <p className="text-xs text-muted-foreground">{user.email}</p>
        )}
      </td>
      <td className="p-3">{plan?.name || "—"}</td>
      <td className="p-3 whitespace-nowrap">{formatUGX(p.amount_ugx)}</td>
      <td className="p-3 whitespace-nowrap">{p.phone}</td>
      <td className="p-3 font-mono text-xs">{p.reference}</td>
      <td className="p-3 font-mono text-xs">{p.provider_reference || "—"}</td>
      <td className="p-3 capitalize">
        <span
          className={
            isOk ? "text-success" : p.status === "failed" ? "text-destructive" : "text-warning"
          }
        >
          {p.status}
        </span>
        {isOk && !p.hasSubscription && (
          <p className="mt-0.5 text-xs normal-case text-warning">Subscription missing</p>
        )}
        {p.status === "failed" && p.failure_reason && (
          <p
            className="mt-0.5 max-w-[240px] truncate text-xs normal-case text-muted-foreground"
            title={p.failure_reason}
          >
            {p.failure_reason}
          </p>
        )}
      </td>
      <td className="p-3 whitespace-nowrap">
        {isOk && p.hasSubscription ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
            <CheckCircle2 className="size-3.5" />
            Activated
          </span>
        ) : isOk && !p.hasSubscription ? (
          <Button
            size="sm"
            variant="outline"
            disabled={isVerifying}
            onClick={() => onVerify(p.id)}
          >
            <RefreshCw className={`size-3.5 ${isVerifying ? "animate-spin" : ""}`} />
            {isVerifying ? "Activating…" : "Activate sub"}
          </Button>
        ) : (
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={isVerifying || isApproving}
              onClick={() => onVerify(p.id)}
            >
              <RefreshCw className={`size-3.5 ${isVerifying ? "animate-spin" : ""}`} />
              {isVerifying ? "Checking…" : "Verify"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={isVerifying || isApproving}
              onClick={() => onRequestApprove(p)}
            >
              <ShieldCheck className="size-3.5" />
              Approve
            </Button>
          </div>
        )}
      </td>
    </tr>
  );
});

function AdminPayments() {
  const qc = useQueryClient();
  const fetchPayments = useServerFn(getAdminPaymentsFn);
  const runReconcile = useServerFn(adminReconcilePaymentsFn);
  const runVerify = useServerFn(adminVerifyPaymentFn);
  const runApprove = useServerFn(adminApprovePaymentFn);

  const [status, setStatus] = useState<"all" | "successful" | "pending" | "failed">("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [approveTarget, setApproveTarget] = useState<PaymentRowItem | null>(null);
  const [approveNote, setApproveNote] = useState("");

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ["admin-payments", page, pageSize, status, debouncedSearch],
    queryFn: () =>
      fetchPayments({
        data: {
          page,
          pageSize,
          status,
          search: debouncedSearch || undefined,
        },
      }),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ["admin-payments"] });
    void qc.invalidateQueries({ queryKey: ["admin-users"] });
    void qc.invalidateQueries({ queryKey: ["admin-subscriptions"] });
    void qc.invalidateQueries({ queryKey: ["admin-overview"] });
  };

  const reconcileMutation = useMutation({
    mutationFn: () => runReconcile({ data: { limit: 60, lookbackDays: 60 } }),
    onSuccess: (res) => {
      invalidateAll();
      if (res.subscriptionsActivated > 0 || res.settledSuccessful > 0) {
        toast.success(
          `Synced: ${res.settledSuccessful} confirmed, ${res.subscriptionsActivated} subscription(s) activated.`,
        );
      } else if (!res.marzpayConfigured) {
        toast.info("Repaired local records. MarzPay API credentials are not configured on this server.");
      } else {
        toast.info(
          `Checked ${res.checkedPending} pending payment(s): ${res.stillPending} still pending, ${res.markedFailed} failed.`,
        );
      }
    },
    onError: (e: Error) => toast.error(e.message || "Could not reconcile payments"),
  });

  const verifyMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      setVerifyingId(paymentId);
      try {
        return await runVerify({ data: { paymentId } });
      } finally {
        setVerifyingId(null);
      }
    },
    onSuccess: (res) => {
      invalidateAll();
      if (res.status === "successful") {
        toast.success(
          res.subscriptionActivated
            ? "Payment confirmed and subscription activated."
            : "Payment is confirmed and already linked to an active subscription.",
        );
      } else if (res.status === "failed") {
        toast.error(res.failureReason || "MarzPay reported this payment as failed.");
      } else {
        toast.info("MarzPay still reports this payment as pending.");
      }
    },
    onError: (e: Error) => toast.error(e.message || "Verification failed"),
  });

  const approveMutation = useMutation({
    mutationFn: async ({ paymentId, note }: { paymentId: string; note?: string }) =>
      runApprove({ data: { paymentId, note: note?.trim() || undefined } }),
    onSuccess: (res) => {
      invalidateAll();
      setApproveTarget(null);
      setApproveNote("");
      toast.success(
        res.subscriptionActivated
          ? "Payment approved and user subscription activated immediately."
          : "Payment marked successful (subscription was already active).",
      );
    },
    onError: (e: Error) => toast.error(e.message || "Could not approve payment"),
  });

  if (isLoading) return <Spinner />;

  const list = data?.items ?? [];
  const totalConfirmed = data?.confirmedRevenueUgx ?? 0;
  const approveUser = approveTarget?.profiles as { full_name?: string; email?: string } | null;
  const approvePlan = approveTarget?.subscription_plans as {
    name?: string;
    duration_days?: number;
  } | null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl sm:text-5xl">Payments</h1>
        <div className="flex w-full flex-wrap items-center justify-between gap-2.5 sm:w-auto sm:justify-end">
          <span className="text-sm text-muted-foreground">
            Confirmed: <b className="text-foreground">{formatUGX(totalConfirmed)}</b>
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={reconcileMutation.isPending}
            onClick={() => reconcileMutation.mutate()}
          >
            <RefreshCw className={`size-4 ${reconcileMutation.isPending ? "animate-spin" : ""}`} />
            {reconcileMutation.isPending ? "Syncing…" : "Sync pending"}
          </Button>
          <Input
            placeholder="Search email, name, ref or phone…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full bg-surface sm:w-64"
          />
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v as "all" | "successful" | "pending" | "failed");
              setPage(1);
            }}
          >
            <SelectTrigger className="w-40 bg-surface">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="successful">Successful</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <p className="text-destructive">
            Could not load payments:{" "}
            {error instanceof Error ? error.message : "Unexpected server error."}
          </p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            <RefreshCw className={`size-3.5 ${isFetching ? "animate-spin" : ""}`} />
            Retry
          </Button>
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-border">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-surface text-left text-muted-foreground">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Customer</th>
                <th className="p-3">Plan</th>
                <th className="p-3">Amount</th>
                <th className="p-3">Phone</th>
                <th className="p-3">Our reference</th>
                <th className="p-3">MarzPay ref</th>
                <th className="p-3">Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <PaymentRow
                  key={p.id}
                  p={p}
                  verifyingId={verifyingId}
                  approvingId={approveMutation.isPending ? (approveTarget?.id ?? null) : null}
                  onVerify={(id) => verifyMutation.mutate(id)}
                  onRequestApprove={(row) => {
                    setApproveTarget(row);
                    setApproveNote("");
                  }}
                />
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan={9} className="p-10 text-center text-muted-foreground">
                    No payments found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <AdminPagination
          page={data?.page ?? page}
          pageSize={pageSize}
          total={data?.total ?? 0}
          totalPages={data?.totalPages ?? 1}
          isFetching={isFetching}
          onPageChange={setPage}
          onPageSizeChange={(n) => {
            setPageSize(n);
            setPage(1);
          }}
          itemLabel="payments"
        />
      </div>

      <Dialog
        open={Boolean(approveTarget)}
        onOpenChange={(open) => {
          if (!open && !approveMutation.isPending) {
            setApproveTarget(null);
            setApproveNote("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve payment &amp; activate subscription</DialogTitle>
            <DialogDescription>
              Use this only after confirming the funds were received in your MarzPay or Mobile Money
              account. This marks the payment successful and immediately unlocks the user&apos;s
              subscription.
            </DialogDescription>
          </DialogHeader>
          {approveTarget && (
            <div className="space-y-4 py-2 text-sm">
              <div className="rounded-lg border border-border bg-surface p-3 space-y-1">
                <p>
                  <span className="text-muted-foreground">Customer:</span>{" "}
                  <b>{approveUser?.email || approveUser?.full_name || approveTarget.user_id}</b>
                </p>
                <p>
                  <span className="text-muted-foreground">Plan:</span>{" "}
                  <b>
                    {approvePlan?.name || "Plan"}
                    {approvePlan?.duration_days ? ` (${approvePlan.duration_days} days)` : ""}
                  </b>
                </p>
                <p>
                  <span className="text-muted-foreground">Amount:</span>{" "}
                  <b>{formatUGX(approveTarget.amount_ugx)}</b> · {approveTarget.phone}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="approve-note">Confirmation note (optional)</Label>
                <Input
                  id="approve-note"
                  placeholder="e.g. Received via MTN/Airtel Money / MarzPay receipt"
                  value={approveNote}
                  onChange={(e) => setApproveNote(e.target.value)}
                  maxLength={300}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={approveMutation.isPending}
              onClick={() => {
                setApproveTarget(null);
                setApproveNote("");
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={!approveTarget || approveMutation.isPending}
              onClick={() => {
                if (!approveTarget) return;
                approveMutation.mutate({ paymentId: approveTarget.id, note: approveNote });
              }}
            >
              {approveMutation.isPending ? "Activating…" : "Confirm & Activate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
