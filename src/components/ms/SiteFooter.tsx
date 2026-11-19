import { Link } from "@tanstack/react-router";
import { Logo } from "./Logo";

const LINKS = [
  { to: "/about", label: "About Us" },
  { to: "/contact", label: "Contact Us" },
  { to: "/plans", label: "Subscription Plans" },
  { to: "/help", label: "Help & Support" },
  { to: "/terms", label: "Terms & Conditions" },
  { to: "/privacy", label: "Privacy Policy" },
] as const;

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-border bg-surface">
      <div className="mx-auto grid max-w-[1600px] gap-10 px-4 py-14 md:grid-cols-[1.2fr_2fr] md:px-8">
        <div className="space-y-4">
          <Logo />
          <p className="max-w-sm text-sm text-muted-foreground">
            Premium movies and series, streaming in Uganda and beyond. Pay easily with mobile money in UGX.
          </p>
        </div>
        <nav className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {LINKS.map((l) => (
            <Link key={l.to} to={l.to} className="text-sm text-muted-foreground transition-colors hover:text-foreground">
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} MovieStream. All rights reserved.
      </div>
    </footer>
  );
}
