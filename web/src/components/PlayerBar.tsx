'use client';
import { useEffect, useRef, useState } from 'react';
import { currentTrack, usePlayer } from '@/player/store';
import { artistNames, fmtTime } from '@/lib/format';
import { Cover } from './Art';
import { Icon } from './Icon';
import { useConnect, remoteDevice, sendCommand, type Device } from '@/player/connect';

type RemoteSeek = { position: number; duration: number; onSeek: (s: number) => void };

export function Seek({ compact = false, remain = false, remote }: { compact?: boolean; remain?: boolean; remote?: RemoteSeek }) {
  const localPos = usePlayer((s) => s.position);
  const localDur = usePlayer((s) => s.duration || currentTrack(s)?.duration || 0);
  const position = remote ? remote.position : localPos;
  const duration = remote ? remote.duration : localDur;
  const seekTo = (v: number) => (remote ? remote.onSeek(v) : usePlayer.getState().seek(v));
  const [drag, setDrag] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const shown = drag ?? position;
  const pct = duration ? Math.min(100, (shown / duration) * 100) : 0;

  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration;
  };
  return (
    <div className={`seek${compact ? ' compact' : ''}${drag != null ? ' drag' : ''}`}>
      {!compact && <span className="time">{fmtTime(shown)}</span>}
      <div
        ref={ref}
        className="track"
        role="slider"
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(shown)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') seekTo(position + 5);
          if (e.key === 'ArrowLeft') seekTo(Math.max(0, position - 5));
        }}
        onPointerDown={(e) => {
          if (!duration) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          setDrag(at(e.clientX));
        }}
        onPointerMove={(e) => drag != null && setDrag(at(e.clientX))}
        onPointerUp={(e) => {
          if (drag == null) return;
          seekTo(at(e.clientX));
          setDrag(null);
        }}
      >
        <div className="fill" style={{ width: `${pct}%` }} />
        <div className="knob" style={{ left: `${pct}%` }} />
      </div>
      {!compact && <span className="time r">{remain ? `-${fmtTime(Math.max(0, duration - shown))}` : fmtTime(duration)}</span>}
      <style jsx>{`
        .seek { display: flex; align-items: center; gap: 8px; width: 100%; }
        .time { font-family: var(--font-num); font-size: .75rem; color: var(--muted); width: 40px; }
        .time.r { text-align: start; }
        .time:first-child { text-align: end; }
        .track { position: relative; flex: 1; height: 4px; border-radius: 99px; background: var(--border-2); cursor: pointer; touch-action: none; }
        .track::before { content: ''; position: absolute; inset: -8px 0; }
        .fill { position: absolute; inset: 0 auto 0 0; border-radius: 99px; background: var(--ink); }
        .track:hover .fill, .track:active .fill { background: var(--signal); }
        .knob { position: absolute; top: 50%; width: 12px; height: 12px; border-radius: 50%; background: var(--ink); transform: translate(-50%, -50%); opacity: 0; transition: opacity .1s; }
        .track:hover .knob, .track:active .knob, .track:focus-visible .knob { opacity: 1; }
        .compact .knob { display: none; }
        .compact .track { height: 2px; }
        .compact .fill, .compact .track:hover .fill { background: var(--ink); }
      `}</style>
    </div>
  );
}

export function useRemotePosition(d: Device | null, receivedAt: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!d?.playing) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [d?.playing]);
  if (!d) return 0;
  const dur = d.duration || Infinity;
  return Math.min(dur, (d.position ?? 0) + (d.playing ? Math.max(0, now - receivedAt) / 1000 : 0));
}

export function Volume({ remote }: { remote?: { volume: number; set: (v: number) => void } }) {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const P = usePlayer.getState();
  const shown = remote ? remote.volume : muted ? 0 : volume;
  return (
    <div className="vol">
      <button className="icon-btn sm" aria-label={shown === 0 ? 'Unmute' : 'Mute'} onClick={() => (remote ? remote.set(shown ? 0 : 0.6) : P.toggleMute())}>
        <Icon name={shown === 0 ? 'mute' : shown < 0.5 ? 'speakerLow' : 'volume'} size={18} />
      </button>
      <input type="range" min={0} max={1} step={0.01} value={shown} aria-label="Volume" onChange={(e) => (remote ? remote.set(Number(e.target.value)) : P.setVolume(Number(e.target.value)))} style={{ ['--v' as string]: `${shown * 100}%` }} />
      <style jsx>{`
        .vol { display: flex; align-items: center; gap: 4px; width: 128px; }
        input { flex: 1; min-width: 0; height: 4px; border-radius: 99px; appearance: none; -webkit-appearance: none; background: linear-gradient(to right, var(--ink) var(--v), var(--border-2) var(--v)); cursor: pointer; outline-offset: 6px; }
        input:hover { background: linear-gradient(to right, var(--signal) var(--v), var(--border-2) var(--v)); }
        input::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; border-radius: 50%; background: var(--ink); opacity: 0; }
        input:hover::-webkit-slider-thumb, input:focus-visible::-webkit-slider-thumb { opacity: 1; }
      `}</style>
    </div>
  );
}

export function PlayerBar() {
  const track = usePlayer(currentTrack);
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const error = usePlayer((s) => s.error);
  const remote = useConnect((s) => remoteDevice(s));
  const receivedAt = useConnect((s) => s.receivedAt);
  const rpos = useRemotePosition(remote, receivedAt);
  const shown = remote ? remote.track ?? undefined : track;
  if (!shown) return null;
  const P = usePlayer.getState();
  const isPlaying = remote ? !!remote.playing : playing;
  const cmd = (type: string) => remote && sendCommand(remote.id, { type });
  const seekCompact = remote ? <Seek compact remote={{ position: rpos, duration: remote.duration ?? shown.duration ?? 0, onSeek: (v) => remote && sendCommand(remote.id, { type: 'seek', position: v }) }} /> : <Seek compact />;
  return (
    <div className="bar">
      <div className="left">
        <button className="meta" onClick={() => (!remote || matchMedia('(min-width: 901px)').matches) && P.setExpanded(true)} aria-label="Open player">
          <Cover src={shown.thumb} size={52} radius={4} />
          <div className="grow" style={{ textAlign: 'start' }}>
            <div className="t clamp1">{shown.title}</div>
            {remote ? (
              <div className="s clamp1 rem">Playing on {remote.name}</div>
            ) : (
              <div className={`s clamp1${error ? ' bad' : ''}`}>{error ?? (buffering ? 'Loading…' : artistNames(shown.artists))}</div>
            )}
          </div>
        </button>
      </div>
      <div className="center">
        <div className="ctrls">
          <button className="icon-btn hide-sm" aria-label="Previous" onClick={() => (remote ? cmd('prev') : P.prev())}>
            <Icon name="prev" size={20} />
          </button>
          <button className="play" aria-label={isPlaying ? 'Pause' : 'Play'} onClick={() => (remote ? cmd('toggle') : P.toggle())}>
            <Icon name={isPlaying ? 'pause' : 'play'} size={16} />
          </button>
          <button className="icon-btn" aria-label="Next" onClick={() => (remote ? cmd('next') : P.next())}>
            <Icon name="next" size={20} />
          </button>
        </div>
      </div>
      <button className="icon-btn hide-sm open" aria-label="Open player" title="Now playing" onClick={() => P.setExpanded(true)}>
        <Icon name="fullscreen" size={16} />
      </button>
      <div className="mobile-progress">{seekCompact}</div>
      <style jsx>{`
        .bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; border-top: 1px solid var(--border); height: var(--player-h); display: grid; grid-template-columns: minmax(180px, 30%) minmax(0, 40%) minmax(180px, 30%); align-items: center; gap: 16px; padding: 0 var(--chrome-x); background: var(--glass); -webkit-backdrop-filter: blur(24px) saturate(150%); backdrop-filter: blur(24px) saturate(150%); animation: rise .3s var(--ease-out) both; }
        @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) { .bar { background: var(--bg); -webkit-backdrop-filter: none; backdrop-filter: none; } }
        .left { display: flex; align-items: center; gap: 12px; min-width: 0; }
        .meta { display: flex; align-items: center; gap: 14px; min-width: 0; }
        .t { font-weight: 500; font-size: 14px; color: var(--ink); }
        .s { color: var(--muted); font-size: 12px; margin-top: 1px; }
        .s.bad { color: var(--red-t); }
        .s.rem { color: var(--signal-t); font-weight: 700; }
        .center { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; max-width: 722px; width: 100%; justify-self: center; }
        .ctrls { display: flex; align-items: center; gap: 20px; }
        .play { width: 40px; height: 40px; border-radius: var(--r); background: var(--signal); color: var(--on-signal); display: grid; place-items: center; transition: background .15s, transform .1s ease-out; }
        .play:hover { background: var(--signal-hi); }
        .play:active { transform: scale(.94); }
        .mobile-progress { display: none; }
        @media (max-width: 900px) {
          .bar { bottom: calc(56px + env(safe-area-inset-bottom)); height: 56px; display: flex; gap: 4px; padding: 0 8px; }
          .left { flex: 1; }
          .center { flex: none; width: auto; }
          .meta :global(.cover) { width: 40px !important; height: 40px !important; }
          :global(.hide-sm) { display: none !important; }
          .mobile-progress { display: block; position: absolute; inset-inline: 8px; bottom: 0; }
        }
        @media (min-width: 901px) {
          .bar { left: 0; right: 0; bottom: 20px; margin-inline: auto; width: min(760px, calc(100% - 48px)); height: 68px; display: flex; gap: 14px; padding: 0 10px; border: 0; border-radius: 20px; overflow: hidden; background: color-mix(in srgb, var(--surface-2) 62%, transparent); -webkit-backdrop-filter: blur(36px) saturate(170%); backdrop-filter: blur(36px) saturate(170%); box-shadow: 0 20px 50px rgba(0, 0, 0, .5), inset 0 0 0 1px var(--row-hover); }
          .left { flex: 1; }
          .meta { gap: 12px; }
          .meta :global(.cover) { width: 48px !important; height: 48px !important; border-radius: 10px !important; }
          .t { font-size: 14px; font-weight: 600; }
          .s { font-size: 13px; }
          .center { width: auto; flex: none; }
          .ctrls { gap: 4px; }
          .ctrls .icon-btn, .open { width: 40px; height: 40px; border-radius: 50%; color: var(--text); }
          .open { color: var(--muted); }
          .open:hover { color: var(--ink); }
          .play { width: 44px; height: 44px; border-radius: 50%; background: var(--ink); color: var(--on-ink); }
          .play:hover { background: var(--signal-hi); }
          .mobile-progress { display: block; position: absolute; left: 0; right: 0; bottom: 0; }
        }
        @media (min-width: 901px) and (prefers-reduced-transparency: reduce), (min-width: 901px) and (prefers-contrast: more) { .bar { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; } }
      `}</style>
    </div>
  );
}
