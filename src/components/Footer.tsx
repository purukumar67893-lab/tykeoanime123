import React from 'react';
import { ArrowUp } from 'lucide-react';

export const Footer: React.FC = () => {
  return (
    <footer className="mt-20 border-t border-white/[0.06] bg-[#05070b] pb-28 sm:pb-32 pt-10 text-white/50">
      <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-xs">
          <span className="text-sm font-extrabold tracking-tight text-white">
            TOKYO<span className="text-sky-400">ANIME</span>
          </span>
          <span className="text-white/25" aria-hidden="true">·</span>
          <span>Omega &amp; Moon HD streaming</span>
        </div>

        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-white/60 hover:text-white transition-colors cursor-pointer"
        >
          <span>Back to Top</span>
          <ArrowUp className="h-3.5 w-3.5" />
        </button>
      </div>
    </footer>
  );
};
