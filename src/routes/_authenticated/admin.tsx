import { createFileRoute, Link, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import {
  BarChart3,
  Clapperboard,
  Cloud,
  CreditCard,
  FolderTree,
  Gauge,
  Gift,
  Globe,
  Home,
  ListVideo,
  Menu,
  MonitorSmartphone,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tags,
  Ticket,
  Users,
  Wrench,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { verifyAdminSessionFn } from "@/lib/admin.functions";
import { AdminMfaGate } from "@/components/ms/admin/AdminMfaGate";
import { Logo } from "@/components/ms/Logo";

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: async () => {
    try {
      const adminSession = await verifyAdminSessionFn();
      if (!adminSession.isAdmin) {
        if (typeof window !== "undefined") {
          const res = await fetch("/api/maintenance/status", { cache: "no-store" }).catch(() => null);
          if (res?.ok) {
            const st = (await res.json().catch(() => null)) as { maintenance_enabled?: boolean } | null;
            if (st?.maintenance_enabled) {
              throw redirect({ to: "/maintenance" });
            }
          }
        }
        throw redirect({ to: "/" });
      }
      return { adminSession };
    } catch (err) {
      if (err && typeof err === "object" && "to" in err) throw err;
      throw redirect({ to: "/auth", search: { redirect: "/admin" } });
    }
  },
  head: () => ({
    meta: [{ title: "Admin — MovieStream" }, { name: "robots", content: "noindex" }],
  }),
  component: AdminLayout,
});

const NAV = [
  { to: "/admin", label: "Overview", icon: BarChart3, exact: true },
  { to: "/admin/maintenance", label: "Maintenance Mode", icon: Wrench },
  { to: "/admin/security", label: "Security Events", icon: ShieldAlert },
  { to: "/admin/performance", label: "Web Vitals", icon: Gauge },
  { to: "/admin/movies", label: "Movies", icon: Clapperboard },
  { to: "/admin/streaming", label: "Direct CDN Streaming", icon: Cloud },
  { to: "/admin/series", label: "Series & episodes", icon: ListVideo },
  { to: "/admin/categories", label: "Genres & categories", icon: FolderTree },
  { to: "/admin/users", label: "Users", icon: Users },
  { to: "/admin/payments", label: "Payments", icon: CreditCard },
  { to: "/admin/plans", label: "Plans", icon: Tags },
  { to: "/admin/promo-codes", label: "Promo Codes", icon: Ticket },
  { to: "/admin/referrals", label: "Referral Management", icon: Gift },
  { to: "/admin/devices", label: "Device Management", icon: MonitorSmartphone },
  { to: "/admin/munowatch", label: "Munowatch Auto-Sync", icon: Radio },
  { to: "/admin/yocinema", label: "YOCINEMA (Translated)", icon: RefreshCw },
  { to: "/admin/non-translated", label: "Non-Translated API", icon: Globe },
  { to: "/admin/android-app", label: "Android App Management", icon: Smartphone },
] as const;

function NavLinks({ collapsed = false, onPick }: { collapsed?: boolean; onPick?: () => void }) {
  return (
    <nav className="shrink-0 space-y-1">
      {NAV.map((n) => (
        <Link
          key={n.to}
          to={n.to}
          onClick={onPick}
          title={n.label}
          activeOptions={{ exact: "exact" in n }}
          className={cn(
            "flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
            collapsed && "justify-center px-0",
          )}
          activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground font-semibold" }}
        >
          <n.icon className="size-4 shrink-0" /> {!collapsed && n.label}
        </Link>
      ))}
    </nav>
  );
}

function AdminLayout() {
  const router = useRouter();
  const { adminSession } = Route.useRouteContext();
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const [mfaSetupOpen, setMfaSetupOpen] = useState(false);

  const handleMfaComplete = async () => {
    setMfaSetupOpen(false);
    await router.invalidate();
  };

  return (
    <div className="flex min-h-[100dvh] w-full overflow-x-clip">
      <aside
        className={cn(
          "sticky top-0 hidden h-[100dvh] shrink-0 flex-col overflow-y-auto overflow-x-hidden overscroll-y-contain border-r border-sidebar-border bg-sidebar p-4 transition-[width] md:flex",
          collapsed ? "w-16 px-2" : "w-64",
        )}
      >
        <div
          className={cn(
            "mb-8 flex shrink-0 items-center",
            collapsed ? "justify-center" : "justify-between px-2",
          )}
        >
          {!collapsed && <Logo />}
          <button
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </button>
        </div>
        <NavLinks collapsed={collapsed} />
        <div className="mt-auto shrink-0 space-y-1 pt-3">
          {adminSession.mfaSupported && (
            <button
              type="button"
              onClick={() => !adminSession.hasVerifiedMfa && setMfaSetupOpen(true)}
              title={adminSession.hasVerifiedMfa ? "2FA Active (AAL2)" : "Enable Admin 2FA"}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-xs transition-colors",
                adminSession.hasVerifiedMfa
                  ? "text-success"
                  : "text-warning hover:bg-sidebar-accent",
                collapsed && "justify-center px-0",
              )}
            >
              <ShieldCheck className="size-4 shrink-0" />
              {!collapsed &&
                (adminSession.hasVerifiedMfa ? "Admin 2FA Active" : "Enable Admin 2FA")}
            </button>
          )}
          <Link
            to="/"
            title="Back to site"
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground",
              collapsed && "justify-center px-0",
            )}
          >
            <Home className="size-4" /> {!collapsed && "Back to site"}
          </Link>
        </div>
      </aside>
      <div className="min-w-0 flex-1 overflow-x-clip">
        <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-background/95 px-3 py-2.5 backdrop-blur md:hidden">
          <button
            onClick={() => setOpen(true)}
            aria-label="Open admin menu"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-md hover:bg-accent"
          >
            <Menu className="size-5" />
          </button>
          <Logo />
        </div>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="left"
            className="w-72 max-w-[85vw] overflow-y-auto overflow-x-hidden overscroll-y-contain bg-sidebar p-4"
          >
            <SheetTitle className="sr-only">Admin menu</SheetTitle>
            <Logo className="mb-6 px-2" />
            <NavLinks onPick={() => setOpen(false)} />
            <Link
              to="/"
              onClick={() => setOpen(false)}
              className="mt-4 flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
            >
              <Home className="size-4 shrink-0" /> Back to site
            </Link>
          </SheetContent>
        </Sheet>
        <div className="p-3 sm:p-4 md:p-8">
          {adminSession.mfaRequired ? (
            <AdminMfaGate
              hasVerifiedMfa={adminSession.hasVerifiedMfa}
              onVerified={handleMfaComplete}
            />
          ) : (
            <Outlet />
          )}
        </div>
      </div>

      <Dialog open={mfaSetupOpen} onOpenChange={setMfaSetupOpen}>
        <DialogContent className="max-w-md border-border bg-background p-0">
          <DialogHeader className="sr-only">
            <DialogTitle>Enable Admin Two-Factor Authentication</DialogTitle>
          </DialogHeader>
          <AdminMfaGate
            hasVerifiedMfa={adminSession.hasVerifiedMfa}
            onVerified={handleMfaComplete}
            title="Enable Admin 2FA"
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
