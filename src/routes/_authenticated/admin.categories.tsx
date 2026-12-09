import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  deleteAdminTaxonomyFn,
  renameAdminTaxonomyFn,
  saveAdminTaxonomyFn,
} from "@/lib/admin.functions";
import { categoriesQuery, genresQuery, invalidateCatalogClientAndServer } from "@/lib/catalog";
import { slugify } from "@/lib/admin-upload";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/admin/categories")({ component: AdminCategories });

function Manager({ kind }: { kind: "genres" | "categories" }) {
  const qc = useQueryClient();
  const saveTaxonomy = useServerFn(saveAdminTaxonomyFn);
  const deleteTaxonomy = useServerFn(deleteAdminTaxonomyFn);
  const renameTaxonomy = useServerFn(renameAdminTaxonomyFn);
  const g = useQuery({
    ...genresQuery(),
    enabled: kind === "genres",
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const c = useQuery({
    ...categoriesQuery(),
    enabled: kind === "categories",
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const data: { id: string; name: string }[] = (kind === "genres" ? g.data : c.data) ?? [];
  const [name, setName] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const add = useMutation({
    mutationFn: async () => {
      await saveTaxonomy({ data: { table: kind, name: name.trim(), slug: slugify(name) } });
    },
    onSuccess: () => { setName(""); toast.success("Added"); void invalidateCatalogClientAndServer(qc); },
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: async (id: string) => {
      await deleteTaxonomy({ data: { table: kind, id } });
    },
    onSuccess: () => { toast.success("Removed"); void invalidateCatalogClientAndServer(qc); },
    onError: (e: Error) => toast.error(e.message),
  });
  const rename = async (id: string, value: string) => {
    try {
      await renameTaxonomy({ data: { table: kind, id, name: value } });
      void invalidateCatalogClientAndServer(qc);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to rename");
    }
  };
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-4 text-2xl capitalize sm:text-3xl">{kind}</h2>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) add.mutate(); }} className="mb-4 flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`New ${kind === "genres" ? "genre" : "category"}`} className="min-w-0 flex-1 bg-background" />
        <Button type="submit" variant="hero" className="shrink-0">Add</Button>
      </form>
      <ul className="space-y-2">
        {data.map((item) => (
          <li key={item.id} className="flex items-center gap-2">
            <Input defaultValue={item.name} onBlur={(e) => e.target.value !== item.name && rename(item.id, e.target.value)} className="min-w-0 flex-1 bg-background" />
            <Button size="icon" variant="ghost" className="shrink-0" onClick={() => setPendingDelete({ id: item.id, name: item.name })} aria-label="Delete"><Trash2 className="text-destructive" /></Button>
          </li>
        ))}
      </ul>
      <AlertDialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This {kind === "genres" ? "genre" : "category"} will be removed from the catalog.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!pendingDelete) return;
                del.mutate(pendingDelete.id);
                setPendingDelete(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AdminCategories() {
  return (
    <div className="space-y-6">
      <h1 className="text-3xl sm:text-5xl">Genres & categories</h1>
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-2"><Manager kind="genres" /><Manager kind="categories" /></div>
    </div>
  );
}
