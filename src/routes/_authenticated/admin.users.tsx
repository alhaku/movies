import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { getAdminUsersFn, setUserAdminRoleFn } from "@/lib/admin.functions";
import { formatDate } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ms/PageHeader";

export const Route = createFileRoute("/_authenticated/admin/users")({ component: AdminUsers });

function AdminUsers() {
  const qc = useQueryClient();
  const { userId } = Route.useRouteContext();
  const fetchUsers = useServerFn(getAdminUsersFn);
  const setUserRole = useServerFn(setUserAdminRoleFn);
  const [q, setQ] = useState("");
  const { data, isLoading } = useQuery({
    queryKey: ["admin-users"],
    queryFn: async () => {
      const res = await fetchUsers();
      return res.profiles.map((u) => ({
        ...u,
        isAdmin: res.roles.some((x) => x.user_id === u.id && x.role === "admin"),
        sub: res.subs.find((x) => x.user_id === u.id),
      }));
    },
  });
  const toggle = useMutation({
    mutationFn: async ({ id, admin }: { id: string; admin: boolean }) => {
      await setUserRole({ data: { targetUserId: id, makeAdmin: admin } });
    },
    onSuccess: () => {
      toast.success("Role updated");
      void qc.invalidateQueries({ queryKey: ["admin-users"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  if (isLoading) return <Spinner />;
  const now = new Date().toISOString();
  const list = (data ?? []).filter((u) =>
    `${u.full_name} ${u.email} ${u.phone}`.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl sm:text-5xl">Users</h1>
        <Input
          placeholder="Search users…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full bg-surface sm:w-60"
        />
      </div>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-surface text-left text-muted-foreground">
            <tr>
              <th className="p-3">Name</th>
              <th className="p-3">Email</th>
              <th className="p-3">Phone</th>
              <th className="p-3">Joined</th>
              <th className="p-3">Subscription</th>
              <th className="p-3">Admin</th>
            </tr>
          </thead>
          <tbody>
            {list.map((u) => {
              const active = u.sub && u.sub.expires_at > now;
              return (
                <tr key={u.id} className="border-t border-border">
                  <td className="p-3 font-semibold">{u.full_name || "—"}</td>
                  <td className="p-3">{u.email}</td>
                  <td className="p-3">{u.phone || "—"}</td>
                  <td className="p-3">{formatDate(u.created_at)}</td>
                  <td className="p-3">
                    {u.sub ? (
                      <span className={active ? "text-success" : "text-destructive"}>
                        {(u.sub.subscription_plans as { name: string } | null)?.name} ·{" "}
                        {active ? "until" : "expired"} {formatDate(u.sub.expires_at)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">None</span>
                    )}
                  </td>
                  <td className="p-3">
                    <Switch
                      checked={u.isAdmin}
                      disabled={u.id === userId || toggle.isPending}
                      onCheckedChange={(v) => toggle.mutate({ id: u.id, admin: v })}
                      aria-label="Admin role"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
