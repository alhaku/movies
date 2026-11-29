import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Clapperboard,
  FolderTree,
  Gift,
  Home,
  LayoutDashboard,
  ListVideo,
  LogOut,
  Menu,
  MonitorSmartphone,
  Radio,
  Search,
  Shield,
  Smartphone,
  Tags,
  User,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Logo } from "./Logo";
import { GlobalSearchBar } from "./GlobalSearchBar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";
import { PremiumCrown, usePremium } from "./Premium";
import { supabase } from "@/integrations/supabase/client";
import { revokeCurrentDeviceOnLogoutFn } from "@/lib/devices.functions";
import { getOrCreateWebDeviceId } from "@/lib/web-device-id";
import { withAuthTimeout } from "@/lib/auth-guard";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "Home", icon: Home },
  { to: "/movies", label: "Movies", icon: Clapperboard },
  { to: "/series", label: "Series", icon: ListVideo },
  { to: "/categories", label: "Categories", icon: FolderTree },
  { to: "/munowatch", label: "VJs & Stats", icon: Radio },
  { to: "/plans", label: "Plans", icon: Tags },
  { to: "/app", label: "Android App", icon: Smartphone },
] as const;

export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  const { user, isAdmin } = useAuth();
  const premium = usePremium();
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => setMenuOpen(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const revokeDeviceFn = useServerFn(revokeCurrentDeviceOnLogoutFn);

  useEffect(() => {
    const on = () => {
      const next = window.scrollY > 20;
      setScrolled((prev) => (prev === next ? prev : next));
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  async function signOut() {
    try {
      const deviceId = await getOrCreateWebDeviceId();
      await withAuthTimeout(revokeDeviceFn({ data: { deviceId } }).catch(() => null), 2500, null);
    } catch {
      // ignore
    }
    const userKeys = new Set([
      "continue",
      "profile",
      "payments",
      "history",
      "watchlist",
      "watchlist-has",
      "subscription",
      "promo-status",
      "viewing-access",
      "is-admin",
      "stream",
      "stream-ep",
      "series-history",
      "my-devices",
      "my-referral-summary",
    ]);
    qc.removeQueries({
      predicate: (q) =>
        Array.isArray(q.queryKey) && typeof q.queryKey[0] === "string" && userKeys.has(q.queryKey[0]),
    });
    await withAuthTimeout(supabase.auth.signOut().catch(() => null), 3000, null);
    void navigate({ to: "/auth", replace: true });
  }

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-50 transition-colors duration-200",
        scrolled
          ? "border-b border-border bg-background/95 md:backdrop-blur-sm"
          : "bg-gradient-to-b from-background/95 to-transparent",
      )}
    >
      <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-2 px-3 sm:gap-4 sm:px-4 md:px-8 lg:gap-6">
        <Logo className="shrink-0" />
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main navigation">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              activeOptions={{ exact: n.to === "/", includeSearch: false }}
              className="rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
              activeProps={{ className: "text-foreground font-semibold" }}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
          <GlobalSearchBar />
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="glass"
                  size="icon"
                  aria-label="Account menu"
                  className="relative size-10"
                >
                  <User className="size-5" />
                  {premium && <PremiumCrown className="absolute -right-1 -top-1.5 text-sm" />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="flex items-center gap-1.5 truncate">
                  {premium && <PremiumCrown />}
                  <span className="truncate">{user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate({ to: "/account" })}>
                  <LayoutDashboard className="mr-2 size-4" /> My account
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => navigate({ to: "/account", search: { tab: "referrals" } })}
                >
                  <Gift className="mr-2 size-4 text-primary" /> Refer &amp; Earn
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => navigate({ to: "/account", search: { tab: "devices" } })}
                >
                  <MonitorSmartphone className="mr-2 size-4" /> My Devices
                </DropdownMenuItem>
                {isAdmin && (
                  <DropdownMenuItem onClick={() => navigate({ to: "/admin" })}>
                    <Shield className="mr-2 size-4" /> Admin dashboard
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={signOut}>
                  <LogOut className="mr-2 size-4" /> Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button asChild variant="hero" size="sm" className="hidden sm:inline-flex">
              <Link to="/auth" activeOptions={{ includeSearch: false }} activeProps={{ className: "" }}>
                Login
              </Link>
            </Button>
          )}
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-10 lg:hidden"
                aria-label="Open menu"
              >
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="flex w-72 max-w-[85vw] flex-col p-5">
              <SheetTitle className="sr-only">Navigation menu</SheetTitle>
              <div className="mb-4 border-b border-border pb-4 pr-8">
                <Logo />
                {user && (
                  <p className="mt-2 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    {premium && <PremiumCrown />}
                    <span className="truncate">{user.email}</span>
                  </p>
                )}
              </div>
              <nav
                className="flex flex-1 flex-col gap-1 overflow-y-auto"
                aria-label="Mobile navigation"
              >
                {NAV.map((n) => (
                  <Link
                    onClick={close}
                    key={n.to}
                    to={n.to}
                    activeOptions={{ exact: n.to === "/", includeSearch: false }}
                    className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    activeProps={{ className: "bg-accent text-foreground font-semibold" }}
                  >
                    <n.icon className="size-4 shrink-0" />
                    {n.label}
                  </Link>
                ))}
                <Link
                  onClick={close}
                  to="/search"
                  search={{}}
                  className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  activeProps={{ className: "bg-accent text-foreground font-semibold" }}
                >
                  <Search className="size-4 shrink-0" />
                  Search
                </Link>
                {user && (
                  <>
                    <div className="my-2 border-t border-border" />
                    <Link
                      onClick={close}
                      to="/account"
                      className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      activeProps={{ className: "bg-accent text-foreground font-semibold" }}
                    >
                      <LayoutDashboard className="size-4 shrink-0" />
                      My account
                    </Link>
                    <Link
                      onClick={close}
                      to="/account"
                      search={{ tab: "referrals" }}
                      className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <Gift className="size-4 shrink-0 text-primary" />
                      Refer &amp; Earn
                    </Link>
                    <Link
                      onClick={close}
                      to="/account"
                      search={{ tab: "devices" }}
                      className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <MonitorSmartphone className="size-4 shrink-0" />
                      My Devices
                    </Link>
                    {isAdmin && (
                      <Link
                        onClick={close}
                        to="/admin"
                        className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        activeProps={{ className: "bg-accent text-foreground font-semibold" }}
                      >
                        <Shield className="size-4 shrink-0" />
                        Admin dashboard
                      </Link>
                    )}
                  </>
                )}
              </nav>
              <div className="mt-4 border-t border-border pt-4">
                {user ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-[44px] w-full justify-center"
                    onClick={() => {
                      close();
                      void signOut();
                    }}
                  >
                    <LogOut className="size-4" /> Log out
                  </Button>
                ) : (
                  <Button asChild variant="hero" className="min-h-[44px] w-full">
                    <Link onClick={close} to="/auth">
                      Login / Register
                    </Link>
                  </Button>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
