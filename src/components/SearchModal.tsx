import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Flame } from 'lucide-react';
import { AnimeCardItem } from '../types/anime';
import { api } from '../services/api';
import { AnimeCard } from './AnimeCard';

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAnime: (item: AnimeCardItem) => void;
  isBookmarked: (slug: string) => boolean;
  onToggleBookmark: (item: AnimeCardItem) => void;
}

const POPULAR_QUERIES = [
  'One Piece',
  'Black Clover',
  'Naruto',
  'Bleach',
  'Attack on Titan',
  'Jujutsu Kaisen',
  'Demon Slayer',
  'Solo Leveling',
];

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  onSelectAnime,
  isBookmarked,
  onToggleBookmark,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AnimeCardItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 60);
    } else {
      setQuery('');
      setResults([]);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const orig = window.getComputedStyle(document.body).overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = orig;
    };
  }, [isOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }

    const timer = setTimeout(() => {
      setLoading(true);
      setError(null);
      api
        .searchAnime(query.trim())
        .then((data) => setResults(data.items))
        .catch((err) => setError(err.message || 'Search failed'))
        .finally(() => setLoading(false));
    }, 320);

    return () => clearTimeout(timer);
  }, [query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/80 backdrop-blur-xl p-4 sm:p-6 pt-14 sm:pt-20 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-3xl overflow-hidden rounded-3xl border border-white/15 bg-[#0a0d13]/95 shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center border-b border-white/[0.08] px-5 py-4 sm:px-6">
          <Search className="mr-3 h-5 w-5 shrink-0 text-sky-400" />
          <input
            ref={inputRef}
            type="text"
            placeholder="Search anime titles, movies, seasons..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="flex-1 bg-transparent text-sm sm:text-base text-white placeholder:text-white/40 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="mr-2 rounded-full p-1.5 text-white/50 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs font-semibold text-white/70 hover:text-white cursor-pointer"
          >
            Esc
          </button>
        </div>

        {/* Trending Queries */}
        {!query && (
          <div className="p-6">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white/50">
              <Flame className="h-3.5 w-3.5 text-sky-400" />
              <span>Trending Searches</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {POPULAR_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQuery(q)}
                  className="rounded-full border border-white/12 bg-white/[0.05] px-4 py-1.5 text-xs font-medium text-white/80 hover:bg-white hover:text-black transition-all cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Results */}
        {query && (
          <div className="max-h-[62vh] overflow-y-auto p-6">
            {loading ? (
              <div className="flex flex-col items-center justify-center gap-3 py-12">
                <div className="h-7 w-7 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
                <span className="text-xs text-white/50">Searching TokyoAnime...</span>
              </div>
            ) : error ? (
              <div className="py-8 text-center text-xs text-rose-400">{error}</div>
            ) : results.length > 0 ? (
              <div>
                <p className="mb-4 text-xs font-semibold text-white/50 tabular-nums">
                  {results.length} results for &ldquo;{query}&rdquo;
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                  {results.map((item, idx) => (
                    <AnimeCard
                      key={`${item.slug}-${idx}`}
                      item={item}
                      onSelect={(chosen) => {
                        onClose();
                        onSelectAnime(chosen);
                      }}
                      isBookmarked={isBookmarked(item.slug)}
                      onToggleBookmark={onToggleBookmark}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-white/50">
                No anime found matching &ldquo;{query}&rdquo;.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
