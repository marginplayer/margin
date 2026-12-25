import { Minus, Moon, Search, Square, Sun, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

interface TitleBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSearchSubmit: (q: string) => void;
  onFocusSearch: () => void;
  onGoHome: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  isPlaying: boolean;
}

export function TitleBar({
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  onFocusSearch,
  onGoHome,
  theme,
  onToggleTheme,
  isPlaying,
}: TitleBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <div className="titlebar-brand" onClick={onGoHome}>
          <img
            src="./logo.png"
            alt="Margin"
            className={`brand-logo ${isPlaying ? 'playing' : ''}`}
          />
          <span className="brand-name">margin</span>
        </div>
      </div>

      <form
        className="titlebar-search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearchSubmit(searchQuery);
        }}
      >
        <Search size={14} className="search-icon" />
        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          placeholder="Search songs or artists"
          onFocus={onFocusSearch}
          onChange={(e) => onSearchChange(e.target.value)}
        />
        {searchQuery ? (
          <button
            type="button"
            className="search-clear"
            onClick={() => {
              onSearchChange('');
              inputRef.current?.focus();
            }}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        ) : (
          <span className="search-kbd">Ctrl K</span>
        )}
      </form>

      <div className="titlebar-right">
        <button
          type="button"
          className="icon-toggle"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        <div className="window-controls">
          <button
            type="button"
            onClick={() => window.marginAPI.windowMinimize()}
            aria-label="Minimize"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            onClick={() => window.marginAPI.windowMaximize()}
            aria-label="Maximize"
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className="close"
            onClick={() => window.marginAPI.windowClose()}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </header>
  );
}
