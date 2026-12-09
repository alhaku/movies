import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { memo, useState } from "react";
import { getAdminPaymentsFn } from "@/lib/admin.functions";
import { formatDateTime, formatUGX } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ms/PageHeader";
import { AdminPagination } from "@/components/ms/admin/AdminPagination";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

export const Route = createFileRoute("/_authenticated/admin/payments")({ component: AdminPayments });

type PaymentRowItem = Awaited<ReturnType<typeof getAdminPaymentsFn>>["items"][number];

const PaymentRow = memo(function PaymentRow({ p }: { p: PaymentRowItem }) {
  const user = p.profiles as { full_name?: string; email?: string } | null;
  const isOk = p.status === "successful" || p.status === "completed";
  return (
    <tr className="border-t border-border">
      <td className="p-3 whitespace-nowrap">{formatDateTime(p.created_at)}</td>
      <td className="p-3">{user?.full_name || user?.email || "—"}</td>
      <td className="p-3">{(p.subscription_plans as { name: string } | null)?.name}</td>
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
        {p.status === "failed" && p.failure_reason && (
          <p
            className="mt-0.5 max-w-[240px] truncate text-xs normal-case text-muted-foreground"
            title={p.failure_reason}
          >
            {p.failure_reason}
          </p>
        )}
      </td>
    </tr>
  );
});

function AdminPayments() {
  const fetchPayments = useServerFn(getAdminPaymentsFn);
  const [status, setStatus] = useState<"all" | "successful" | "pending" | "failed">("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const { data, isLoading, isFetching } = useQuery({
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
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  if (isLoading) return <Spinner />;

  const list = data?.items ?? [];
  const totalConfirmed = data?.confirmedRevenueUgx ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl sm:text-5xl">Payments</h1>
        <div className="flex w-full flex-wrap items-center justify-between gap-2.5 sm:w-auto sm:justify-end">
          <span className="text-sm text-muted-foreground">
            Confirmed: <b className="text-foreground">{formatUGX(totalConfirmed)}</b>
          </span>
          <Input
            placeholder="Search ref or phone…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full bg-surface sm:w-52"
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
      <div className="overflow-hidden rounded-xl border border-border">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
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
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <PaymentRow key={p.id} p={p} />
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-muted-foreground">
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
    </div>
  );
}
