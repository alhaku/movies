import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatDate } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/_authenticated/admin/users")({ component: AdminUsers });

function AdminUsers() {
  const qc = useQueryClient();
  const { userId } = Route.useRouteContext();
  const [q, setQ] = useState("");
  const { data, isLoading } = useQuery({
    queryKey: ["admin-users"],
    queryFn: async () => {
      const [p, r, s] = await Promise.all([
        supabase.from("profiles").select("*").order("created_at", { ascending: false }),
        supabase.from("user_roles").select("user_id, role"),
        supabase.from("subscriptions").select("user_id, expires_at, subscription_plans(name)").order("expires_at", { ascending: false }),
      ]);
      return (p.data ?? []).map((u) => ({
        ...u,
        isAdmin: (r.data ?? []).some((x) => x.user_id === u.id && x.role === "admin"),
        sub: (s.data ?? []).find((x) => x.user_id === u.id),
      }));
    },
  });
  const toggle = useMutation({
    mutationFn: async ({ id, admin }: { id: string; admin: boolean }) => {
      const r = admin ? await supabase.from("user_roles").insert({ user_id: id, role: "admin" }) : await supabase.from("user_roles").delete().eq("user_id", id).eq("role", "admin");
      if (r.error) throw r.error;
    },
    onSuccess: () => { toast.success("Role updated"); qc.invalidateQueries({ queryKey: ["admin-users"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (isLoading) return <Spinner />;
  const now = new Date().toISOString();
  const list = (data ?? []).filter((u) => `${u.full_name} ${u.email} ${u.phone}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-3xl sm:text-5xl">Users</h1><Input placeholder="Search users…" value={q} onChange={(e) => setQ(e.target.value)} className="w-full bg-surface sm:w-60" /></div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-surface text-left text-muted-foreground"><tr><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Phone</th><th className="p-3">Joined</th><th className="p-3">Subscription</th><th className="p-3">Admin</th></tr></thead>
          <tbody>
            {list.map((u) => {
              const active = u.sub && u.sub.expires_at > now;
              return (
                <tr key={u.id} className="border-t border-border">
                  <td className="p-3 font-semibold">{u.full_name || "—"}</td>
                  <td className="p-3">{u.email}</td>
                  <td className="p-3">{u.phone || "—"}</td>
                  <td className="p-3">{formatDate(u.created_at)}</td>
                  <td className="p-3">{u.sub ? <span className={active ? "text-success" : "text-destructive"}>{(u.sub.subscription_plans as { name: string } | null)?.name} · {active ? "until" : "expired"} {formatDate(u.sub.expires_at)}</span> : <span className="text-muted-foreground">None</span>}</td>
                  <td className="p-3"><Switch checked={u.isAdmin} disabled={u.id === userId} onCheckedChange={(v) => toggle.mutate({ id: u.id, admin: v })} aria-label="Admin role" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
