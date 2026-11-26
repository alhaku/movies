import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { getAdminPaymentsFn } from "@/lib/admin.functions";
import { formatDateTime, formatUGX } from "@/lib/format";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/_authenticated/admin/payments")({ component: AdminPayments });

function AdminPayments() {
  const fetchPayments = useServerFn(getAdminPaymentsFn);
  const [status, setStatus] = useState("all");
  const { data, isLoading } = useQuery({
    queryKey: ["admin-payments"],
    queryFn: () => fetchPayments(),
  });
  if (isLoading) return <Spinner />;
  const list = (data ?? []).filter((p) => status === "all" || p.status === status);
  const total = list
    .filter((p) => p.status === "successful" || p.status === "completed")
    .reduce((a, p) => a + p.amount_ugx, 0);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl sm:text-5xl">Payments</h1>
        <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-end">
          <span className="text-sm text-muted-foreground">Confirmed: <b className="text-foreground">{formatUGX(total)}</b></span>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-40 bg-surface"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="successful">Successful</SelectItem><SelectItem value="pending">Pending</SelectItem><SelectItem value="failed">Failed</SelectItem></SelectContent>
          </Select>
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-surface text-left text-muted-foreground"><tr><th className="p-3">Date</th><th className="p-3">Customer</th><th className="p-3">Plan</th><th className="p-3">Amount</th><th className="p-3">Phone</th><th className="p-3">Our reference</th><th className="p-3">MarzPay ref</th><th className="p-3">Status</th></tr></thead>
          <tbody>
            {list.map((p) => {
              const user = p.profiles as { full_name?: string; email?: string } | null;
              return (
                <tr key={p.id} className="border-t border-border">
                  <td className="p-3 whitespace-nowrap">{formatDateTime(p.created_at)}</td>
                  <td className="p-3">{user?.full_name || user?.email || "—"}</td>
                  <td className="p-3">{(p.subscription_plans as { name: string } | null)?.name}</td>
                  <td className="p-3">{formatUGX(p.amount_ugx)}</td>
                  <td className="p-3">{p.phone}</td>
                  <td className="p-3 font-mono text-xs">{p.reference}</td>
                  <td className="p-3 font-mono text-xs">{p.provider_reference || "—"}</td>
                  <td className="p-3 capitalize">
                    <span className={p.status === "successful" ? "text-success" : p.status === "failed" ? "text-destructive" : "text-warning"}>{p.status}</span>
                    {p.status === "failed" && p.failure_reason && (
                      <p className="mt-0.5 max-w-[240px] truncate text-xs normal-case text-muted-foreground" title={p.failure_reason}>
                        {p.failure_reason}
                      </p>
                    )}
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && <tr><td colSpan={8} className="p-10 text-center text-muted-foreground">No payments yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
