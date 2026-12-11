import { Check, Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { buildAuthRedirectSearch, savePendingAuthIntent } from "@/lib/auth-guard";
import { getWatchlistStatusFn, toggleWatchlistFn } from "@/lib/watchlist.functions";

export function WatchlistButton({ movieId, movieSlug }: { movieId: string; movieSlug?: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: inList = false } = useQuery({
    queryKey: ["watchlist-has", user?.id, movieId, movieSlug ?? ""],
    enabled: !!user,
    queryFn: async () => {
      const res = await getWatchlistStatusFn({
        data: movieSlug ? { movieId, movieSlug } : { movieId },
      });
      return res.inWatchlist;
    },
  });
  const m = useMutation({
    mutationFn: async () =>
      toggleWatchlistFn({
        data: movieSlug ? { movieId, movieSlug } : { movieId },
      }),
    onSuccess: (res) => {
      toast.success(res.inWatchlist ? "Added to your watchlist" : "Removed from your watchlist");
      qc.setQueryData(["watchlist-has", user?.id, movieId, movieSlug ?? ""], res.inWatchlist);
      qc.invalidateQueries({ queryKey: ["watchlist-has"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e: Error) => toast.error(e.message || "Could not update your watchlist"),
  });
  return (
    <Button
      variant="glass"
      size="xl"
      disabled={m.isPending}
      onClick={() => {
        if (user) {
          m.mutate();
          return;
        }
        const redirect = typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/";
        savePendingAuthIntent({ redirect, movieId });
        void navigate({ to: "/auth", search: buildAuthRedirectSearch({ redirect, movieId }) });
      }}
    >
      {inList ? <Check /> : <Plus />} {inList ? "In my list" : "My list"}
    </Button>
  );
}
