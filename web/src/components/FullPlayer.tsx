'use client';
import Link from 'next/link';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { currentTrack, usePlayer } from '@/player/store';
import { useLibrary } from '@/player/library';
import { useArt, useLyrics } from '@/data/queries';
import { appleArt } from '@/lib/artwork';
import { artistNames } from '@/lib/format';
import type { Track } from '@/lib/types';
import { Cover, HiArt } from './Art';
import { Icon } from './Icon';
import { Seek, Volume } from './PlayerBar';
import { DevicesButton } from './Devices';
import { useConnect, remoteDevice, sendCommand } from '@/player/connect';
import { Bars } from './Cards';
import { useMenu } from './Menu';

const DESK = '(min-width: 901px)';
const onDeskChange = (cb: () => void) => {
  const m = matchMedia(DESK);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
const useDesk = () => useSyncExternalStore(onDeskChange, () => matchMedia(DESK).matches, () => false);

const FROM: Record<string, string> = { radio: 'Radio', artist: 'Artist', search: 'Search', liked: 'Liked songs', explore: 'Trending', home: 'Home', album: 'Album', playlist: 'Playlist', mix: 'Mix', wrapped: 'Wrapped', insights: 'Insights', list: 'Your library' };
const fromLabel = (source: string | null) => (source ? FROM[source.split(/[:-]/)[0]] : undefined);

export function FullPlayer() {
  const desk = useDesk();
  const expanded = usePlayer((s) => s.expanded);
  const track = usePlayer(currentTrack);
  const playing = usePlayer((s) => s.playing);
  const panel = usePlayer((s) => s.panel);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const buffering = usePlayer((s) => s.buffering);
  const liked = useLibrary((s) => (track ? !!s.liked[track.id] : false));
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

  if (!track) return null;
  if (desk) return <DeskPlayer track={track} />;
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
            <Cover src={track.thumb} size="100%" radius={8} />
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
        .title { font-size: clamp(1.6rem, 3vw, 2.5rem); font-family: var(--font-display); font-weight: 400; line-height: 1.05; letter-spacing: -.025em; }
        .artists { margin-top: 8px; font-size: 16px; color: var(--muted); font-weight: 500; }
        .artists :global(a:hover) { color: var(--text); text-decoration: underline; }
        .controls { display: flex; align-items: center; justify-content: space-between; margin-top: 18px; max-width: 420px; }
        .icon-btn.on { color: var(--signal-t) !important; }
        .playbig { width: 56px; height: 56px; border-radius: var(--r-lg); display: grid; place-items: center; background: var(--signal); color: var(--on-signal); transition: background .15s, transform .1s ease-out; }
        .playbig:hover { background: var(--signal-hi); }
        .playbig:active { transform: scale(.93); }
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

function DeskPlayer({ track }: { track: Track }) {
  const expanded = usePlayer((s) => s.expanded);
  const playing = usePlayer((s) => s.playing);
  const panel = usePlayer((s) => s.panel);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const buffering = usePlayer((s) => s.buffering);
  const from = fromLabel(usePlayer((s) => s.source));
  const liked = useLibrary((s) => !!s.liked[track.id]);
  const P = usePlayer.getState();
  const art = track.thumb ? `url("${track.thumb}")` : undefined;
  const hi = useArt(track, expanded).data?.base;
  const glow = hi ? `url("${appleArt(hi, 200)}")` : art;
  const close = () => P.setExpanded(false);

  return (
    <div className={`dp${expanded ? ' open' : ''}`} aria-hidden={!expanded} role="dialog" aria-label="Now playing">
      <div className="bg" key={`bg-${hi ?? track.thumb}`} style={{ backgroundImage: glow }} />
      <div className="shade" />
      <div className="art" key={`art-${track.thumb}`} style={{ backgroundImage: art }}>
        <HiArt track={track} px={3000} on={expanded} />
      </div>

      <header className="bar">
        <button className="orb" aria-label="Close player" onClick={close}>
          <Icon name="down" size={18} />
        </button>
        <div className="row" style={{ gap: 10 }}>
          <DevicesButton down className="orb" />
          <button className="orb" aria-label="More" onClick={(e) => useMenu.getState().open(track, e)}>
            <Icon name="more" size={20} />
          </button>
        </div>
      </header>

      <div className="col">
        {panel && <aside className="pnl fade-in">{panel === 'lyrics' ? <Lyrics track={track} /> : <Queue />}</aside>}
        <div className="info">
          {from && <div className="from">Playing from {from}</div>}
          <div className="head">
            <div className="grow">
              <h1 className={`title${panel ? ' sm' : ''}`}>{track.title}</h1>
              <div className="sub clamp1">
                {track.artists.map((a, i) => (
                  <span key={i}>
                    {i > 0 && ', '}
                    {a.id ? <Link href={`/artist/${a.id}`} onClick={close}>{a.name}</Link> : a.name}
                  </span>
                ))}
                {track.album?.name && (
                  <>
                    {' '}<span className="dot">·</span>{' '}
                    {track.album.id ? <Link href={`/album/${track.album.id}`} onClick={close}>{track.album.name}</Link> : track.album.name}
                  </>
                )}
              </div>
            </div>
            <button className="orb like" aria-label={liked ? 'Remove from liked songs' : 'Like'} aria-pressed={liked} onClick={() => useLibrary.getState().toggleLike(track)}>
              <Icon name={liked ? 'heartFill' : 'heart'} size={20} />
            </button>
          </div>

          <div className="scrub">
            <Seek remain />
          </div>

          <div className="ctl">
            <button className={`tog${shuffle ? ' on' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => P.toggleShuffle()}>
              <Icon name="shuffle" size={20} />
            </button>
            <button className="sk" aria-label="Previous" onClick={() => P.prev()}>
              <Icon name="prev" size={28} />
            </button>
            <button className="pp" aria-label={playing ? 'Pause' : 'Play'} onClick={() => P.toggle()}>
              {buffering ? <span className="spinner" /> : <Icon name={playing ? 'pause' : 'play'} size={30} />}
            </button>
            <button className="sk" aria-label="Next" onClick={() => P.next()}>
              <Icon name="next" size={28} />
            </button>
            <button className={`tog${repeat !== 'off' ? ' on' : ''}`} aria-label={`Repeat ${repeat}`} onClick={() => P.cycleRepeat()}>
              <Icon name={repeat === 'one' ? 'repeatOne' : 'repeat'} size={20} />
            </button>
          </div>

          <div className="foot">
            <div className="row" style={{ gap: 8 }}>
              <button className={`pill${panel === 'lyrics' ? ' on' : ''}`} aria-pressed={panel === 'lyrics'} onClick={() => P.setPanel('lyrics')}>Lyrics</button>
              <button className={`pill${panel === 'queue' ? ' on' : ''}`} aria-pressed={panel === 'queue'} onClick={() => P.setPanel('queue')}>Up next</button>
            </div>
            <Volume />
          </div>
        </div>
      </div>

      <style jsx>{`
        .dp {
          --text: #e6e6e8; --ink: #f5f5f6; --muted: rgba(245, 245, 246, .6); --faint: rgba(245, 245, 246, .4);
          --border: rgba(255, 255, 255, .08); --border-2: rgba(255, 255, 255, .22); --surface-2: rgba(255, 255, 255, .08); --card-hover: #2a2a2d;
          --signal: #f5f5f6; --signal-hi: #fff; --signal-t: #fff; --signal-soft: rgba(255, 255, 255, .12); --on-signal: #0a0a0a; --on-ink: #0a0a0a;
          --pill: rgba(255, 255, 255, .1); --pill-hover: rgba(255, 255, 255, .2); --row-hover: rgba(255, 255, 255, .08); --lift-hi: 0 0 0 1px rgba(255, 255, 255, .12);
          color-scheme: dark; color: var(--ink);
          position: fixed; inset: 0; z-index: 70; overflow: hidden; background: #000;
          transform: translateY(102%); visibility: hidden; transition: transform .5s var(--ease-out), visibility 0s .5s;
        }
        .dp.open { transform: none; visibility: visible; transition: transform .5s var(--ease-out); }
        :global(.win-app) .dp { top: 32px; }
        .bg { position: absolute; inset: -20%; background: center / cover no-repeat; filter: blur(100px) saturate(1.6) brightness(.7); animation: show .7s ease both; }
        .shade { position: absolute; inset: 0; background: linear-gradient(to right, rgba(0, 0, 0, 0) 40%, rgba(0, 0, 0, .35) 100%); }
        .art { position: absolute; top: 0; left: 0; bottom: 0; width: min(58%, 100vh); background: center / cover no-repeat; -webkit-mask-image: linear-gradient(to right, #000 0%, #000 62%, transparent 100%); mask-image: linear-gradient(to right, #000 0%, #000 62%, transparent 100%); animation: show .45s ease both; }
        @keyframes show { from { opacity: 0; } }
        .bar { position: absolute; top: 22px; left: 0; right: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between; padding: 0 32px; }
        .dp :global(.orb) { width: 42px; height: 42px; flex: none; border-radius: 50%; display: grid; place-items: center; color: var(--ink); background: rgba(255, 255, 255, .1); -webkit-backdrop-filter: blur(30px) saturate(180%); backdrop-filter: blur(30px) saturate(180%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .18); transition: transform .1s ease-out, background .15s; }
        .dp :global(.orb:hover) { background: rgba(255, 255, 255, .2); }
        .dp :global(.orb:active) { transform: scale(.9); }
        .orb.like { width: 44px; height: 44px; }
        .col { position: absolute; top: 96px; bottom: 48px; right: 56px; left: min(max(54%, calc(100vh - 40px)), calc(100% - 440px)); z-index: 4; display: flex; flex-direction: column; justify-content: center; gap: 28px; min-width: 0; }
        .pnl { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border-radius: 20px; background: rgba(0, 0, 0, .22); -webkit-backdrop-filter: blur(40px); backdrop-filter: blur(40px); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .08); }
        .dp .pnl :global(.ph) { border-bottom: 0; }
        .pnl :global(.ph .eyebrow) { font-family: var(--font-text); font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: rgba(245, 245, 246, .7); }
        .pnl :global(.lyr p:not(.src):not(.msg):not(.plain)) { font-family: var(--font-display); font-size: 28px; font-weight: 700; line-height: 1.15; letter-spacing: -.025em; color: rgba(245, 245, 246, .35); opacity: 1; }
        .pnl :global(.lyr p.cur) { color: #fff; }
        .info { flex: none; }
        .from { font-size: 12px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: rgba(245, 245, 246, .65); }
        .head { margin-top: 12px; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
        .title { margin: 0; font-family: var(--font-display); font-weight: 700; font-size: clamp(40px, 4.6vw, 72px); line-height: 1; letter-spacing: -.035em; color: #fff; padding-bottom: .06em; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; transition: font-size .3s var(--ease-out); }
        .title.sm { font-size: clamp(30px, 3vw, 44px); -webkit-line-clamp: 2; }
        .sub { margin-top: 10px; font-size: 18px; font-weight: 500; color: rgba(245, 245, 246, .78); }
        .sub :global(a:hover) { color: #fff; text-decoration: underline; }
        .dot { opacity: .5; }
        .scrub { margin-top: 28px; }
        .scrub :global(.seek) { flex-wrap: wrap; gap: 4px 0; justify-content: space-between; }
        .scrub :global(.track) { order: -1; flex: 1 0 100%; height: 5px; border-radius: 6px; background: rgba(255, 255, 255, .22); overflow: hidden; transition: height .16s ease-out; }
        .scrub :global(.seek.drag .track), .scrub :global(.track:focus-visible) { height: 10px; }
        .scrub :global(.track::before) { inset: -10px 0; }
        .scrub :global(.fill), .scrub :global(.track:hover .fill) { border-radius: 0; background: #fff; }
        .scrub :global(.knob) { display: none; }
        .scrub :global(.time) { width: auto; font-family: var(--font-text); font-size: 12px; letter-spacing: .01em; color: rgba(245, 245, 246, .65); transition: color .15s; }
        .scrub :global(.seek.drag .time) { color: #fff; }
        .ctl { margin-top: 14px; display: flex; align-items: center; justify-content: space-between; }
        .ctl button { display: grid; place-items: center; transition: transform .1s ease-out, color .15s; }
        .ctl button:active { transform: scale(.86); }
        .tog { width: 44px; height: 44px; color: rgba(245, 245, 246, .55); }
        .tog.on { color: #fff; }
        .sk { width: 56px; height: 56px; color: var(--ink); }
        .pp { width: 76px; height: 76px; border-radius: 50%; background: #fff; color: #0a0a0a; box-shadow: 0 10px 30px rgba(0, 0, 0, .3); }
        .ctl .pp:active { transform: scale(.92); }
        .spinner { width: 26px; height: 26px; border-radius: 50%; border: 2px solid rgba(0, 0, 0, .15); border-top-color: #0a0a0a; animation: spin .8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .foot { margin-top: 22px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
        .pill { height: 38px; padding: 0 16px; border-radius: 999px; font-size: 14px; font-weight: 600; color: var(--ink); background: rgba(255, 255, 255, .1); transition: background .15s, color .15s; }
        .pill:hover { background: rgba(255, 255, 255, .18); }
        .pill.on { background: #f5f5f6; color: #0a0a0a; }
        .foot :global(.vol) { width: 150px; color: rgba(245, 245, 246, .8); }
        @media (prefers-reduced-transparency: reduce) { .pnl, .dp :global(.orb) { background: #1b1b1c; -webkit-backdrop-filter: none; backdrop-filter: none; } }
      `}</style>
    </div>
  );
}

function Lyrics({ track }: { track: Track }) {
  const { data, isLoading } = useLyrics(track);
  const position = usePlayer((s) => s.position);
  const box = useRef<HTMLDivElement>(null);
  const ms = position * 1000 + 250;
  const synced = !!data?.synced;
  const activeIdx = synced ? Math.max(0, (data?.lines ?? []).findLastIndex((l) => l.t <= ms)) : -1;

  useEffect(() => {
    if (!synced || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-i="${activeIdx}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeIdx, synced]);

  return (
    <>
      <div className="ph">
        <span className="eyebrow">Lyrics</span>
        <button className="icon-btn sm" aria-label="Close" onClick={() => usePlayer.getState().setPanel('lyrics')}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="lyr" ref={box}>
        {isLoading && <p className="muted msg">Finding lyrics…</p>}
        {!isLoading && !data && <p className="muted msg">No lyrics found for this song.</p>}
        {data?.lines.map((l, i) => (
          <p
            key={i}
            data-i={i}
            className={synced ? (i === activeIdx ? 'cur' : i < activeIdx ? 'past' : '') : 'plain'}
            onClick={() => synced && l.t >= 0 && usePlayer.getState().seek(l.t / 1000)}
          >
            {l.text || ' '}
          </p>
        ))}
        {data && <p className="src">Lyrics · {data.source}</p>}
      </div>
      <style jsx>{`
        .ph { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 6px 22px; border-bottom: 1px solid var(--border); }
        .lyr { flex: 1; overflow-y: auto; padding: 18px 24px 40vh; scrollbar-width: thin; }
        p { margin: 0 0 14px; font-size: 24px; line-height: 1.25; font-weight: 600; letter-spacing: -.03em; color: var(--border-2); transition: color .3s var(--ease); cursor: pointer; }
        p.cur { color: var(--text); }
        p.past { color: var(--muted); opacity: .7; }
        p.plain { color: var(--text); font-size: 17px; font-weight: 500; cursor: default; margin-bottom: 6px; letter-spacing: -.012em; }
        p.src { font-size: 12px; font-weight: 500; color: var(--muted); margin-top: 28px; letter-spacing: 0; cursor: default; }
        p.msg { font-size: 14px; font-weight: 400; letter-spacing: 0; color: var(--muted); cursor: default; }
      `}</style>
    </>
  );
}

function Queue() {
  const localQueue = usePlayer((s) => s.queue);
  const localIndex = usePlayer((s) => s.index);
  const localPlaying = usePlayer((s) => s.playing);
  const remote = useConnect((s) => remoteDevice(s));
  const queue: Track[] = remote ? [...(remote.track ? [remote.track] : []), ...(remote.queue ?? [])] : localQueue;
  const index = remote ? 0 : localIndex;
  const playing = remote ? !!remote.playing : localPlaying;
  const go = (i: number) => (remote ? void (i > 0 && sendCommand(remote.id, { type: 'skipto', offset: i })) : usePlayer.getState().jump(i));
  const autoplay = usePlayer((s) => s.autoplay);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.querySelector('.q.cur')?.scrollIntoView({ block: 'center' });
  }, []);

  return (
    <>
      <div className="ph">
        <span className="eyebrow">Up next · {Math.max(0, queue.length - index - 1)}</span>
        <div className="row" style={{ gap: 4 }}>
          <button className={`btn sm${autoplay ? ' primary' : ''}`} onClick={() => usePlayer.setState({ autoplay: !autoplay })}>
            Autoplay {autoplay ? 'on' : 'off'}
          </button>
          <button className="icon-btn sm" aria-label="Close" onClick={() => usePlayer.getState().setPanel('queue')}>
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>
      <div className="list" ref={listRef}>
        {queue.map((t, i) => (
          <div key={`${t.id}-${i}`} className={`q${i === index ? ' cur' : ''}${i < index ? ' past' : ''}`} role="button" tabIndex={0} aria-label={`Play ${t.title}`} onClick={() => go(i)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(i); } }}>
            <Cover src={t.thumb} size={40} radius={8} />
            <div className="grow">
              <div className="clamp1" style={{ fontWeight: 500, fontSize: 13.5 }}>{t.title}</div>
              <div className="clamp1 muted" style={{ fontSize: 12.5 }}>{artistNames(t.artists)}</div>
            </div>
            {i === index ? (
              playing ? <Bars /> : null
            ) : remote ? null : (
              <button
                className="icon-btn sm x"
                aria-label="Remove from queue"
                onClick={(e) => {
                  e.stopPropagation();
                  usePlayer.getState().removeAt(i);
                }}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
      <style jsx>{`
        .ph { display: flex; align-items: center; justify-content: space-between; padding: 12px 12px 10px 22px; border-bottom: 1px solid var(--border); }
        .list { flex: 1; overflow-y: auto; padding: 8px 10px 20px; }
        .q { touch-action: manipulation; display: flex; align-items: center; gap: 12px; padding: 6px 10px; border-radius: 12px; cursor: pointer; transition: background .2s; }
        .q:hover { background: var(--surface-2); }
        .q.cur { background: var(--signal-soft); }
        .q.past { opacity: .5; }
        .x { opacity: 0; }
        .q:hover .x { opacity: 1; }
      `}</style>
    </>
  );
}
