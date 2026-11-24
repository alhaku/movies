import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { ReferAndEarnPanel } from "@/components/ms/ReferAndEarnPanel";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/referrals")({
  head: () => ({
    meta: [
      { title: "Refer & Earn — MovieStream" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ReferralsPage,
});

function ReferralsPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-12 pt-22 sm:pt-24 md:px-8 md:pt-28">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">Movie Room Rewards</p>
          <h1 className="text-3xl sm:text-5xl">Refer &amp; Earn</h1>
        </div>
        <Button asChild variant="secondary">
          <Link to="/account">
            <ArrowLeft className="size-4" /> Back to account
          </Link>
        </Button>
      </div>
      <ReferAndEarnPanel />
    </div>
  );
}
