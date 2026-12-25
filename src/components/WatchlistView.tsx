import React, { useState, useEffect } from 'react';
import { Bookmark, Heart, History, Trash2, Play, Film, Clock } from 'lucide-react';
import { BookmarkItem, WatchHistoryItem, AnimeCardItem } from '../types/anime';
import { storage } from '../services/api';

interface WatchlistViewProps {
  onSelectAnime: (item: AnimeCardItem) => void;
  onSelectEpisode: (episodeSlugOrUrl: string) => void;
  onUpdateBookmarks: () => void;
}

export const WatchlistView: React.FC<WatchlistViewProps> = ({
  onSelectAnime,
  onSelectEpisode,
  onUpdateBookmarks,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'bookmarks' | 'favorites' | 'history'>('bookmarks');
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [favorites, setFavorites] = useState<BookmarkItem[]>([]);
  const [history, setHistory] = useState<WatchHistoryItem[]>([]);

  const loadData = () => {
    setBookmarks(storage.getBookmarks());
    setFavorites(storage.getFavorites());
    setHistory(storage.getHistory());
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleRemoveBookmark = (slug: string) => {
    storage.toggleBookmark({ slug, title: '', poster: '' });
    loadData();
    onUpdateBookmarks();
  };

  const handleRemoveFavorite = (slug: string) => {
    storage.toggleFavorite({ slug, title: '', poster: '' });
    loadData();
  };

  const handleClearHistory = () => {
    storage.clearHistory();
    loadData();
  };

  const renderSavedGrid = (list: BookmarkItem[], onRemove: (slug: string) => void, emptyLabel: string, emptyHint: string) => {
    if (list.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] px-6 py-24 text-center">
          {emptyLabel.includes('Favorite') ? (
            <Heart className="mb-3 h-10 w-10 text-white/25" />
          ) : (
            <Bookmark className="mb-3 h-10 w-10 text-white/25" />
          )}
          <h2 className="text-base font-bold text-white">{emptyLabel}</h2>
          <p className="mt-1 max-w-sm text-xs text-white/50">{emptyHint}</p>
        </div>
      );
    }

    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
        {list.map((item) => (
          <div
            key={item.slug}
            onClick={() =>
              onSelectAnime({
                title: item.title,
                slug: item.slug,
                href: `/anime/${item.slug}/`,
                image: item.poster,
                type: item.type,
                subType: item.subType,
              })
            }
            className="group relative flex flex-col cursor-pointer"
          >
            <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] transition-all group-hover:ring-white/25 group-hover:-translate-y-1">
              {item.poster ? (
                <img
                  src={item.poster}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-white/25">
                  <Film className="h-8 w-8" />
                </div>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(item.slug);
                }}
                title="Remove"
                aria-label="Remove item"
                className="absolute top-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white/80 backdrop-blur-md hover:bg-rose-500 hover:text-white transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2.5 px-0.5">
              <h3 className="line-clamp-1 text-sm font-semibold text-white/95 group-hover:text-sky-400 transition-colors">
                {item.title}
              </h3>
              <p className="mt-0.5 text-xs text-white/50">{item.type || 'Anime'}</p>
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-7 px-5 sm:px-8 lg:px-12 pt-24 sm:pt-28 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
        <div>
          <span className="text-xs font-bold uppercase tracking-[0.09em] text-sky-400">
            Personal
          </span>
          <h1 className="mt-1 text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Your Library
          </h1>
          <p className="mt-1 text-sm text-white/55">
            Watchlist, favorites, and continue watching saved locally on this device.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-full bg-white/[0.05] border border-white/10 p-1 overflow-x-auto no-scrollbar self-start sm:self-auto">
          {[
            { id: 'bookmarks', label: `Watchlist (${bookmarks.length})`, icon: Bookmark },
            { id: 'favorites', label: `Favorites (${favorites.length})`, icon: Heart },
            { id: 'history', label: `History (${history.length})`, icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSubTab(tab.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold whitespace-nowrap transition-all cursor-pointer tabular-nums ${
                  active ? 'bg-white text-black shadow-sm' : 'text-white/70 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {activeSubTab === 'bookmarks' &&
        renderSavedGrid(
          bookmarks,
          handleRemoveBookmark,
          'Your Watchlist is empty',
          'Save anime from any title page or card to track what to watch next.'
        )}

      {activeSubTab === 'favorites' &&
        renderSavedGrid(
          favorites,
          handleRemoveFavorite,
          'No Favorites yet',
          'Tap the heart icon on any anime detail page to add it to your favorites.'
        )}

      {activeSubTab === 'history' && (
        <div>
          {history.length > 0 && (
            <div className="mb-4 flex justify-end">
              <button
                type="button"
                onClick={handleClearHistory}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/55 hover:text-rose-400 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear Watch History</span>
              </button>
            </div>
          )}

          {history.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] px-6 py-24 text-center">
              <History className="mb-3 h-10 w-10 text-white/25" />
              <h2 className="text-base font-bold text-white">No watch history yet</h2>
              <p className="mt-1 max-w-sm text-xs text-white/50">
                Episodes you play will appear here so you can jump back in anytime.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {history.map((entry) => (
                <div
                  key={`${entry.episodeSlug}-${entry.watchedAt}`}
                  onClick={() => onSelectEpisode(entry.episodeSlug)}
                  className="group flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-3 hover:bg-white/[0.07] hover:border-white/20 transition-all cursor-pointer"
                >
                  <div className="relative h-20 w-14 shrink-0 overflow-hidden rounded-xl bg-black/60">
                    {entry.poster ? (
                      <img
                        src={entry.poster}
                        alt={entry.animeTitle}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-white/25">
                        <Film className="h-5 w-5" />
                      </div>
                    )}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity">
                      <Play className="h-5 w-5 fill-white text-white" />
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-bold text-white group-hover:text-sky-400 transition-colors">
                      {entry.animeTitle}
                    </h3>
                    <p className="mt-0.5 truncate text-xs font-medium text-sky-400/90">
                      {entry.episodeTitle || `Episode ${entry.episodeNumber}`}
                    </p>
                    <p className="mt-1.5 flex items-center gap-1 text-[11px] text-white/45 tabular-nums">
                      <Clock className="h-3 w-3" />
                      <span>{new Date(entry.watchedAt).toLocaleDateString()}</span>
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
