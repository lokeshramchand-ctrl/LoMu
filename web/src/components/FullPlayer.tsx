'use client';
import Link from 'next/link';
import { useEffect, useSyncExternalStore } from 'react';
import { currentTrack, usePlayer } from '@/player/store';
import { useLibrary } from '@/player/library';
import { useStageArt } from '@/data/queries';
import { artistNames } from '@/lib/format';
import type { Track } from '@/lib/types';
import { Cover, HiArt } from './Art';
import { Icon } from './Icon';
import { Seek } from './PlayerBar';
import { DeskPlayer } from './DeskPlayer';
import { Lyrics, Queue } from './NowPanels';
import { useConnect, remoteDevice } from '@/player/connect';
import { useMenu } from './Menu';

const DESK = '(min-width: 901px)';
const onDeskChange = (cb: () => void) => {
  const m = matchMedia(DESK);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
const useDesk = () => useSyncExternalStore(onDeskChange, () => matchMedia(DESK).matches, () => false);

export function FullPlayer() {
  const desk = useDesk();
  const remote = useConnect((s) => remoteDevice(s));
  const expanded = usePlayer((s) => s.expanded);
  const track = usePlayer(currentTrack);
  const playing = usePlayer((s) => s.playing);
  const panel = usePlayer((s) => s.panel);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const buffering = usePlayer((s) => s.buffering);
  const liked = useLibrary((s) => (track ? !!s.liked[track.id] : false));
  const { cover } = useStageArt(track, expanded);
  const P = usePlayer.getState();

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && P.setExpanded(false);
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [expanded, P]);

  const deskTrack = remote ? remote.track ?? undefined : track;
  if (desk && deskTrack) return <DeskPlayer track={deskTrack} remote={remote} />;
  if (!track) return null;
  return (
    <div className={`fp${expanded ? ' open' : ''}`} aria-hidden={!expanded} role="dialog" aria-label="Now playing">
      <header className="top">
        <span className="icon-btn" aria-hidden style={{ visibility: 'hidden' }} />
        <div className="eyebrow">Now playing</div>
        <button className="icon-btn bordered" aria-label="More" onClick={(e) => useMenu.getState().open(track, e)}>
          <Icon name="more" />
        </button>
      </header>

      <div className={`body${panel ? ' with-panel' : ''}`}>
        <div className="stage">
          <div className="art">
            <Cover src={cover} size="100%" radius={8} />
            <HiArt track={track} px={1200} on={expanded} radius={8} />
          </div>

          <div className="info">
            <h1 className="title clamp2">{track.title}</h1>
            <div className="artists clamp1">
              {track.artists.map((a, i) => (
                <span key={i}>
                  {i > 0 && ', '}
                  {a.id ? (
                    <Link href={`/artist/${a.id}`} onClick={() => P.setExpanded(false)}>
                      {a.name}
                    </Link>
                  ) : (
                    a.name
                  )}
                </span>
              ))}
            </div>
            <div style={{ marginTop: 22 }}>
              <Seek />
            </div>
            <div className="controls">
              <button className={`icon-btn${shuffle ? ' on' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => P.toggleShuffle()}>
                <Icon name="shuffle" size={20} />
              </button>
              <button className="icon-btn" aria-label="Previous" onClick={() => P.prev()}>
                <Icon name="prev" size={24} />
              </button>
              <button className="playbig" aria-label={playing ? 'Pause' : 'Play'} onClick={() => P.toggle()}>
                {buffering ? <span className="spinner" /> : <Icon name={playing ? 'pause' : 'play'} size={26} />}
              </button>
              <button className="icon-btn" aria-label="Next" onClick={() => P.next()}>
                <Icon name="next" size={24} />
              </button>
              <button className={`icon-btn${repeat !== 'off' ? ' on' : ''}`} aria-label={`Repeat ${repeat}`} onClick={() => P.cycleRepeat()}>
                <Icon name={repeat === 'one' ? 'repeatOne' : 'repeat'} size={20} />
              </button>
            </div>
            <div className="chips" style={{ marginTop: 22 }}>
              <button className={liked ? 'on' : ''} onClick={() => useLibrary.getState().toggleLike(track)}>
                {liked ? 'Liked' : 'Like'}
              </button>
              <button className={panel === 'lyrics' ? 'on' : ''} onClick={() => P.setPanel('lyrics')}>
                Lyrics
              </button>
              <button className={panel === 'queue' ? 'on' : ''} onClick={() => P.setPanel('queue')}>
                Up next
              </button>
            </div>
          </div>
        </div>

        {panel && <aside className="panel card fade-in">{panel === 'lyrics' ? <Lyrics track={track} /> : <Queue />}</aside>}
      </div>

      <style jsx>{`
        .fp { overflow: hidden; position: fixed; inset: 0; z-index: 70; display: flex; flex-direction: column; background: var(--bg); transform: translateY(102%); transition: transform .5s var(--ease-out); visibility: hidden; }
        .fp.open { transform: none; visibility: visible; }
        .top, .body { position: relative; z-index: 1; }
        .top { display: flex; align-items: center; justify-content: space-between; padding: 14px var(--gutter); height: var(--top-h); }
        .body { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr; gap: 28px; padding: 28px var(--gutter) 32px; overflow-y: auto; }
        .body.with-panel { grid-template-columns: minmax(0, 1.2fr) minmax(320px, .9fr); }
        .stage { display: flex; align-items: center; justify-content: center; gap: 56px; min-height: 0; }
        .art { position: relative; width: min(46vh, 420px); aspect-ratio: 1; flex: none; box-shadow: 0 0 0 1px var(--border); border-radius: var(--r-sm); }
        .info { width: min(480px, 100%); min-width: 0; }
        .title { font-size: clamp(1.6rem, 3vw, 2.5rem); font-family: var(--font-display); font-weight: 200; line-height: 1.05; letter-spacing: -.025em; }
        .artists { margin-top: 8px; font-size: 16px; color: var(--muted); font-weight: 400; }
        .artists :global(a:hover) { color: var(--text); text-decoration: underline; }
        .controls { display: flex; align-items: center; justify-content: space-between; margin-top: 18px; max-width: 420px; }
        .icon-btn.on { color: var(--signal-t) !important; }
        .playbig { width: 56px; height: 56px; border-radius: var(--r-lg); display: grid; place-items: center; background: var(--signal); color: var(--on-signal); transition: background .15s, transform .1s ease-out; }
        .playbig:hover { background: var(--signal-hi); }
        .playbig:active { transform: scale(.96); }
        .spinner { width: 22px; height: 22px; border-radius: 50%; border: 2px solid var(--border-2); border-top-color: var(--ink); animation: spin .8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .panel { min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
        .body.with-panel .stage { flex-direction: column; gap: 26px; }
        .body.with-panel .art { width: min(28vh, 260px); }
        @media (max-width: 900px) {
          .body, .body.with-panel { grid-template-columns: 1fr; padding: 18px var(--gutter) 26px; }
          .stage, .body.with-panel .stage { flex-direction: column; gap: 22px; justify-content: flex-start; }
          .art, .body.with-panel .art { width: min(78vw, 40vh); }
          .body.with-panel .stage { display: none; }
          .panel { position: fixed; inset: calc(var(--top-h) + 8px) 10px 10px; z-index: 2; }
        }
      `}</style>
    </div>
  );
}
