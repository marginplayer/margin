import { Loader2, Mic, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SearchItem, SearchKind, SearchOverview, SearchResults as Page, Track } from '../types';
import { ArtistLinks, useNav } from '../nav';
import { Artwork } from './Artwork';
import { SongRows, type MusicPageProps } from './ArtistView';
import { PlayFab, Shelf } from './HomeView';
import './SearchResults.css';

type Tab = 'all' | SearchKind;

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'songs', label: 'Songs' },
  { id: 'artists', label: 'Artists' },
  { id: 'albums', label: 'Albums' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'videos', label: 'Videos' },
  { id: 'podcasts', label: 'Podcasts' },
  { id: 'episodes', label: 'Episodes' },
];

const KINDS: SearchKind[] = ['songs', 'artists', 'albums', 'playlists', 'videos', 'podcasts', 'episodes'];

/** A card for an artist, album, playlist or podcast */
function ItemCard({ item }: { item: SearchItem }) {
  const nav = useNav();
  const open = () =>
    item.kind === 'artist' ? nav?.openArtist({ id: item.id, name: item.title }) : nav?.openAlbum(item.id);
  return (
    <button type="button" className={`h2-card ${item.kind === 'artist' ? 'artist' : ''}`} onClick={open}>
      <span className={`h2-card-art ${item.kind === 'artist' ? 'round' : ''}`}>
        <span className="h2-cover">
          {item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" /> : <Mic size={26} />}
        </span>
      </span>
      <span className="h2-card-title">{item.title}</span>
      <span className="h2-card-sub">{item.subtitle || (item.kind === 'artist' ? 'Artist' : '')}</span>
    </button>
  );
}

/** The biggest card: the artist or song the search most likely means */
function TopResult({ overview, p }: { overview: SearchOverview; p: MusicPageProps }) {
  const nav = useNav();
  const { item, track } = overview.top ?? {};
  if (item) {
    return (
      <button
        type="button"
        className="sr-top"
        onClick={() =>
          item.kind === 'artist' ? nav?.openArtist({ id: item.id, name: item.title }) : nav?.openAlbum(item.id)
        }
      >
        <img className={item.kind === 'artist' ? 'round' : ''} src={item.thumbnail} alt="" />
        <span className="sr-top-title">{item.title}</span>
        <span className="sr-top-sub">
          <span className="sr-pill">{item.kind === 'artist' ? 'Artist' : item.kind}</span>
          {item.subtitle}
        </span>
      </button>
    );
  }
  if (track) {
    const list = overview.songs.tracks;
    const playing = p.currentTrack?.videoId === track.videoId && p.isPlaying;
    return (
      <div
        className="sr-top"
        role="button"
        tabIndex={0}
        onClick={() => (p.currentTrack?.videoId === track.videoId ? p.onTogglePlay() : p.onSelectTrack(track, list))}
      >
        <span className="sr-top-art">
          <Artwork track={track} iconSize={28} />
        </span>
        <span className="sr-top-title">{track.title}</span>
        <span className="sr-top-sub">
          <span className="sr-pill">Song</span>
          <ArtistLinks track={track} />
        </span>
        <PlayFab playing={playing} />
      </div>
    );
  }
  return null;
}

interface Props extends MusicPageProps {
  overview: SearchOverview;
}

/** Search results by category, like a streaming app */
export function SearchResultsBody(props: Props) {
  const { overview } = props;
  const [tab, setTab] = useState<Tab>('all');
  // each category grows as more pages are loaded
  const [pages, setPages] = useState<Record<SearchKind, Page>>(() => pick(overview));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPages(pick(overview));
    setTab('all');
    setError('');
  }, [overview]);

  const loadMore = async () => {
    if (tab === 'all' || loading) return;
    const page = pages[tab];
    if (!page.next || !window.marginAPI.searchKind) return;
    setLoading(true);
    setError('');
    try {
      const more = await window.marginAPI.searchKind(tab, overview.query, page.next);
      setPages((prev) => {
        const cur = prev[tab];
        const seenT = new Set(cur.tracks.map((t) => t.videoId));
        const seenI = new Set(cur.items.map((i) => i.id));
        return {
          ...prev,
          [tab]: {
            tracks: [...cur.tracks, ...more.tracks.filter((t) => !seenT.has(t.videoId))],
            items: [...cur.items, ...more.items.filter((i) => !seenI.has(i.id))],
            next: more.next,
          },
        };
      });
    } catch {
      setError('Could not load more results.');
    } finally {
      setLoading(false);
    }
  };

  // loads the next page when the end of the list comes into view
  useEffect(() => {
    const el = sentinel.current;
    if (!el || tab === 'all') return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), {
      rootMargin: '400px',
    });
    io.observe(el);
    return () => io.disconnect();
  });

  const count = (k: SearchKind) => pages[k].tracks.length + pages[k].items.length;
  const tabs = TABS.filter((t) => t.id === 'all' || count(t.id as SearchKind) > 0);
  const seeAll = (k: SearchKind) => (
    <button type="button" className="h2-link" onClick={() => setTab(k)}>
      See all
    </button>
  );
  const songsSection = (k: 'songs' | 'videos' | 'episodes', title: string) =>
    pages[k].tracks.length > 0 && (
      <section className="sr-section">
        <header className="sr-head">
          <h2>{title}</h2>
          {seeAll(k)}
        </header>
        <SongRows tracks={pages[k].tracks.slice(0, 4)} numbered={false} p={props} />
      </section>
    );
  const shelf = (k: 'artists' | 'albums' | 'playlists' | 'podcasts', title: string) =>
    pages[k].items.length > 0 && (
      <Shelf title={title} action={seeAll(k)}>
        {pages[k].items.slice(0, 14).map((i) => (
          <ItemCard key={i.id} item={i} />
        ))}
      </Shelf>
    );

  return (
    <div className="sr">
      <div className="sr-tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'on' : ''}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'all' ? (
        <div className="sr-all">
          <div className="sr-first">
            {overview.top && (
              <section className="sr-section sr-top-wrap">
                <header className="sr-head">
                  <h2>Top result</h2>
                </header>
                <TopResult overview={overview} p={props} />
              </section>
            )}
            {songsSection('songs', 'Songs')}
          </div>
          {shelf('artists', 'Artists')}
          {shelf('albums', 'Albums')}
          {shelf('playlists', 'Playlists')}
          {songsSection('videos', 'Videos')}
          {shelf('podcasts', 'Podcasts')}
          {songsSection('episodes', 'Episodes')}
        </div>
      ) : (
        <div className="sr-kind">
          {pages[tab].tracks.length > 0 && <SongRows tracks={pages[tab].tracks} p={props} />}
          {pages[tab].items.length > 0 && (
            <div className="sr-grid">
              {pages[tab].items.map((i) => (
                <ItemCard key={i.id} item={i} />
              ))}
            </div>
          )}
          <div ref={sentinel} className="sr-more">
            {loading && <Loader2 size={20} className="spin" />}
            {!loading && error && (
              <button type="button" className="ar-more" onClick={loadMore}>
                {error} Try again
              </button>
            )}
            {!loading && !error && !pages[tab].next && count(tab) > 0 && (
              <span>
                {count(tab)} {TABS.find((t) => t.id === tab)?.label.toLowerCase()}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function pick(o: SearchOverview): Record<SearchKind, Page> {
  return Object.fromEntries(KINDS.map((k) => [k, o[k]])) as Record<SearchKind, Page>;
}

export function hasResults(o: SearchOverview) {
  return KINDS.some((k) => o[k].tracks.length + o[k].items.length > 0);
}
