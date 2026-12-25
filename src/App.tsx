/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Play, ChevronRight } from 'lucide-react';
import { AnimeCardItem, WatchHistoryItem, NavTab, TitleLanguage } from './types/anime';
import { api, storage } from './services/api';
import { Navbar } from './components/Navbar';
import { FloatingDock } from './components/FloatingDock';
import { HeroSpotlight } from './components/HeroSpotlight';
import { AnimeCard } from './components/AnimeCard';
import { AnimeDetailView } from './components/AnimeDetailView';
import { PlayerView } from './components/PlayerView';
import { DirectoryView } from './components/DirectoryView';
import { SearchModal } from './components/SearchModal';
import { WatchlistView } from './components/WatchlistView';
import { Footer } from './components/Footer';

type ActiveView = 'tab' | 'detail' | 'player';

export default function App() {
  const [currentTab, setCurrentTab] = useState<NavTab>('home');
  const [activeView, setActiveView] = useState<ActiveView>('tab');
  const [prevView, setPrevView] = useState<{ view: ActiveView; tab: NavTab }>({
    view: 'tab',
    tab: 'home',
  });

  const [detailSlug, setDetailSlug] = useState<string | null>(null);
  const [playerEpisodeSlug, setPlayerEpisodeSlug] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shuffling, setShuffling] = useState(false);

  const [titleLang, setTitleLang] = useState<TitleLanguage>(() => storage.getTitleLanguage());
  const [bookmarkCount, setBookmarkCount] = useState(0);
  const [scrolled, setScrolled] = useState(false);

  // Home data
  const [recentEpisodes, setRecentEpisodes] = useState<AnimeCardItem[]>([]);
  const [popularAnime, setPopularAnime] = useState<AnimeCardItem[]>([]);
  const [spotlightItems, setSpotlightItems] = useState<AnimeCardItem[]>([]);
  const [historyItems, setHistoryItems] = useState<WatchHistoryItem[]>([]);
  const [loadingHome, setLoadingHome] = useState(true);
  const [errorHome, setErrorHome] = useState<string | null>(null);

  // Directory preset genre
  const [directoryGenre, setDirectoryGenre] = useState<string>('');

  const syncBookmarks = () => {
    setBookmarkCount(storage.getBookmarks().length);
  };

  const loadHistory = () => {
    setHistoryItems(storage.getHistory());
  };

  // Header subtle solid background on scroll
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Keyboard shortcut Cmd/Ctrl+K search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Initial feed load
  useEffect(() => {
    syncBookmarks();
    loadHistory();

    async function loadInitialData() {
      setLoadingHome(true);
      setErrorHome(null);
      try {
        const [recentRes, popRes] = await Promise.all([
          api.getRecentEpisodes(1),
          api.getPopularAnime(1),
        ]);

        setRecentEpisodes(recentRes.items);
        setPopularAnime(popRes.items);

        // Pick top popular titles for full-bleed Spotlight carousel (Image 1)
        const spotlights = popRes.items.slice(0, 7);
        setSpotlightItems(spotlights.length > 0 ? spotlights : recentRes.items.slice(0, 5));
      } catch (err: any) {
        console.error('Failed to load anime feed:', err);
        setErrorHome(err.message || 'Unable to connect to TokyoAnime feed');
      } finally {
        setLoadingHome(false);
      }
    }

    loadInitialData();
  }, []);

  // Navigation helpers
  const goToTab = (tab: NavTab) => {
    if (tab === 'browse') setDirectoryGenre('');
    setCurrentTab(tab);
    setActiveView('tab');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openDetails = (slugOrUrl: string) => {
    setPrevView({ view: activeView, tab: currentTab });
    setDetailSlug(slugOrUrl);
    setActiveView('detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const launchEpisode = (slugOrUrl: string) => {
    setPrevView({ view: activeView, tab: currentTab });
    setPlayerEpisodeSlug(slugOrUrl);
    setActiveView('player');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    loadHistory();
  };

  const handleSelectAnime = (item: AnimeCardItem) => {
    if (item.isEpisode) {
      launchEpisode(item.slug || item.href);
    } else {
      openDetails(item.slug || item.href);
    }
  };

  // Spotlight Play button -> launches Episode 1 directly!
  const handlePlayFromSpotlight = async (item: AnimeCardItem) => {
    if (item.isEpisode) {
      launchEpisode(item.slug || item.href);
      return;
    }
    try {
      const details = await api.getAnimeDetails(item.slug || item.href);
      const sorted = [...details.episodes].sort(
        (a, b) => (parseFloat(a.number) || 0) - (parseFloat(b.number) || 0)
      );
      if (sorted[0]) {
        launchEpisode(sorted[0].slug || sorted[0].href);
      } else {
        openDetails(item.slug || item.href);
      }
    } catch {
      openDetails(item.slug || item.href);
    }
  };

  const handleShuffle = () => {
    const pool = [...popularAnime, ...recentEpisodes.filter((x) => !x.isEpisode)];
    if (pool.length === 0) return;
    setShuffling(true);
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    openDetails(chosen.slug || chosen.href);
    setTimeout(() => setShuffling(false), 450);
  };

  const handleChangeLang = (lang: TitleLanguage) => {
    setTitleLang(lang);
    storage.setTitleLanguage(lang);
  };

  const handleToggleBookmark = (item: {
    slug: string;
    title: string;
    poster?: string;
    image?: string;
    type?: string;
    subType?: string;
  }) => {
    storage.toggleBookmark(item);
    syncBookmarks();
  };

  const isBookmarked = (slug: string) => storage.isBookmarked(slug);

  const handleGenreClick = (genreSlug: string) => {
    setDirectoryGenre(genreSlug);
    setCurrentTab('browse');
    setActiveView('tab');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSearchRelation = async (title: string) => {
    try {
      const res = await api.searchAnime(title);
      if (res.items.length > 0) {
        const first = res.items[0];
        if (first.isEpisode) {
          launchEpisode(first.slug || first.href);
        } else {
          openDetails(first.slug || first.href);
        }
        return;
      }
    } catch {
      // fall through to search modal
    }
    setSearchOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#05070b] text-white">
      {/* Minimal Floating Top Bar matching Images 1 & 4 */}
      <Navbar
        onGoHome={() => goToTab('home')}
        onShuffle={handleShuffle}
        titleLang={titleLang}
        onChangeLang={handleChangeLang}
        onOpenLibrary={() => goToTab('library')}
        bookmarkCount={bookmarkCount}
        shuffling={shuffling}
        solid={scrolled || activeView === 'player'}
      />

      {/* Main Content Area */}
      <main className="flex-1 w-full">
        {/* Image 4: Watch Player View */}
        {activeView === 'player' && playerEpisodeSlug ? (
          <PlayerView
            episodeSlugOrUrl={playerEpisodeSlug}
            onBack={() => {
              if (prevView.view === 'detail' && detailSlug) {
                setActiveView('detail');
              } else {
                setActiveView('tab');
              }
              loadHistory();
            }}
            onSelectEpisode={launchEpisode}
            onOpenSeries={openDetails}
          />
        ) : activeView === 'detail' && detailSlug ? (
          /* Images 2 & 3: Full-Page Anime Detail View */
          <AnimeDetailView
            slugOrUrl={detailSlug}
            titleLang={titleLang}
            onBack={() => setActiveView('tab')}
            onSelectEpisode={launchEpisode}
            onSelectGenre={handleGenreClick}
            onSearchTitle={handleSearchRelation}
            onToggleBookmark={handleToggleBookmark}
            isBookmarked={isBookmarked(detailSlug)}
          />
        ) : currentTab === 'movies' ? (
          <DirectoryView
            heading="Movies"
            subtitle="Feature-length anime films with HD Omega and Moon playback."
            initialFilters={{ type: 'movie' }}
            onSelectAnime={handleSelectAnime}
            isBookmarked={isBookmarked}
            onToggleBookmark={handleToggleBookmark}
          />
        ) : currentTab === 'tv' ? (
          <DirectoryView
            heading="TV Shows"
            subtitle="Ongoing and completed anime series with complete episode guides."
            initialFilters={{ type: 'tv' }}
            onSelectAnime={handleSelectAnime}
            isBookmarked={isBookmarked}
            onToggleBookmark={handleToggleBookmark}
          />
        ) : currentTab === 'browse' ? (
          <DirectoryView
            heading="Browse"
            subtitle="Explore the full anime catalog by genre, format, status, and audio."
            initialFilters={{ genre: directoryGenre }}
            onSelectAnime={handleSelectAnime}
            isBookmarked={isBookmarked}
            onToggleBookmark={handleToggleBookmark}
          />
        ) : currentTab === 'library' ? (
          <WatchlistView
            onSelectAnime={handleSelectAnime}
            onSelectEpisode={launchEpisode}
            onUpdateBookmarks={syncBookmarks}
          />
        ) : (
          /* Image 1: Home View with Full-Bleed Spotlight Hero */
          <div className="flex flex-col">
            {loadingHome && spotlightItems.length === 0 ? (
              <div className="min-h-[78vh] w-full flex flex-col items-center justify-center gap-3 bg-[#05070b]">
                <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/80 border-t-transparent" />
                <span className="text-xs font-medium text-white/50">Loading TokyoAnime...</span>
              </div>
            ) : (
              <HeroSpotlight
                items={spotlightItems}
                titleLang={titleLang}
                onPlay={handlePlayFromSpotlight}
                onOpenDetails={(item) => openDetails(item.slug || item.href)}
              />
            )}

            {/* Home Sections below hero */}
            <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-12 px-5 sm:px-8 lg:px-12 -mt-12 relative z-20">
              {errorHome && (
                <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-5 text-center text-xs text-rose-300">
                  {errorHome}
                </div>
              )}

              {/* Continue Watching Strip */}
              {historyItems.length > 0 && (
                <section className="flex flex-col gap-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                      Continue Watching
                    </h2>
                    <button
                      type="button"
                      onClick={() => goToTab('library')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-white/55 hover:text-white transition-colors cursor-pointer"
                    >
                      <span>View Library</span>
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-1">
                    {historyItems.slice(0, 8).map((entry) => (
                      <button
                        key={entry.episodeSlug}
                        type="button"
                        onClick={() => launchEpisode(entry.episodeSlug)}
                        className="group flex w-64 shrink-0 items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5 text-left hover:bg-white/[0.08] hover:border-white/20 transition-all cursor-pointer"
                      >
                        <div className="relative h-14 w-11 shrink-0 overflow-hidden rounded-xl bg-black/70">
                          {entry.poster ? (
                            <img
                              src={entry.poster}
                              alt={entry.animeTitle}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center">
                              <Play className="h-4 w-4 text-sky-400" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-white group-hover:text-sky-400 transition-colors">
                            {entry.animeTitle}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] font-medium text-sky-400/90">
                            {entry.episodeTitle || `Episode ${entry.episodeNumber}`}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Quick Genre Chips */}
              <section className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {[
                  { name: 'Action', slug: 'action' },
                  { name: 'Adventure', slug: 'adventure' },
                  { name: 'Fantasy', slug: 'fantasy' },
                  { name: 'Comedy', slug: 'comedy' },
                  { name: 'Shounen', slug: 'shounen' },
                  { name: 'Sci-Fi', slug: 'sci-fi' },
                  { name: 'Romance', slug: 'romance' },
                  { name: 'Isekai', slug: 'isekai' },
                  { name: 'Supernatural', slug: 'supernatural' },
                  { name: 'Mystery', slug: 'mystery' },
                ].map((g) => (
                  <button
                    key={g.slug}
                    type="button"
                    onClick={() => handleGenreClick(g.slug)}
                    className="rounded-full border border-white/12 bg-white/[0.04] px-4 py-1.5 text-xs font-semibold text-white/80 hover:bg-white hover:text-black transition-all whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {g.name}
                  </button>
                ))}
              </section>

              {/* Latest Episodes */}
              <section className="flex flex-col gap-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                    Latest Releases
                  </h2>
                  <button
                    type="button"
                    onClick={() => goToTab('browse')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-white/55 hover:text-white transition-colors cursor-pointer"
                  >
                    <span>See all</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                {loadingHome ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                    {Array.from({ length: 12 }).map((_, i) => (
                      <div key={i} className="aspect-[2/3] w-full animate-pulse rounded-2xl bg-white/[0.05]" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                    {recentEpisodes.slice(0, 12).map((item, idx) => (
                      <AnimeCard
                        key={`${item.slug}-${idx}`}
                        item={item}
                        onSelect={handleSelectAnime}
                        isBookmarked={isBookmarked(item.slug)}
                        onToggleBookmark={handleToggleBookmark}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Trending Popular */}
              <section className="flex flex-col gap-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                    Popular Now
                  </h2>
                  <button
                    type="button"
                    onClick={() => goToTab('tv')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-white/55 hover:text-white transition-colors cursor-pointer"
                  >
                    <span>See all</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                {loadingHome ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                    {Array.from({ length: 12 }).map((_, i) => (
                      <div key={i} className="aspect-[2/3] w-full animate-pulse rounded-2xl bg-white/[0.05]" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                    {popularAnime.slice(0, 12).map((item, idx) => (
                      <AnimeCard
                        key={`${item.slug}-${idx}`}
                        item={item}
                        onSelect={handleSelectAnime}
                        isBookmarked={isBookmarked(item.slug)}
                        onToggleBookmark={handleToggleBookmark}
                      />
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </main>

      {/* Footer with bottom clearance for Floating Dock */}
      <Footer />

      {/* Persistent Floating Bottom Navigation Dock matching Images 1, 2, 3 & 4 */}
      <FloatingDock
        activeTab={activeView === 'tab' ? currentTab : ''}
        onSelectTab={goToTab}
        onOpenSearch={() => setSearchOpen(true)}
      />

      {/* Search Modal */}
      <SearchModal
        isOpen={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectAnime={handleSelectAnime}
        isBookmarked={isBookmarked}
        onToggleBookmark={handleToggleBookmark}
      />
    </div>
  );
}
