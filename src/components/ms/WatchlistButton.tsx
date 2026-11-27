import { Check, Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { buildAuthRedirectSearch, savePendingAuthIntent } from "@/lib/auth-guard";

export function WatchlistButton({ movieId }: { movieId: string }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: inList = false } = useQuery({
    queryKey: ["watchlist-has", user?.id, movieId],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from("watchlist").select("id").eq("user_id", user!.id).eq("movie_id", movieId).maybeSingle();
      return !!data;
    },
  });
  const m = useMutation({
    mutationFn: async () => {
      if (inList) {
        const { error } = await supabase.from("watchlist").delete().eq("user_id", user!.id).eq("movie_id", movieId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("watchlist").insert({ user_id: user!.id, movie_id: movieId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(inList ? "Removed from your watchlist" : "Added to your watchlist");
      qc.invalidateQueries({ queryKey: ["watchlist-has"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e: Error) => toast.error(e.message),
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
