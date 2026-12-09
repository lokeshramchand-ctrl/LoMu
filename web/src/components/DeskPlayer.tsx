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
  const tilt = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--rx', `${(((e.clientY - r.top) / r.height) - .5) * -8}deg`);
    e.currentTarget.style.setProperty('--ry', `${(((e.clientX - r.left) / r.width) - .5) * 8}deg`);
  };
  const untilt = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.style.setProperty('--rx', '0deg');
    e.currentTarget.style.setProperty('--ry', '0deg');
  };

  return (
    <div className={`dp${expanded ? ' open' : ''}`} aria-hidden={!expanded} role="dialog" aria-label="Now playing">
      <div className={`bg${playing ? ' live' : ''}`} key={`bg-${hi ?? track.thumb}`} style={{ backgroundImage: glow }} />
      <div className="shade" />

      <header className="bar">
        <button className="grip" aria-label="Close player" onClick={close}>
          <span />
        </button>
      </header>

      <div className={`stage${panel ? ' wide' : ''}`}>
        <div className={`art${playing ? '' : ' rest'}`} key={`art-${track.thumb}`} style={{ backgroundImage: art }} onPointerMove={tilt} onPointerLeave={untilt}>
          <HiArt track={track} px={3000} on={expanded} />
        </div>

        <div className="col">
          {panel && <aside className="pnl fade-in">{panel === 'lyrics' ? <Lyrics track={track} at={remote ? rpos : undefined} seek={remote ? seekTo : undefined} /> : <Queue />}</aside>}
          <div className="info">
            {from && <div className="from in" key={`from-${track.id}`}>{from}</div>}
            <div className="head in" key={`head-${track.id}`}>
              <div className="grow">
                <h1 className="title clamp1">{track.title}</h1>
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
              <button className={`orb${liked ? ' on' : ''}`} aria-label={liked ? 'Remove from liked songs' : 'Like'} aria-pressed={liked} onClick={() => useLibrary.getState().toggleLike(track)}>
                <span key={String(liked)} className="pop"><Icon name={liked ? 'heartFill' : 'heart'} size={15} /></span>
              </button>
              <button className="orb" aria-label="More" onClick={(e) => useMenu.getState().open(track, e)}>
                <Icon name="more" size={15} />
              </button>
            </div>

            <div className="scrub">
              {remote ? <Seek remain remote={{ position: rpos, duration: remote.duration ?? track.duration ?? 0, onSeek: seekTo }} /> : <Seek remain />}
            </div>

            <div className="ctl">
              <button className="sk" aria-label="Previous" onClick={() => (remote ? cmd({ type: 'prev' }) : P.prev())}>
                <Icon name="rew" size={36} />
              </button>
              <button className="pp" aria-label={playing ? 'Pause' : 'Play'} onClick={() => (remote ? cmd({ type: 'toggle' }) : P.toggle())}>
                {buffering ? <span className="spinner" /> : <span key={playing ? 'pause' : 'play'} className="swap"><Icon name={playing ? 'pause' : 'play'} size={34} /></span>}
              </button>
              <button className="sk" aria-label="Next" onClick={() => (remote ? cmd({ type: 'next' }) : P.next())}>
                <Icon name="ffw" size={36} />
              </button>
            </div>

            <Volume remote={remote ? { volume: vol ?? remote.volume ?? 1, set: setRemoteVolume } : undefined} />
          </div>
        </div>
      </div>

      <footer className="dock">
        <button className={`tog${panel === 'lyrics' ? ' on' : ''}`} aria-label="Lyrics" aria-pressed={panel === 'lyrics'} onClick={() => P.setPanel('lyrics')}>
          <Icon name="lyrics" size={20} />
        </button>
        <div className="capsule">
          <button className={`tog${shuffle ? ' on' : ''}`} aria-label="Shuffle" aria-pressed={shuffle} onClick={() => (remote ? cmd({ type: 'shuffle', on: !shuffle }) : P.toggleShuffle())}>
            <Icon name="shuffle" size={17} />
          </button>
          <button className={`tog${repeat !== 'off' ? ' on' : ''}`} aria-label={`Repeat ${repeat}`} onClick={() => (remote ? cmd({ type: 'repeat', mode: NEXT_REPEAT[repeat] }) : P.cycleRepeat())}>
            <Icon name={repeat === 'one' ? 'repeatOne' : 'repeat'} size={17} />
          </button>
          <DevicesButton className="tog" />
        </div>
        <button className={`tog${panel === 'queue' ? ' on' : ''}`} aria-label="Up next" aria-pressed={panel === 'queue'} onClick={() => P.setPanel('queue')}>
          <Icon name="queue" size={20} />
        </button>
      </footer>

      <style jsx>{`
        .dp {
          --text: #e6e6e8; --ink: #f5f5f6; --muted: rgba(245, 245, 246, .6); --faint: rgba(245, 245, 246, .4);
          --border: rgba(255, 255, 255, .08); --border-2: rgba(255, 255, 255, .22); --surface-2: rgba(255, 255, 255, .08); --card-hover: #2a2a2d;
          --signal: #f5f5f6; --signal-hi: #fff; --signal-t: #fff; --signal-soft: rgba(255, 255, 255, .12); --on-signal: #0a0a0a; --on-ink: #0a0a0a;
          --pill: rgba(255, 255, 255, .1); --pill-hover: rgba(255, 255, 255, .2); --row-hover: rgba(255, 255, 255, .08); --lift-hi: 0 0 0 1px rgba(255, 255, 255, .12);
          --a: clamp(240px, min(48vh, 32vw), 560px);
          color-scheme: dark; color: var(--ink);
          position: fixed; inset: 0; z-index: 70; overflow: hidden; background: #000;
          transform: translateY(102%); visibility: hidden; transition: transform .5s var(--ease-out), visibility 0s .5s;
        }
        .dp.open { transform: none; visibility: visible; transition: transform .5s var(--ease-out); }
        .bg { position: absolute; inset: -20%; background: center / cover no-repeat; filter: blur(90px) saturate(1.2) brightness(.4); animation: show .7s ease both; }
        .shade { position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 40%, rgba(0, 0, 0, .1), rgba(0, 0, 0, .6) 100%); }
        @keyframes show { from { opacity: 0; } }
        .bar { position: absolute; top: 0; left: 0; right: 0; z-index: 5; height: 40px; display: flex; align-items: center; justify-content: center; }
        :global(.win-app) .bar { height: 86px; align-items: flex-start; padding-top: 14px; -webkit-app-region: drag; }
        :global(.win-app) .bar :global(button) { -webkit-app-region: no-drag; }
        .grip { width: 72px; height: 32px; display: grid; place-items: center; }
        .grip span { width: 36px; height: 4px; border-radius: 4px; background: rgba(255, 255, 255, .4); transition: background .15s, transform .15s; }
        .grip:hover span { background: rgba(255, 255, 255, .75); }
        .grip:active span { transform: scale(.96); }
        .stage { position: absolute; inset: 56px 40px 110px; z-index: 4; display: flex; align-items: center; justify-content: center; gap: calc(var(--a) * .13); min-width: 0; }
        .art { position: relative; flex: none; width: var(--a); height: var(--a); border-radius: 10px; overflow: hidden; background: #1b1b1c center / cover no-repeat; box-shadow: 0 30px 80px rgba(0, 0, 0, .5), 0 0 0 1px rgba(255, 255, 255, .08); animation: show .45s ease both; transition: width .3s var(--ease-out), height .3s var(--ease-out); }
        .stage.wide { --a: clamp(220px, min(40vh, 26vw), 420px); }
        .col { flex: none; width: var(--a); min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 22px; transition: width .3s var(--ease-out); }
        .stage.wide .col { width: min(calc(var(--a) * 1.7), 52vw - 40px); height: 100%; }
        .pnl { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border-radius: 16px; background: rgba(0, 0, 0, .22); -webkit-backdrop-filter: blur(40px); backdrop-filter: blur(40px); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .08); }
        .dp .pnl :global(.ph) { border-bottom: 0; }
        .pnl :global(.ph .eyebrow) { font-family: var(--font-text); font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: rgba(245, 245, 246, .7); }
        .pnl :global(.lyr p:not(.src):not(.msg):not(.plain)) { font-family: var(--font-display); font-size: 26px; font-weight: 500; line-height: 1.2; letter-spacing: -.02em; color: rgba(245, 245, 246, .35); opacity: 1; }
        .pnl :global(.lyr p.cur) { color: #fff; }
        .info { flex: none; }
        .from { font-size: 12px; font-weight: 600; letter-spacing: .04em; color: rgba(245, 245, 246, .6); }
        .head { margin-top: 8px; display: flex; align-items: center; gap: 8px; }
        .title { margin: 0; font-family: var(--font-text); font-weight: 600; font-size: 21px; line-height: 1.25; letter-spacing: -.01em; color: #fff; }
        .sub { margin-top: 3px; font-size: 16px; font-weight: 400; color: rgba(245, 245, 246, .55); }
        .sub :global(a:hover) { color: #fff; text-decoration: underline; }
        .dot { opacity: .5; }
        .dp :global(.orb) { width: 26px; height: 26px; flex: none; border-radius: 50%; display: grid; place-items: center; color: rgba(255, 255, 255, .85); background: rgba(255, 255, 255, .2); transition: transform .1s ease-out, background .15s; }
        .dp :global(.orb:hover) { background: rgba(255, 255, 255, .3); }
        .dp :global(.orb:active) { transform: scale(.96); }
        .dp :global(.orb.on) { color: #0a0a0a; background: #fff; }
        .scrub { margin-top: 18px; }
        .scrub :global(.seek) { flex-wrap: wrap; gap: 6px 0; justify-content: space-between; }
        .scrub :global(.track) { order: -1; flex: 1 0 100%; height: 4px; border-radius: 4px; background: rgba(255, 255, 255, .25); overflow: hidden; transition: height .16s ease-out; }
        .scrub :global(.seek.drag .track), .scrub :global(.track:focus-visible) { height: 8px; }
        .scrub :global(.track::before) { inset: -10px 0; }
        .scrub :global(.fill), .scrub :global(.track:hover .fill) { border-radius: 0; background: rgba(255, 255, 255, .85); }
        .scrub :global(.knob) { display: none; }
        .scrub :global(.time) { width: auto; font-family: var(--font-text); font-size: 12px; letter-spacing: .01em; color: rgba(245, 245, 246, .55); transition: color .15s; }
        .scrub :global(.seek.drag .time) { color: #fff; }
        .ctl { margin-top: 26px; display: flex; align-items: center; justify-content: center; gap: calc(var(--a) * .2); }
        .ctl button { display: grid; place-items: center; color: #fff; transition: transform .1s ease-out, opacity .15s; }
        .ctl button:active { transform: scale(.96); }
        .sk { width: 56px; height: 48px; }
        .sk:hover { opacity: .75; }
        .pp { width: 56px; height: 56px; }
        .spinner { width: 26px; height: 26px; border-radius: 50%; border: 2px solid rgba(255, 255, 255, .25); border-top-color: #fff; animation: spin .8s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        .info :global(.vol) { margin-top: 26px; width: 100%; color: rgba(245, 245, 246, .6); }
        .info :global(.vol .icon-btn) { color: inherit; }
        .info :global(.vol input) { background: linear-gradient(to right, rgba(255, 255, 255, .9) var(--v), rgba(255, 255, 255, .25) var(--v)); }
        .dock { position: absolute; left: 0; right: 0; bottom: 28px; z-index: 5; display: flex; align-items: center; justify-content: center; gap: 28px; }
        .capsule { display: flex; align-items: center; height: 40px; border-radius: 999px; background: rgba(255, 255, 255, .12); -webkit-backdrop-filter: blur(30px); backdrop-filter: blur(30px); }
        .capsule > :global(*) { position: relative; }
        .capsule > :global(* + *)::before { content: ''; position: absolute; left: 0; top: 10px; bottom: 10px; width: 1px; background: rgba(255, 255, 255, .15); }
        .dock :global(.tog) { width: 44px; height: 40px; display: grid; place-items: center; color: rgba(245, 245, 246, .6); transition: color .15s, transform .1s ease-out; }
        .dock :global(.tog:hover), .dock :global(.tog.on) { color: #fff; }
        .dock :global(.tog:active) { transform: scale(.96); }
        .bg.live { animation: show .7s ease both, breathe 9s ease-in-out .7s infinite; }
        @keyframes breathe { 50% { transform: scale(1.08) rotate(1.5deg); } }
        .art { --rx: 0deg; --ry: 0deg; transform: perspective(900px) rotateX(var(--rx)) rotateY(var(--ry)); transition: transform .35s var(--ease-out), width .3s var(--ease-out), height .3s var(--ease-out), box-shadow .35s; will-change: transform; }
        .art:hover { box-shadow: 0 40px 100px rgba(0, 0, 0, .6), 0 0 0 1px rgba(255, 255, 255, .14); transition: transform .08s linear, box-shadow .35s; }
        .art.rest { transform: perspective(900px) scale(.9); box-shadow: 0 12px 30px rgba(0, 0, 0, .4), 0 0 0 1px rgba(255, 255, 255, .08); }
        .in { animation: rise .5s var(--ease-out) both; }
        .from.in { animation-delay: .05s; }
        .head.in { animation-delay: .12s; }
        @keyframes rise { from { opacity: 0; transform: translateY(10px); filter: blur(4px); } }
        .swap { display: grid; place-items: center; animation: swap .3s cubic-bezier(.34, 1.56, .64, 1) both; }
        @keyframes swap { from { opacity: 0; transform: scale(.6) rotate(-25deg); } }
        .pop { display: grid; place-items: center; animation: pop .4s cubic-bezier(.34, 1.56, .64, 1) both; }
        @keyframes pop { 0% { transform: scale(.5); } 60% { transform: scale(1.35); } 100% { transform: scale(1); } }
        .ctl button { transition: transform .2s cubic-bezier(.34, 1.56, .64, 1), opacity .15s; }
        .ctl button:hover { transform: scale(1.1); }
        .ctl button:active { transform: scale(.88); transition-duration: .08s; }
        .sk :global(svg) { transition: transform .2s var(--ease-out); }
        .sk:first-child:active :global(svg) { transform: translateX(-4px); }
        .sk:last-child:active :global(svg) { transform: translateX(4px); }
        .dp :global(.orb) { transition: transform .2s cubic-bezier(.34, 1.56, .64, 1), background .15s; }
        .dp :global(.orb:hover) { transform: scale(1.12); }
        .dp :global(.orb:active) { transform: scale(.9); }
        .scrub :global(.track) { transition: height .2s cubic-bezier(.34, 1.56, .64, 1), background .15s; }
        .scrub :global(.track:hover) { height: 8px; background: rgba(255, 255, 255, .32); }
        .scrub :global(.time) { font-variant-numeric: tabular-nums; }
        .scrub:hover :global(.time) { color: rgba(255, 255, 255, .85); }
        .grip span { transition: width .25s cubic-bezier(.34, 1.56, .64, 1), background .15s, transform .15s; }
        .grip:hover span { width: 52px; }
        .dock :global(.tog) { transition: color .15s, transform .2s cubic-bezier(.34, 1.56, .64, 1); }
        .dock :global(.tog:hover) { transform: translateY(-2px) scale(1.1); }
        .dock :global(.tog:active) { transform: scale(.88); }
        .dock :global(.tog.on) { filter: drop-shadow(0 0 6px rgba(255, 255, 255, .55)); }
        .info :global(.vol input::-webkit-slider-thumb) { transition: transform .15s cubic-bezier(.34, 1.56, .64, 1); }
        .info :global(.vol input:active::-webkit-slider-thumb) { transform: scale(1.3); }
        @media (prefers-reduced-motion: reduce) { .bg.live, .in, .swap, .pop { animation: none; } .art { transform: none !important; } }
        @media (prefers-reduced-transparency: reduce) { .pnl, .capsule { background: #1b1b1c; -webkit-backdrop-filter: none; backdrop-filter: none; } }
      `}</style>
    </div>
  );
}
