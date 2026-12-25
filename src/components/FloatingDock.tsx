import React from 'react';
import { Home, Clapperboard, Tv, Compass, Library, Search } from 'lucide-react';
import { NavTab } from '../types/anime';

interface FloatingDockProps {
  activeTab: NavTab | '';
  onSelectTab: (tab: NavTab) => void;
  onOpenSearch: () => void;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'movies', label: 'Movies', icon: Clapperboard },
  { id: 'tv', label: 'TV Shows', icon: Tv },
  { id: 'browse', label: 'Browse', icon: Compass },
  { id: 'library', label: 'Library', icon: Library },
];

export const FloatingDock: React.FC<FloatingDockProps> = ({
  activeTab,
  onSelectTab,
  onOpenSearch,
}) => {
  return (
    <div className="pointer-events-none fixed bottom-4 sm:bottom-6 left-0 right-0 z-50 flex items-center justify-center px-3">
      <div className="pointer-events-auto flex items-center gap-2.5 max-w-full">
        {/* Main Floating Glass Navigation Pill */}
        <nav
          aria-label="Primary navigation"
          className="glass-dock flex items-center gap-0.5 sm:gap-1 rounded-full p-1.5"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex items-center gap-1.5 sm:gap-2 rounded-full px-3 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer ${
                  isActive
                    ? 'bg-white/[0.14] text-sky-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                    : 'text-white/75 hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-sky-400' : 'text-white/75'}`} />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Detached Circular Search Button */}
        <button
          type="button"
          onClick={onOpenSearch}
          title="Search anime (Cmd/Ctrl + K)"
          aria-label="Open search"
          className="glass-dock flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-full text-white/90 hover:text-white hover:bg-white/[0.12] transition-all duration-150 active:scale-95 cursor-pointer"
        >
          <Search className="h-[18px] w-[18px]" />
        </button>
      </div>
    </div>
  );
};
