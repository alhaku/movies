import { createFileRoute } from "@tanstack/react-router";
import { memo, useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  Database,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Ticket,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  adminCreatePromoCodeFn,
  adminDeletePromoCodeFn,
  adminRevokePromoRedemptionFn,
  adminUpdatePromoCodeFn,
  getAdminPromoDashboardFn,
  syncPromoSchemaFn,
} from "@/lib/promo.functions";
import type { AdminPromoDashboardData } from "@/lib/promo.server";
import {
  normalizePromoCode,
  type PromoBenefitType,
  type PromoCodeRecord,
} from "@/lib/promo-rules";
import { formatDateTime } from "@/lib/format";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spinner } from "@/components/ms/PageHeader";
import { AdminPagination } from "@/components/ms/admin/AdminPagination";

export const Route = createFileRoute("/_authenticated/admin/promo-codes")({
  head: () => ({ meta: [{ title: "Promo Codes — Admin — MovieStream" }] }),
  component: AdminPromoCodesPage,
});

const DURATION_PRESETS = [3, 7, 14, 30, 90] as const;

type FormState = {
  id: string | null;
  code: string;
  description: string;
  benefit_type: PromoBenefitType;
  access_duration_days: string;
  discount_percentage: string;
  custom_reward_label: string;
  start_date: string;
  expiration_date: string;
  max_redemptions: string;
  new_users_only: boolean;
  is_active: boolean;
};

const EMPTY_FORM: FormState = {
  id: null,
  code: "",
  description: "",
  benefit_type: "free_premium",
  access_duration_days: "7",
  discount_percentage: "20",
  custom_reward_label: "",
  start_date: "",
  expiration_date: "",
  max_redemptions: "",
  new_users_only: true,
  is_active: true,
};

function toDateTimeLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDateTimeLocalInput(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function formatBenefitSummary(p: PromoCodeRecord): string {
  if (p.benefit_type === "free_premium") {
    return `${p.access_duration_days} ${p.access_duration_days === 1 ? "day" : "days"} Free Premium`;
  }
  if (p.benefit_type === "subscription_discount") {
    return `${p.discount_percentage ?? 0}% Subscription Discount`;
  }
  return p.custom_reward_label || (p.access_duration_days > 0 ? `Custom (${p.access_duration_days}d)` : "Custom Reward");
}

function AdminPromoCodesPage() {
  const qc = useQueryClient();
  const loadDashboard = useServerFn(getAdminPromoDashboardFn);
  const syncSchemaFn = useServerFn(syncPromoSchemaFn);
  const createPromoFn = useServerFn(adminCreatePromoCodeFn);
  const updatePromoFn = useServerFn(adminUpdatePromoCodeFn);
  const deletePromoFn = useServerFn(adminDeletePromoCodeFn);
  const revokeRedemptionFn = useServerFn(adminRevokePromoRedemptionFn);

  const query = useQuery<AdminPromoDashboardData>({
    queryKey: ["admin-promo-codes"],
    queryFn: () => loadDashboard(),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  // Active tab & filters
  const [activeTab, setActiveTab] = useState("codes");
  const [codeSearch, setCodeSearch] = useState("");
  const debouncedCodeSearch = useDebouncedValue(codeSearch, 200);
  const [codeStatusFilter, setCodeStatusFilter] = useState("all");
  const [redemptionSearch, setRedemptionSearch] = useState("");
  const debouncedRedemptionSearch = useDebouncedValue(redemptionSearch, 200);
  const [redemptionCodeFilter, setRedemptionCodeFilter] = useState("all");
  const [redemptionStatusFilter, setRedemptionStatusFilter] = useState("all");
  const [redemptionPage, setRedemptionPage] = useState(1);
  const [redemptionPageSize, setRedemptionPageSize] = useState(25);
  const [attemptsPage, setAttemptsPage] = useState(1);
  const [attemptsPageSize, setAttemptsPageSize] = useState(25);

  // Create/Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [showSql, setShowSql] = useState(false);

  // Confirm delete / revoke modal state (never uses window.confirm)
  const [pendingDelete, setPendingDelete] = useState<PromoCodeRecord | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<{
    id: string;
    userEmail: string;
    promoCode: string;
  } | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  const syncSchema = useMutation({
    mutationFn: () => syncSchemaFn(),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success("Promo database tables synced and ready.");
      } else {
        toast.error(res.error || "Could not auto-sync promo tables.");
      }
      void qc.invalidateQueries({ queryKey: ["admin-promo-codes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "SQL sync failed"),
  });

  const savePromo = useMutation({
    mutationFn: async () => {
      const payload = {
        code: normalizePromoCode(form.code),
        description: form.description.trim(),
        benefit_type: form.benefit_type,
        access_duration_days:
          form.benefit_type === "subscription_discount"
            ? Math.max(1, Math.floor(Number(form.access_duration_days) || 30))
            : Math.max(0, Math.floor(Number(form.access_duration_days) || 0)),
        discount_percentage:
          form.benefit_type === "subscription_discount"
            ? Math.min(100, Math.max(1, Math.floor(Number(form.discount_percentage) || 0)))
            : null,
        custom_reward_label:
          form.benefit_type === "custom_reward"
            ? form.custom_reward_label.trim() || null
            : null,
        start_date: fromDateTimeLocalInput(form.start_date),
        expiration_date: fromDateTimeLocalInput(form.expiration_date),
        max_redemptions: form.max_redemptions.trim()
          ? Math.max(1, Math.floor(Number(form.max_redemptions) || 0))
          : null,
        new_users_only: form.new_users_only,
        is_active: form.is_active,
      };
      if (form.id) {
        return updatePromoFn({ data: { id: form.id, ...payload } });
      }
      return createPromoFn({ data: payload });
    },
    onSuccess: (saved) => {
      toast.success(form.id ? `Promo code ${saved.code} updated.` : `Promo code ${saved.code} created.`);
      setModalOpen(false);
      setForm(EMPTY_FORM);
      void qc.invalidateQueries({ queryKey: ["admin-promo-codes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not save promo code"),
  });

  const toggleActive = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      updatePromoFn({ data: { id, is_active } }),
    onSuccess: (saved) => {
      toast.success(
        saved.is_active
          ? `${saved.code} activated.`
          : `${saved.code} disabled. Existing redeemers keep access until expiry.`,
      );
      void qc.invalidateQueries({ queryKey: ["admin-promo-codes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not update status"),
  });

  const deletePromo = useMutation({
    mutationFn: (id: string) => deletePromoFn({ data: { id } }),
    onSuccess: (res) => {
      toast.success(
        res.preservedRedemptions > 0
          ? `Promo code deleted. ${res.preservedRedemptions} audit redemption records preserved.`
          : "Promo code deleted.",
      );
      setPendingDelete(null);
      void qc.invalidateQueries({ queryKey: ["admin-promo-codes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not delete promo code"),
  });

  const revokeRedemption = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      revokeRedemptionFn({ data: { redemptionId: id, reason: reason || undefined } }),
    onSuccess: () => {
      toast.success("Promotional access revoked immediately.");
      setPendingRevoke(null);
      setRevokeReason("");
      void qc.invalidateQueries({ queryKey: ["admin-promo-codes"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not revoke access"),
  });

  const data = query.data;
  const nowMs = useMemo(
    () => (query.dataUpdatedAt > 0 ? query.dataUpdatedAt : Date.now()),
    [query.dataUpdatedAt],
  );

  useEffect(() => {
    setRedemptionPage(1);
  }, [debouncedRedemptionSearch, redemptionCodeFilter, redemptionStatusFilter, redemptionPageSize]);

  const filteredCodes = useMemo(() => {
    const list = data?.promoCodes ?? [];
    const q = debouncedCodeSearch.trim().toLowerCase();
    return list.filter((p) => {
      const isExpired = Boolean(
        p.expiration_date && Number.isFinite(new Date(p.expiration_date).getTime()) && new Date(p.expiration_date).getTime() <= nowMs,
      );
      if (codeStatusFilter === "active" && (!p.is_active || isExpired)) return false;
      if (codeStatusFilter === "inactive" && (p.is_active && !isExpired)) return false;
      if (codeStatusFilter === "expired" && !isExpired) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        formatBenefitSummary(p).toLowerCase().includes(q)
      );
    });
  }, [data?.promoCodes, debouncedCodeSearch, codeStatusFilter, nowMs]);

  const filteredRedemptions = useMemo(() => {
    const list = data?.redemptions ?? [];
    const q = debouncedRedemptionSearch.trim().toLowerCase();
    return list.filter((r) => {
      if (redemptionCodeFilter !== "all" && r.promo_code_text !== redemptionCodeFilter) return false;
      if (redemptionStatusFilter !== "all" && r.effective_status !== redemptionStatusFilter) return false;
      if (!q) return true;
      return (
        r.promo_code_text.toLowerCase().includes(q) ||
        r.user_email.toLowerCase().includes(q) ||
        r.user_name.toLowerCase().includes(q) ||
        r.user_id.toLowerCase().includes(q)
      );
    });
  }, [data?.redemptions, debouncedRedemptionSearch, redemptionCodeFilter, redemptionStatusFilter]);

  const redemptionTotalPages = Math.max(1, Math.ceil(filteredRedemptions.length / redemptionPageSize));
  const pagedRedemptions = useMemo(() => {
    const start = (redemptionPage - 1) * redemptionPageSize;
    return filteredRedemptions.slice(start, start + redemptionPageSize);
  }, [filteredRedemptions, redemptionPage, redemptionPageSize]);

  const failedAttemptsList = useMemo(
    () => data?.failedAttempts ?? [],
    [data?.failedAttempts],
  );
  const attemptsTotalPages = Math.max(1, Math.ceil(failedAttemptsList.length / attemptsPageSize));
  const pagedAttempts = useMemo(() => {
    const start = (attemptsPage - 1) * attemptsPageSize;
    return failedAttemptsList.slice(start, start + attemptsPageSize);
  }, [failedAttemptsList, attemptsPage, attemptsPageSize]);

  const distinctRedemptionCodes = useMemo(() => {
    const set = new Set<string>();
    for (const r of data?.redemptions ?? []) set.add(r.promo_code_text);
    for (const c of data?.promoCodes ?? []) set.add(c.code);
    return Array.from(set).sort();
  }, [data?.redemptions, data?.promoCodes]);

  function openCreateModal() {
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }

  function openEditModal(p: PromoCodeRecord) {
    setForm({
      id: p.id,
      code: p.code,
      description: p.description,
      benefit_type: p.benefit_type,
      access_duration_days: String(p.access_duration_days),
      discount_percentage: String(p.discount_percentage ?? 20),
      custom_reward_label: p.custom_reward_label ?? "",
      start_date: toDateTimeLocalInput(p.start_date),
      expiration_date: toDateTimeLocalInput(p.expiration_date),
      max_redemptions: p.max_redemptions !== null ? String(p.max_redemptions) : "",
      new_users_only: p.new_users_only,
      is_active: p.is_active,
    });
    setModalOpen(true);
  }

  function onSubmitModal(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    savePromo.mutate();
  }

  async function copySql() {
    if (!data?.setupSql) return;
    try {
      await navigator.clipboard.writeText(data.setupSql);
      toast.success("Setup SQL copied to clipboard.");
    } catch {
      toast.error("Could not copy SQL automatically.");
    }
  }

  if (query.isLoading) {
    return (
      <div className="py-20">
        <Spinner />
      </div>
    );
  }

  const stats = data?.analytics;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">Promotional Access</p>
          <h1 className="mt-1 font-display text-3xl tracking-wide sm:text-5xl">Promo Codes</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Create, edit, disable, and track promotional access codes, free trials, and subscription discounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw className={`size-4 ${query.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button type="button" variant="hero" onClick={openCreateModal} disabled={!data?.schemaReady}>
            <Plus className="size-4" /> Create Promo Code
          </Button>
        </div>
      </div>

      {!data?.schemaReady && (
        <div className="space-y-3 rounded-2xl border border-warning/40 bg-warning/10 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <Database className="mt-0.5 size-5 shrink-0 text-warning" />
              <div>
                <h2 className="text-base font-semibold text-foreground">Promo database tables need synchronization</h2>
                <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
                  {data?.lastSyncError ||
                    `Missing tables: ${(data?.missingTables ?? []).join(", ")}. Run automatic sync or execute the SQL once in Supabase SQL Editor.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="hero"
                size="sm"
                disabled={syncSchema.isPending}
                onClick={() => syncSchema.mutate()}
              >
                {syncSchema.isPending ? <Loader2 className="size-4 animate-spin" /> : <Database className="size-4" />}
                Sync Promo SQL
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => setShowSql((s) => !s)}>
                {showSql ? "Hide SQL" : "Show Setup SQL"}
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={copySql}>
                <ClipboardCopy className="size-4" /> Copy SQL
              </Button>
            </div>
          </div>
          {showSql && data?.setupSql && (
            <pre className="max-h-72 overflow-auto rounded-xl border border-border bg-background p-3 font-mono text-xs text-muted-foreground">
              {data.setupSql}
            </pre>
          )}
        </div>
      )}

      {/* Analytics Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Total Promo Codes" value={stats?.totalPromoCodes ?? 0} icon={Ticket} />
        <StatCard label="Active Promo Codes" value={stats?.activePromoCodes ?? 0} icon={CheckCircle2} tone="success" />
        <StatCard label="Inactive Promo Codes" value={stats?.inactivePromoCodes ?? 0} icon={Ban} tone="muted" />
        <StatCard label="Total Redemptions" value={stats?.totalRedemptions ?? 0} icon={Users} />
        <StatCard label="Successful Redemptions" value={stats?.successfulRedemptions ?? 0} icon={CheckCircle2} tone="success" />
        <StatCard label="Failed Attempts" value={stats?.failedRedemptionAttempts ?? 0} icon={ShieldAlert} tone="destructive" />
        <StatCard label="Active Promo Users" value={stats?.activePromotionalUsers ?? 0} icon={Clock} tone="primary" />
        <StatCard label="Expired Promo Users" value={stats?.expiredPromotionalUsers ?? 0} icon={AlertTriangle} tone="warning" />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="mb-4 flex h-auto w-full flex-wrap justify-start gap-1 p-1">
          <TabsTrigger value="codes" className="min-h-[40px]">
            <Ticket className="mr-1.5 size-4" /> Promo Codes ({data?.promoCodes.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="redemptions" className="min-h-[40px]">
            <Users className="mr-1.5 size-4" /> Redemptions ({data?.redemptions.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="attempts" className="min-h-[40px]">
            <ShieldAlert className="mr-1.5 size-4" /> Failed Attempts ({data?.failedAttempts.length ?? 0})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="codes" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={codeSearch}
                onChange={(e) => setCodeSearch(e.target.value)}
                placeholder="Search code or description…"
                className="h-10 bg-surface pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["all", "active", "inactive", "expired"] as const).map((status) => (
                <Button
                  key={status}
                  type="button"
                  size="sm"
                  variant={codeStatusFilter === status ? "hero" : "secondary"}
                  onClick={() => setCodeStatusFilter(status)}
                  className="capitalize"
                >
                  {status}
                </Button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[780px] text-sm">
              <thead className="border-b border-border bg-background/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="p-3.5">Code</th>
                  <th className="p-3.5">Benefit</th>
                  <th className="p-3.5">Eligibility</th>
                  <th className="p-3.5">Redemptions</th>
                  <th className="p-3.5">Expiration</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredCodes.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-muted-foreground">
                      No promo codes match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredCodes.map((p) => {
                    const isExpired = Boolean(
                      p.expiration_date &&
                        Number.isFinite(new Date(p.expiration_date).getTime()) &&
                        new Date(p.expiration_date).getTime() <= nowMs,
                    );
                    return (
                      <tr key={p.id} className="hover:bg-background/30">
                        <td className="p-3.5">
                          <div className="font-mono text-sm font-bold tracking-wider text-foreground">
                            {p.code}
                          </div>
                          {p.description && (
                            <p className="mt-0.5 max-w-xs truncate text-xs text-muted-foreground">
                              {p.description}
                            </p>
                          )}
                        </td>
                        <td className="p-3.5 font-medium">{formatBenefitSummary(p)}</td>
                        <td className="p-3.5 text-xs text-muted-foreground">
                          {p.new_users_only ? "New users only" : "All users"}
                        </td>
                        <td className="p-3.5 font-mono text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setRedemptionCodeFilter(p.code);
                              setActiveTab("redemptions");
                            }}
                            className="underline decoration-dotted underline-offset-4 hover:text-primary"
                          >
                            {p.redemption_count} / {p.max_redemptions ?? "∞"}
                          </button>
                        </td>
                        <td className="p-3.5 text-xs text-muted-foreground">
                          {p.expiration_date ? (
                            <span className={isExpired ? "text-destructive" : ""}>
                              {formatDateTime(p.expiration_date)}
                            </span>
                          ) : (
                            "No expiry"
                          )}
                        </td>
                        <td className="p-3.5">
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={p.is_active}
                              disabled={toggleActive.isPending}
                              onCheckedChange={(checked) =>
                                toggleActive.mutate({ id: p.id, is_active: checked })
                              }
                              aria-label={`Toggle ${p.code} active status`}
                            />
                            <span
                              className={`text-xs font-semibold ${
                                isExpired
                                  ? "text-destructive"
                                  : p.is_active
                                    ? "text-success"
                                    : "text-muted-foreground"
                              }`}
                            >
                              {isExpired ? "Expired" : p.is_active ? "Active" : "Inactive"}
                            </span>
                          </div>
                        </td>
                        <td className="p-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => openEditModal(p)}
                            >
                              <Edit3 className="size-3.5" /> Edit
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => setPendingDelete(p)}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        <TabsContent value="redemptions" className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={redemptionSearch}
                onChange={(e) => setRedemptionSearch(e.target.value)}
                placeholder="Search by user email, name, user ID, or promo code…"
                className="h-10 bg-surface pl-9"
              />
            </div>
            <select
              value={redemptionCodeFilter}
              onChange={(e) => setRedemptionCodeFilter(e.target.value)}
              aria-label="Filter by promo code"
              className="h-10 rounded-md border border-input bg-surface px-3 text-sm text-foreground"
            >
              <option value="all">All promo codes</option>
              {distinctRedemptionCodes.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={redemptionStatusFilter}
              onChange={(e) => setRedemptionStatusFilter(e.target.value)}
              aria-label="Filter by redemption status"
              className="h-10 rounded-md border border-input bg-surface px-3 text-sm text-foreground"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="revoked">Revoked</option>
              <option value="applied">Applied</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-b border-border bg-background/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="p-3.5">User</th>
                  <th className="p-3.5">User ID</th>
                  <th className="p-3.5">Promo Code</th>
                  <th className="p-3.5">Redeemed</th>
                  <th className="p-3.5">Expires</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pagedRedemptions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-muted-foreground">
                      No promo code redemptions found.
                    </td>
                  </tr>
                ) : (
                  pagedRedemptions.map((r) => (
                    <tr key={r.id} className="hover:bg-background/30">
                      <td className="p-3.5">
                        <div className="font-medium text-foreground">{r.user_email || "—"}</div>
                        {r.user_name && <div className="text-xs text-muted-foreground">{r.user_name}</div>}
                      </td>
                      <td className="p-3.5 font-mono text-xs text-muted-foreground">
                        {r.user_id.slice(0, 12)}…
                      </td>
                      <td className="p-3.5 font-mono font-semibold text-primary">
                        {r.promo_code_text}
                      </td>
                      <td className="whitespace-nowrap p-3.5 text-xs text-muted-foreground">
                        {formatDateTime(r.redeemed_at)}
                      </td>
                      <td className="whitespace-nowrap p-3.5 text-xs text-muted-foreground">
                        {formatDateTime(r.access_expires_at)}
                      </td>
                      <td className="p-3.5">
                        <RedemptionStatusBadge status={r.effective_status} />
                      </td>
                      <td className="p-3.5 text-right">
                        {r.effective_status === "active" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => {
                              setRevokeReason("");
                              setPendingRevoke({
                                id: r.id,
                                userEmail: r.user_email || r.user_id,
                                promoCode: r.promo_code_text,
                              });
                            }}
                          >
                            Revoke
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <AdminPagination
            page={redemptionPage}
            pageSize={redemptionPageSize}
            total={filteredRedemptions.length}
            totalPages={redemptionTotalPages}
            onPageChange={setRedemptionPage}
            onPageSizeChange={(size) => {
              setRedemptionPageSize(size);
              setRedemptionPage(1);
            }}
            itemLabel="redemptions"
          />
        </TabsContent>

        <TabsContent value="attempts" className="space-y-4">
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="border-b border-border bg-background/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="p-3.5">Time</th>
                  <th className="p-3.5">User</th>
                  <th className="p-3.5">Attempted Code</th>
                  <th className="p-3.5">Outcome</th>
                  <th className="p-3.5">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pagedAttempts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-muted-foreground">
                      No failed redemption attempts logged yet.
                    </td>
                  </tr>
                ) : (
                  pagedAttempts.map((a) => (
                    <tr key={a.id} className="hover:bg-background/30">
                      <td className="whitespace-nowrap p-3.5 text-xs text-muted-foreground">
                        {formatDateTime(a.created_at)}
                      </td>
                      <td className="p-3.5 text-xs">{a.user_email}</td>
                      <td className="p-3.5 font-mono text-xs font-semibold">{a.attempted_code}</td>
                      <td className="p-3.5">
                        <span className="rounded-md bg-destructive/15 px-2 py-0.5 text-xs font-semibold capitalize text-destructive">
                          {a.outcome.replace(/_/g, " ")}
                        </span>
                      </td>
                      <td className="p-3.5 text-xs text-muted-foreground">{a.error_message || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <AdminPagination
            page={attemptsPage}
            pageSize={attemptsPageSize}
            total={failedAttemptsList.length}
            totalPages={attemptsTotalPages}
            onPageChange={setAttemptsPage}
            onPageSizeChange={(size) => {
              setAttemptsPageSize(size);
              setAttemptsPage(1);
            }}
            itemLabel="attempts"
          />
        </TabsContent>
      </Tabs>

      {/* Create / Edit Promo Code Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="font-display text-2xl tracking-wide sm:text-3xl">
                {form.id ? `Edit ${form.code}` : "Create Promo Code"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label="Close modal"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={onSubmitModal} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="promo-code-name">Promo Code Name *</Label>
                  <Input
                    id="promo-code-name"
                    required
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: normalizePromoCode(e.target.value) })}
                    placeholder="e.g. WIRELESS"
                    maxLength={32}
                    className="bg-background font-mono uppercase tracking-wider"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="promo-benefit">Promotional Benefit *</Label>
                  <select
                    id="promo-benefit"
                    value={form.benefit_type}
                    onChange={(e) =>
                      setForm({ ...form, benefit_type: e.target.value as PromoBenefitType })
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
                  >
                    <option value="free_premium">Free Premium Access</option>
                    <option value="subscription_discount">Subscription Discount</option>
                    <option value="custom_reward">Custom Promotional Reward</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-desc">Description</Label>
                <Input
                  id="promo-desc"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="7 days of complimentary MovieStream Premium access"
                  maxLength={300}
                  className="bg-background"
                />
              </div>

              {form.benefit_type === "free_premium" && (
                <div className="space-y-2">
                  <Label htmlFor="promo-days">Access Duration (Days) *</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {DURATION_PRESETS.map((days) => (
                      <Button
                        key={days}
                        type="button"
                        size="sm"
                        variant={form.access_duration_days === String(days) ? "hero" : "secondary"}
                        onClick={() => setForm({ ...form, access_duration_days: String(days) })}
                      >
                        {days} days
                      </Button>
                    ))}
                  </div>
                  <Input
                    id="promo-days"
                    type="number"
                    min={1}
                    max={3650}
                    required
                    value={form.access_duration_days}
                    onChange={(e) => setForm({ ...form, access_duration_days: e.target.value })}
                    placeholder="Custom days"
                    className="bg-background"
                  />
                </div>
              )}

              {form.benefit_type === "subscription_discount" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="promo-discount">Discount Percentage (1–100%) *</Label>
                    <Input
                      id="promo-discount"
                      type="number"
                      min={1}
                      max={100}
                      required
                      value={form.discount_percentage}
                      onChange={(e) => setForm({ ...form, discount_percentage: e.target.value })}
                      className="bg-background"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="promo-discount-window">Discount Validity (Days)</Label>
                    <Input
                      id="promo-discount-window"
                      type="number"
                      min={1}
                      max={365}
                      value={form.access_duration_days}
                      onChange={(e) => setForm({ ...form, access_duration_days: e.target.value })}
                      className="bg-background"
                    />
                  </div>
                </div>
              )}

              {form.benefit_type === "custom_reward" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="promo-custom-label">Custom Reward Label *</Label>
                    <Input
                      id="promo-custom-label"
                      required
                      value={form.custom_reward_label}
                      onChange={(e) => setForm({ ...form, custom_reward_label: e.target.value })}
                      placeholder="e.g. VIP Early Access Pass"
                      maxLength={120}
                      className="bg-background"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="promo-custom-days">Optional Premium Days (0 = none)</Label>
                    <Input
                      id="promo-custom-days"
                      type="number"
                      min={0}
                      max={3650}
                      value={form.access_duration_days}
                      onChange={(e) => setForm({ ...form, access_duration_days: e.target.value })}
                      className="bg-background"
                    />
                  </div>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="promo-start">Start Date (Optional)</Label>
                  <Input
                    id="promo-start"
                    type="datetime-local"
                    value={form.start_date}
                    onChange={(e) => setForm({ ...form, start_date: e.target.value })}
                    className="bg-background"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="promo-expiry">Expiration Date (Optional)</Label>
                  <Input
                    id="promo-expiry"
                    type="datetime-local"
                    value={form.expiration_date}
                    onChange={(e) => setForm({ ...form, expiration_date: e.target.value })}
                    className="bg-background"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="promo-max">Maximum Redemptions (leave blank for Unlimited)</Label>
                <Input
                  id="promo-max"
                  type="number"
                  min={1}
                  value={form.max_redemptions}
                  onChange={(e) => setForm({ ...form, max_redemptions: e.target.value })}
                  placeholder="Unlimited"
                  className="bg-background"
                />
              </div>

              <div className="grid gap-3 rounded-xl border border-border bg-background/50 p-3.5 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-sm">
                  <span>New Users Only</span>
                  <Switch
                    checked={form.new_users_only}
                    onCheckedChange={(checked) => setForm({ ...form, new_users_only: checked })}
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2 text-sm">
                  <span>Active Status</span>
                  <Switch
                    checked={form.is_active}
                    onCheckedChange={(checked) => setForm({ ...form, is_active: checked })}
                  />
                </label>
              </div>

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="hero" disabled={savePromo.isPending}>
                  {savePromo.isPending ? (
                    <>
                      <Loader2 className="size-4 animate-spin" /> Saving…
                    </>
                  ) : form.id ? (
                    "Save Changes"
                  ) : (
                    "Create Promo Code"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Safe Delete Confirmation Modal */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-destructive/40 bg-surface p-5 shadow-card sm:p-6">
            <h2 className="font-display text-2xl tracking-wide">Delete {pendingDelete.code}?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              New users will no longer be able to redeem <strong className="text-foreground">{pendingDelete.code}</strong>. All existing redemption records remain preserved for audit purposes, and active users keep their access until expiry.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPendingDelete(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={deletePromo.isPending}
                onClick={() => deletePromo.mutate(pendingDelete.id)}
              >
                {deletePromo.isPending ? "Deleting…" : "Delete Code"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Revoke Promotional Access Modal */}
      {pendingRevoke && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-destructive/40 bg-surface p-5 shadow-card sm:p-6">
            <h2 className="font-display text-2xl tracking-wide">Revoke Promotional Access?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Immediately end promotional access from <strong className="font-mono text-foreground">{pendingRevoke.promoCode}</strong> for <strong className="text-foreground">{pendingRevoke.userEmail}</strong>. Any active paid subscription on this account will remain unaffected.
            </p>
            <div className="mt-4 space-y-1.5">
              <Label htmlFor="revoke-reason">Reason (optional)</Label>
              <Input
                id="revoke-reason"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="e.g. Abuse or admin override"
                className="bg-background"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPendingRevoke(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={revokeRedemption.isPending}
                onClick={() => revokeRedemption.mutate({ id: pendingRevoke.id, reason: revokeReason })}
              >
                {revokeRedemption.isPending ? "Revoking…" : "Revoke Access"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const StatCard = memo(function StatCard({
  label,
  value,
  icon: Icon,
  tone = "default",
}: {
  label: string;
  value: number;
  icon: typeof Ticket;
  tone?: "default" | "success" | "destructive" | "warning" | "primary" | "muted";
}) {
  const toneClass =
    tone === "success"
      ? "text-success"
      : tone === "destructive"
        ? "text-destructive"
        : tone === "warning"
          ? "text-warning"
          : tone === "primary"
            ? "text-primary"
            : "text-muted-foreground";
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{label}</span>
        <Icon className={`size-4 shrink-0 ${toneClass}`} />
      </div>
      <p className="mt-2 font-display text-3xl leading-none text-foreground">{value}</p>
    </div>
  );
});

const RedemptionStatusBadge = memo(function RedemptionStatusBadge({ status }: { status: string }) {
  const cls =
    status === "active"
      ? "bg-success/15 text-success"
      : status === "applied"
        ? "bg-primary/15 text-primary"
        : status === "revoked"
          ? "bg-destructive/15 text-destructive"
          : "bg-warning/15 text-warning";
  return (
    <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold capitalize ${cls}`}>
      {status}
    </span>
  );
});
