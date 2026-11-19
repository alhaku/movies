import { useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Movie } from "@/lib/catalog";
import { MovieCard, MovieCardSkeleton } from "./MovieCard";

export function MovieRow({ title, movies, loading, action }: { title: string; movies: Movie[]; loading?: boolean; action?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: "smooth" });

  if (!loading && movies.length === 0) return null;
  return (
    <section className="group/row relative animate-fade-up">
      <div className="mb-3 flex items-end justify-between px-4 md:px-8">
        <h2 className="text-2xl md:text-3xl">{title}</h2>
        {action}
      </div>
      <div className="relative">
        <button
          onClick={() => scroll(-1)}
          aria-label={`Scroll ${title} left`}
          className="absolute left-0 top-0 z-20 hidden h-full w-10 items-center justify-center bg-gradient-to-r from-background to-transparent opacity-0 transition-opacity group-hover/row:opacity-100 md:flex"
        >
          <ChevronLeft className="size-8" />
        </button>
        <div ref={ref} className="scrollbar-none flex snap-x gap-3 overflow-x-auto px-4 py-3 md:gap-4 md:px-8">
          {loading
            ? Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="w-36 shrink-0 sm:w-44 md:w-48"><MovieCardSkeleton /></div>
              ))
            : movies.map((m) => (
                <div key={m.id} className="w-36 shrink-0 snap-start sm:w-44 md:w-48">
                  <MovieCard movie={m} />
                </div>
              ))}
        </div>
        <button
          onClick={() => scroll(1)}
          aria-label={`Scroll ${title} right`}
          className="absolute right-0 top-0 z-20 hidden h-full w-10 items-center justify-center bg-gradient-to-l from-background to-transparent opacity-0 transition-opacity group-hover/row:opacity-100 md:flex"
        >
          <ChevronRight className="size-8" />
        </button>
      </div>
    </section>
  );
}
