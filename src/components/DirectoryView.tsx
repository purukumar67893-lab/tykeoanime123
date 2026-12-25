import React, { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AnimeCardItem, DirectoryFilters } from '../types/anime';
import { api } from '../services/api';
import { AnimeCard } from './AnimeCard';

interface DirectoryViewProps {
  heading?: string;
  subtitle?: string;
  onSelectAnime: (item: AnimeCardItem) => void;
  isBookmarked: (slug: string) => boolean;
  onToggleBookmark: (item: AnimeCardItem) => void;
  initialFilters?: Partial<DirectoryFilters>;
}

export const DirectoryView: React.FC<DirectoryViewProps> = ({
  heading = 'Browse Anime',
  subtitle = 'Filter the full catalog by genre, format, status, and audio.',
  onSelectAnime,
  isBookmarked,
  onToggleBookmark,
  initialFilters,
}) => {
  const [filters, setFilters] = useState<DirectoryFilters>({
    page: 1,
    order: 'popular',
    status: '',
    type: '',
    sub: '',
    genre: '',
    ...initialFilters,
  });

  // Sync when dock switches between Movies / TV Shows / Browse / genre click
  useEffect(() => {
    setFilters({
      page: 1,
      order: 'popular',
      status: '',
      type: initialFilters?.type || '',
      sub: initialFilters?.sub || '',
      genre: initialFilters?.genre || '',
    });
  }, [initialFilters?.type, initialFilters?.genre, initialFilters?.sub]);

  const [items, setItems] = useState<AnimeCardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasNext, setHasNext] = useState(false);
  const [genres, setGenres] = useState<{ slug: string; name: string }[]>([]);

  useEffect(() => {
    api.getGenres().then(setGenres).catch(() => {});
  }, []);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setError(null);

    api
      .getDirectory(filters)
      .then((data) => {
        if (!isMounted) return;
        setItems(data.items);
        setHasNext(data.hasNext);
      })
      .catch((err) => {
        if (!isMounted) return;
        setError(err.message || 'Failed to fetch catalog items');
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [filters]);

  const updateFilter = (key: keyof DirectoryFilters, value: string) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      page: 1,
    }));
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-7 px-5 sm:px-8 lg:px-12 pt-24 sm:pt-28 pb-16">
      {/* Header + Segmented Sort Pills */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div>
          <span className="text-xs font-bold uppercase tracking-[0.09em] text-sky-400">
            Catalog
          </span>
          <h1 className="mt-1 text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            {heading}
          </h1>
          <p className="mt-1 text-sm text-white/55">{subtitle}</p>
        </div>

        <div className="flex items-center gap-1 rounded-full bg-white/[0.05] border border-white/10 p-1 overflow-x-auto no-scrollbar self-start md:self-auto">
          {[
            { id: 'popular', label: 'Popular' },
            { id: 'update', label: 'Updated' },
            { id: 'rating', label: 'Top Rated' },
            { id: 'title', label: 'A–Z' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => updateFilter('order', opt.id)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                filters.order === opt.id
                  ? 'bg-white text-black shadow-sm'
                  : 'text-white/70 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Filter Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-2xl bg-white/[0.035] border border-white/[0.08] p-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/45">Genre</span>
          <select
            value={filters.genre}
            onChange={(e) => updateFilter('genre', e.target.value)}
            className="rounded-xl border border-white/10 bg-[#0d1016] px-3 py-2.5 text-xs font-medium text-white focus:border-sky-400 focus:outline-none cursor-pointer"
          >
            <option value="">All Genres</option>
            {genres.map((g) => (
              <option key={g.slug} value={g.slug}>
                {g.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/45">Format</span>
          <select
            value={filters.type}
            onChange={(e) => updateFilter('type', e.target.value)}
            className="rounded-xl border border-white/10 bg-[#0d1016] px-3 py-2.5 text-xs font-medium text-white focus:border-sky-400 focus:outline-none cursor-pointer"
          >
            <option value="">All Formats</option>
            <option value="tv">TV Series</option>
            <option value="movie">Movies</option>
            <option value="ova">OVA</option>
            <option value="special">Special</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/45">Status</span>
          <select
            value={filters.status}
            onChange={(e) => updateFilter('status', e.target.value)}
            className="rounded-xl border border-white/10 bg-[#0d1016] px-3 py-2.5 text-xs font-medium text-white focus:border-sky-400 focus:outline-none cursor-pointer"
          >
            <option value="">All Statuses</option>
            <option value="ongoing">Airing</option>
            <option value="completed">Completed</option>
            <option value="upcoming">Upcoming</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/45">Audio</span>
          <select
            value={filters.sub}
            onChange={(e) => updateFilter('sub', e.target.value)}
            className="rounded-xl border border-white/10 bg-[#0d1016] px-3 py-2.5 text-xs font-medium text-white focus:border-sky-400 focus:outline-none cursor-pointer"
          >
            <option value="">All Audio</option>
            <option value="sub">Subtitled</option>
            <option value="dub">Dubbed</option>
          </select>
        </label>
      </div>

      {/* Results Grid */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-2">
              <div className="aspect-[2/3] w-full animate-pulse rounded-2xl bg-white/[0.06]" />
              <div className="h-3.5 w-3/4 animate-pulse rounded bg-white/[0.06]" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-white/[0.04]" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-12 text-center">
          <p className="text-sm text-rose-400 mb-4">{error}</p>
          <button
            type="button"
            onClick={() => setFilters({ ...filters })}
            className="rounded-full bg-white px-6 py-2.5 text-xs font-bold text-black hover:bg-white/90 cursor-pointer"
          >
            Try Again
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center text-sm text-white/50">
          No anime titles found for these filters.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
            {items.map((item, idx) => (
              <AnimeCard
                key={`${item.slug}-${idx}`}
                item={item}
                onSelect={onSelectAnime}
                isBookmarked={isBookmarked(item.slug)}
                onToggleBookmark={onToggleBookmark}
              />
            ))}
          </div>

          <div className="mt-6 flex items-center justify-center gap-4 border-t border-white/[0.06] pt-8">
            <button
              type="button"
              disabled={filters.page <= 1}
              onClick={() => {
                setFilters((prev) => ({ ...prev, page: prev.page - 1 }));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`glass-btn inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-xs font-semibold transition-all ${
                filters.page > 1
                  ? 'text-white cursor-pointer'
                  : 'opacity-40 cursor-not-allowed text-white/50'
              }`}
            >
              <ChevronLeft className="h-4 w-4" />
              <span>Previous</span>
            </button>

            <span className="text-xs font-semibold text-white/60 tabular-nums">
              Page {filters.page}
            </span>

            <button
              type="button"
              disabled={!hasNext}
              onClick={() => {
                setFilters((prev) => ({ ...prev, page: prev.page + 1 }));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 text-xs font-bold transition-all ${
                hasNext
                  ? 'bg-white text-black hover:bg-white/90 cursor-pointer'
                  : 'glass-btn opacity-40 cursor-not-allowed text-white/50'
              }`}
            >
              <span>Next</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </>
      )}
    </div>
  );
};
