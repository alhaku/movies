import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { categoriesQuery, genresQuery } from "@/lib/catalog";
import { slugify } from "@/lib/admin-upload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/_authenticated/admin/categories")({ component: AdminCategories });

function Manager({ kind }: { kind: "genres" | "categories" }) {
  const qc = useQueryClient();
  const g = useQuery(genresQuery());
  const c = useQuery(categoriesQuery());
  const data: { id: string; name: string }[] = (kind === "genres" ? g.data : c.data) ?? [];
  const [name, setName] = useState("");
  const add = useMutation({
    mutationFn: async () => { const r = await supabase.from(kind).insert({ name: name.trim(), slug: slugify(name) }); if (r.error) throw r.error; },
    onSuccess: () => { setName(""); toast.success("Added"); qc.invalidateQueries({ queryKey: [kind] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: async (id: string) => { const r = await supabase.from(kind).delete().eq("id", id); if (r.error) throw r.error; },
    onSuccess: () => { toast.success("Removed"); qc.invalidateQueries({ queryKey: [kind] }); qc.invalidateQueries({ queryKey: ["movies"] }); },
  });
  const rename = async (id: string, value: string) => {
    const r = await supabase.from(kind).update({ name: value }).eq("id", id);
    if (r.error) toast.error(r.error.message); else qc.invalidateQueries({ queryKey: [kind] });
  };
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-4 text-2xl capitalize sm:text-3xl">{kind}</h2>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) add.mutate(); }} className="mb-4 flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`New ${kind === "genres" ? "genre" : "category"}`} className="min-w-0 flex-1 bg-background" />
        <Button type="submit" variant="hero" className="shrink-0">Add</Button>
      </form>
      <ul className="space-y-2">
        {data.map((g) => (
          <li key={g.id} className="flex items-center gap-2">
            <Input defaultValue={g.name} onBlur={(e) => e.target.value !== g.name && rename(g.id, e.target.value)} className="min-w-0 flex-1 bg-background" />
            <Button size="icon" variant="ghost" className="shrink-0" onClick={() => confirm(`Delete ${g.name}?`) && del.mutate(g.id)} aria-label="Delete"><Trash2 className="text-destructive" /></Button>
          </li>
        ))}
      </ul>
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
