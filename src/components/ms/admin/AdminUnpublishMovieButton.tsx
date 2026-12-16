import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { unpublishCatalogMovieQuickFn } from "@/lib/admin.functions";
import { invalidateCatalogClientAndServer } from "@/lib/catalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type AdminUnpublishMovieButtonProps = {
  title: string;
  movieId?: string | null;
  slug?: string | null;
  munowatchId?: string | null;
  detailPath?: string | null;
  posterUrl?: string | null;
  vjName?: string | null;
  releaseYear?: number | null;
  redirectTo?: "/movies" | "/originals" | "/nollywood";
  size?: "default" | "lg" | "xl";
};

export function AdminUnpublishMovieButton({
  title,
  movieId,
  slug,
  munowatchId,
  detailPath,
  posterUrl,
  vjName,
  releaseYear,
  redirectTo = "/movies",
  size = "lg",
}: AdminUnpublishMovieButtonProps) {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const unpublishQuick = useServerFn(unpublishCatalogMovieQuickFn);

  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  const mutation = useMutation({
    mutationFn: async () => {
      return unpublishQuick({
        data: {
          movieId: movieId ?? null,
          slug: slug ?? null,
          munowatchId: munowatchId ?? null,
          detailPath: detailPath ?? null,
          title,
          posterUrl: posterUrl ?? null,
          vjName: vjName ?? null,
          releaseYear:
            typeof releaseYear === "number" && Number.isFinite(releaseYear) && releaseYear >= 1888
              ? Math.trunc(releaseYear)
              : null,
          reason: reason.trim() || undefined,
        },
      });
    },
    onSuccess: async () => {
      setOpen(false);
      setReason("");
      toast.success(`“${title}” unpublished and hidden from users.`);
      await Promise.all([
        invalidateCatalogClientAndServer(qc),
        qc.invalidateQueries({ queryKey: ["admin-movies"] }),
        qc.invalidateQueries({ queryKey: ["admin-live-movies"] }),
        qc.invalidateQueries({ queryKey: ["axis-home"] }),
        qc.invalidateQueries({ queryKey: ["axis-browse"] }),
        qc.invalidateQueries({ queryKey: ["axis-search"] }),
        qc.invalidateQueries({ queryKey: ["axis-details"] }),
      ]);
      void navigate({ to: redirectTo });
    },
    onError: (err: Error) => {
      toast.error(err.message || "Could not unpublish movie.");
    },
  });

  if (!isAdmin) return null;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={size}
        onClick={() => setOpen(true)}
        className="border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
      >
        <EyeOff className="size-4" />
        Unpublish
      </Button>

      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unpublish “{title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This immediately hides the movie from the homepage, browse pages, search, mobile app,
              and playback for all users. You can republish it anytime from Admin → Movies.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5 py-1">
            <Label htmlFor="unpublish-reason">Reason (optional)</Label>
            <Input
              id="unpublish-reason"
              placeholder="e.g. Unwanted content, broken video, duplicate"
              value={reason}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              className="bg-background"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={mutation.isPending}
              onClick={(e) => {
                e.preventDefault();
                mutation.mutate();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Unpublishing…
                </>
              ) : (
                "Unpublish Movie"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
