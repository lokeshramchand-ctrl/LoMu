'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { usePlayer } from '@/player/store';
import { useLibrary } from '@/player/library';
import { useArt } from '@/data/queries';
import { appleArt } from '@/lib/artwork';
import type { Track } from '@/lib/types';
import { HiArt } from './Art';
import { Icon } from './Icon';
import { Seek, Volume, useRemotePosition } from './PlayerBar';
import { DevicesButton } from './Devices';
import { useConnect, sendCommand, type Device } from '@/player/connect';
import { useMenu } from './Menu';
import { Lyrics, Queue } from './NowPanels';
const FROM: Record<string, string> = { radio: 'Radio', artist: 'Artist', search: 'Search', liked: 'Liked songs', explore: 'Trending', home: 'Home', album: 'Album', playlist: 'Playlist', mix: 'Mix', wrapped: 'Wrapped', insights: 'Insights', list: 'Your library' };
const fromLabel = (source: string | null) => (source ? FROM[source.split(/[:-]/)[0]] : undefined);


const NEXT_REPEAT = { off: 'all', all: 'one', one: 'off' } as const;

export function DeskPlayer({ track, remote }: { track: Track; remote: Device | null }) {
  const expanded = usePlayer((s) => s.expanded);
  const panel = usePlayer((s) => s.panel);
  const local = {
    playing: usePlayer((s) => s.playing),
    shuffle: usePlayer((s) => s.shuffle),
    repeat: usePlayer((s) => s.repeat),
    buffering: usePlayer((s) => s.buffering),
  };
  const source = usePlayer((s) => s.source);
  const receivedAt = useConnect((s) => s.receivedAt);
  const rpos = useRemotePosition(remote, receivedAt);
  const [vol, setVol] = useState<number | null>(null);
  const volTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const playing = remote ? !!remote.playing : local.playing;
  const shuffle = remote ? !!remote.shuffle : local.shuffle;
  const repeat = remote ? remote.repeat ?? 'off' : local.repeat;
  const buffering = !remote && local.buffering;
  const from = remote ? `Playing on ${remote.name}` : fromLabel(source) && `Playing from ${fromLabel(source)}`;
  const cmd = (c: Record<string, unknown>) => remote && sendCommand(remote.id, c);
  const seekTo = (v: number) => cmd({ type: 'seek', position: v });
  // Dragging the slider fires many changes; the phone only needs the last one.
  const setRemoteVolume = (v: number) => {
    setVol(v);
    clearTimeout(volTimer.current);
    volTimer.current = setTimeout(() => (cmd({ type: 'volume', volume: v }), setTimeout(() => setVol(null), 1500)), 120);
  };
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
        {panel && <aside className="pnl fade-in">{panel === 'lyrics' ? <Lyrics track={track} at={remote ? rpos : undefined} seek={remote ? seekTo : undefined} /> : <Queue />}</aside>}
        <div className="info">
          {from && <div className="from">{from}</div>}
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
            {remote ? <Seek remain remote={{ position: rpos, duration: remote.duration ?? track.duration ?? 0, onSeek: seekTo }} /> : <Seek remain />}
          </div>

          <div className="ctl">
            <button className={`tog${shuffle ? ' on' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => (remote ? cmd({ type: 'shuffle', on: !shuffle }) : P.toggleShuffle())}>
              <Icon name="shuffle" size={20} />
            </button>
            <button className="sk" aria-label="Previous" onClick={() => (remote ? cmd({ type: 'prev' }) : P.prev())}>
              <Icon name="prev" size={28} />
            </button>
            <button className="pp" aria-label={playing ? 'Pause' : 'Play'} onClick={() => (remote ? cmd({ type: 'toggle' }) : P.toggle())}>
              {buffering ? <span className="spinner" /> : <Icon name={playing ? 'pause' : 'play'} size={30} />}
            </button>
            <button className="sk" aria-label="Next" onClick={() => (remote ? cmd({ type: 'next' }) : P.next())}>
              <Icon name="next" size={28} />
            </button>
            <button className={`tog${repeat !== 'off' ? ' on' : ''}`} aria-label={`Repeat ${repeat}`} onClick={() => (remote ? cmd({ type: 'repeat', mode: NEXT_REPEAT[repeat] }) : P.cycleRepeat())}>
              <Icon name={repeat === 'one' ? 'repeatOne' : 'repeat'} size={20} />
            </button>
          </div>

          <div className="foot">
            <div className="row" style={{ gap: 8 }}>
              <button className={`pill${panel === 'lyrics' ? ' on' : ''}`} aria-pressed={panel === 'lyrics'} onClick={() => P.setPanel('lyrics')}>Lyrics</button>
              <button className={`pill${panel === 'queue' ? ' on' : ''}`} aria-pressed={panel === 'queue'} onClick={() => P.setPanel('queue')}>Up next</button>
            </div>
            <Volume remote={remote ? { volume: vol ?? remote.volume ?? 1, set: setRemoteVolume } : undefined} />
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
        :global(.win-app) .bar { top: 0; height: 86px; -webkit-app-region: drag; padding-right: 156px; }
        :global(.win-app) .bar :global(button) { -webkit-app-region: no-drag; }
        :global(.mac-app.win-app) .bar { padding: 0 24px 0 84px; }
        .bg { position: absolute; inset: -20%; background: center / cover no-repeat; filter: blur(100px) saturate(1.6) brightness(.7); animation: show .7s ease both; }
        .shade { position: absolute; inset: 0; background: linear-gradient(to right, rgba(0, 0, 0, 0) 40%, rgba(0, 0, 0, .35) 100%); }
        .art { position: absolute; top: 0; left: 0; bottom: 0; width: min(58%, 100vh); background: center / cover no-repeat; -webkit-mask-image: linear-gradient(to right, #000 0%, #000 62%, transparent 100%); mask-image: linear-gradient(to right, #000 0%, #000 62%, transparent 100%); animation: show .45s ease both; }
        @keyframes show { from { opacity: 0; } }
        .bar { position: absolute; top: 22px; left: 0; right: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between; padding: 0 32px; }
        .dp :global(.orb) { width: 42px; height: 42px; flex: none; border-radius: 50%; display: grid; place-items: center; color: var(--ink); background: rgba(255, 255, 255, .1); -webkit-backdrop-filter: blur(30px) saturate(180%); backdrop-filter: blur(30px) saturate(180%); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .18); transition: transform .1s ease-out, background .15s; }
        .dp :global(.orb:hover) { background: rgba(255, 255, 255, .2); }
        .dp :global(.orb:active) { transform: scale(.96); }
        .orb.like { width: 44px; height: 44px; }
        .col { position: absolute; top: 96px; bottom: 48px; right: 56px; left: min(max(54%, calc(100vh - 40px)), calc(100% - 440px)); z-index: 4; display: flex; flex-direction: column; justify-content: center; gap: 28px; min-width: 0; }
        .pnl { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border-radius: 20px; background: rgba(0, 0, 0, .22); -webkit-backdrop-filter: blur(40px); backdrop-filter: blur(40px); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .08); }
        .dp .pnl :global(.ph) { border-bottom: 0; }
        .pnl :global(.ph .eyebrow) { font-family: var(--font-text); font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: rgba(245, 245, 246, .7); }
        .pnl :global(.lyr p:not(.src):not(.msg):not(.plain)) { font-family: var(--font-display); font-size: 28px; font-weight: 300; line-height: 1.15; letter-spacing: -.025em; color: rgba(245, 245, 246, .35); opacity: 1; }
        .pnl :global(.lyr p.cur) { color: #fff; }
        .info { flex: none; }
        .from { font-size: 12px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: rgba(245, 245, 246, .65); }
        .head { margin-top: 12px; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
        .title { margin: 0; font-family: var(--font-display); font-weight: 200; font-size: clamp(40px, 4.6vw, 72px); line-height: 1; letter-spacing: -.035em; color: #fff; padding-bottom: .06em; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; transition: font-size .3s var(--ease-out); }
        .title.sm { font-size: clamp(30px, 3vw, 44px); -webkit-line-clamp: 2; }
        .sub { margin-top: 10px; font-size: 18px; font-weight: 300; color: rgba(245, 245, 246, .78); }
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
        .ctl button:active { transform: scale(.96); }
        .tog { width: 44px; height: 44px; color: rgba(245, 245, 246, .55); }
        .tog.on { color: #fff; }
        .sk { width: 56px; height: 56px; color: var(--ink); }
        .pp { width: 76px; height: 76px; border-radius: 50%; background: #fff; color: #0a0a0a; box-shadow: 0 10px 30px rgba(0, 0, 0, .3); }
        .ctl .pp:active { transform: scale(.96); }
        .spinner { width: 26px; height: 26px; border-radius: 50%; border: 2px solid rgba(0, 0, 0, .15); border-top-color: #0a0a0a; animation: spin .8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .foot { margin-top: 22px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
        .pill { height: 38px; padding: 0 16px; border-radius: 999px; font-size: 14px; font-weight: 400; color: var(--ink); background: rgba(255, 255, 255, .1); transition: background .15s, color .15s; }
        .pill:hover { background: rgba(255, 255, 255, .18); }
        .pill.on { background: #f5f5f6; color: #0a0a0a; }
        .foot :global(.vol) { width: 150px; color: rgba(245, 245, 246, .8); }
        @media (prefers-reduced-transparency: reduce) { .pnl, .dp :global(.orb) { background: #1b1b1c; -webkit-backdrop-filter: none; backdrop-filter: none; } }
      `}</style>
    </div>
  );
}

