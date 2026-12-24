'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { artistNames, fmtTime } from '@/lib/format';
import { appleArt, googleArt } from '@/lib/artwork';
import { useStageArt } from '@/data/queries';
import type { Shelf, Track } from '@/lib/types';
import { Cover, HiArt } from './Art';
import { Icon } from './Icon';
import { useLibrary } from '@/player/library';
import { usePlayer } from '@/player/store';
import { warmProps } from '@/lib/warm';

export function DeskTop({ heroes, daily, day, moments, onRepeat, cur }: { heroes: Shelf[]; daily: Shelf[]; day: Shelf[]; moments: Shelf[]; onRepeat: Track[]; cur?: string }) {
  const [at, setAt] = useState(0);
  const i = at % heroes.length;
  const h = heroes[i];
  const songs = h.items.filter((x): x is Track => x.kind === 'song');
  const t = songs[0];
  const liked = useLibrary((s) => (t ? !!s.liked[t.id] : false));
  const { hi, cover } = useStageArt(t);

  useEffect(() => {
    if (heroes.length < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = setInterval(() => !usePlayer.getState().expanded && setAt((a) => a + 1), 9000);
    return () => clearInterval(id);
  }, [heroes.length]);

  if (!t) return null;
  const bg = cover ? `url("${cover}")` : undefined;
  return (
    <div className="hd d-only">
      <section className="hero" aria-label="Featured">
        <div className="hbg" key={`b-${hi ?? t.id}`} style={{ backgroundImage: hi ? `url("${appleArt(hi, 200)}")` : bg }} />
        <div className="hart" key={`a-${t.id}`} style={{ backgroundImage: bg }}>
          <HiArt track={t} px={3000} />
        </div>
        <div className="hshade" />
        <div className="hcopy" key={`c-${t.id}`}>
          <div className="heye">{h.title}</div>
          <h1 className={t.title.length > 34 ? 'sm' : t.title.length > 18 ? 'md' : undefined}>{t.title}</h1>
          <div className="hmeta">
            <span className="nowrap">{artistNames(t.artists)}</span>
            {t.album?.name && <><span className="dot">·</span><span className="nowrap">{t.album.name}</span></>}
            {!!t.duration && <span className="hdur">{fmtTime(t.duration)}</span>}
          </div>
          {h.subtitle && <p>{h.subtitle}</p>}
          <div className="hact">
            <button className="hplay" onClick={() => (songs.length > 1 ? usePlayer.getState().play(songs, 0, { source: 'home-mix' }) : usePlayer.getState().playRadio(t))}>
              <Icon name="play" size={16} />Play
            </button>
            <button className="hglass" onClick={() => usePlayer.getState().playRadio(t)}>
              <Icon name="radio" size={18} />Start radio
            </button>
            <button className="hglass round" aria-label={liked ? 'Remove from liked songs' : 'Like'} aria-pressed={liked} onClick={() => useLibrary.getState().toggleLike(t)}>
              <Icon name={liked ? 'heartFill' : 'heart'} size={20} />
            </button>
          </div>
        </div>
        {heroes.length > 1 && (
          <div className="hdots">
            {heroes.map((x, k) => (
              <button key={x.title} className={k === i ? 'on' : ''} aria-label={`Show ${x.title}`} aria-current={k === i} onClick={() => setAt(k)} />
            ))}
          </div>
        )}
      </section>

      {(daily.length > 0 || onRepeat.length > 0 || day.length > 0 || moments.length > 0) && (
      <div className="drows">
        {daily.length > 0 && (
          <section className="drow">
            <h2>Your mixes</h2>
            <div className="dscroll">
              {daily.map((sh) => {
                const first = sh.items.find((x): x is Track => x.kind === 'song');
                return (
                  <Link key={sh.title} href={`/mix?name=${encodeURIComponent(sh.title)}`} className="mix" {...warmProps(first?.id)}>
                    <span className="mbg" style={{ backgroundImage: first?.thumb ? `url("${googleArt(first.thumb, 800)}")` : undefined }} />
                    <span className="mtext">
                      <b>{sh.title}</b>
                      <span className="clamp1">{sh.subtitle}</span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {onRepeat.length > 0 && (
          <section className="drow">
            <h2><Link href="/mix?name=On%20Repeat" className="hlink">On Repeat<Icon name="right" size={16} /></Link></h2>
            <div className="dscroll">
              {onRepeat.slice(0, 30).map((s, k) => (
                <button key={s.id} className={`rep${cur === s.id ? ' on' : ''}`} onClick={() => usePlayer.getState().play(onRepeat, k, { source: 'home-onrepeat' })} title={`${s.title} by ${artistNames(s.artists)}`} {...warmProps(s.id)}>
                  <span className="rart"><Cover src={s.thumb} size="100%" radius={10} /></span>
                  <span className="clamp1 rt">{s.title}</span>
                  <span className="clamp1 ra">{artistNames(s.artists)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {[{ h: 'For your day', list: day }, { h: 'Moods and throwbacks', list: moments }].filter((r) => r.list.length).map((r) => (
          <section key={r.h} className="drow">
            <h2>{r.h}</h2>
            <div className="dgrid">
              {r.list.map((sh) => {
                const first = sh.items.find((x): x is Track => x.kind === 'song');
                const img = first?.thumb ? `url("${first.thumb}")` : undefined;
                return (
                  <Link key={sh.title} href={`/mix?name=${encodeURIComponent(sh.title)}`} className="day" {...warmProps(first?.id)}>
                    <span className="dbg" style={{ backgroundImage: img }} />
                    <span className="dart" style={{ backgroundImage: img }} />
                    <span className="dtext">
                      <b className="clamp1">{sh.title}</b>
                      <span className="clamp2">{sh.subtitle}</span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      )}

      <style jsx>{`
        .hd { grid-column: 1 / -1; margin: calc(-1 * var(--top-h)) calc(-1 * var(--gutter)) 0; }
        .hero { position: relative; height: 100vh; height: 100dvh; min-height: 520px; overflow: hidden; }
        .hbg { position: absolute; inset: -10%; background: center / cover no-repeat; filter: blur(70px) saturate(1.5); opacity: .55; animation: show .8s ease both; }
        .hart { position: absolute; top: 0; right: 0; bottom: 0; aspect-ratio: 1; max-width: min(68%, 100%); background: center / cover no-repeat; -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 38%); mask-image: linear-gradient(to right, transparent 0%, #000 38%); animation: show .6s ease both; }
        .hshade { position: absolute; inset: 0; background: linear-gradient(to top, var(--bg) 0%, color-mix(in srgb, var(--bg) 75%, transparent) 22%, transparent 55%), linear-gradient(to right, color-mix(in srgb, var(--bg) 70%, transparent) 0%, transparent 55%); }
        @keyframes show { from { opacity: 0; } }
        .hcopy { position: absolute; left: var(--gutter); bottom: calc(var(--player-h) + 72px); z-index: 5; max-width: min(620px, calc(100% - 2 * var(--gutter))); color: var(--ink); animation: rise .5s var(--ease-out) both; }
        .heye { font-size: 13px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: color-mix(in srgb, var(--ink) 75%, transparent); }
        .hcopy h1 { margin: 12px 0 0; font-weight: 200; font-size: clamp(44px, 5vw, 80px); line-height: 1; letter-spacing: -.035em; color: var(--ink); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; padding-bottom: .06em; }
        .hcopy h1.md { font-size: clamp(38px, 3.9vw, 60px); }
        .hcopy h1.sm { font-size: clamp(30px, 2.9vw, 44px); letter-spacing: -.025em; }
        .hmeta { margin-top: 14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 15px; font-weight: 400; color: color-mix(in srgb, var(--ink) 85%, transparent); }
        .hmeta .dot { opacity: .5; }
        .hdur { height: 18px; padding: 0 6px; border-radius: 4px; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 50%, transparent); font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; font-variant-numeric: tabular-nums; }
        .hcopy p { margin-top: 12px; font-size: 16px; line-height: 1.45; color: color-mix(in srgb, var(--ink) 80%, transparent); max-width: 46ch; text-wrap: pretty; }
        .hact { margin-top: 26px; display: flex; align-items: center; gap: 12px; }
        .hact button { height: 50px; border-radius: 999px; font-size: 16px; font-weight: 400; display: flex; align-items: center; gap: 10px; white-space: nowrap; flex: none; transition: transform .15s, background .15s; }
        .hplay { padding: 0 28px 0 22px; background: var(--ink); color: var(--on-ink); }
        .hplay:hover { background: var(--signal-hi); transform: scale(1.03); }
        .hglass { padding: 0 22px; background: color-mix(in srgb, var(--surface-2) 70%, transparent); -webkit-backdrop-filter: blur(30px); backdrop-filter: blur(30px); color: var(--ink); }
        .hglass:hover { background: var(--pill-hover); }
        .hglass.round { width: 50px; padding: 0; justify-content: center; }
        .hact button:active { transform: scale(.96); }
        .hdots { position: absolute; right: var(--gutter); bottom: calc(var(--player-h) + 78px); z-index: 5; display: flex; gap: 8px; }
        .hdots button { width: 6px; height: 6px; border-radius: 3px; background: color-mix(in srgb, var(--ink) 40%, transparent); transition: width .3s, background .3s; }
        .hdots button { position: relative; }
        .hdots button::before { content: ''; position: absolute; inset: -9px -4px; }
        .hdots button.on { width: 28px; background: var(--ink); }
        .drows { position: relative; z-index: 6; margin-top: 0; padding: 40px var(--gutter) 0; display: flex; flex-direction: column; gap: 44px; }
        .drow h2 { margin-bottom: 14px; font-size: 22px; font-weight: 600; letter-spacing: -.015em; color: var(--ink); }
        .drow :global(.hlink) { display: inline-flex; align-items: center; gap: 6px; }
        .drow :global(.hlink svg) { color: var(--muted); }
        .dscroll { display: flex; gap: 18px; overflow-x: auto; scrollbar-width: none; margin: 0 calc(-1 * var(--gutter)); padding: 4px var(--gutter) 8px; scroll-padding: var(--gutter); }
        .dscroll::-webkit-scrollbar { display: none; }
        .dscroll :global(.mix) { flex: 0 0 clamp(260px, 24vw, 340px); aspect-ratio: 16 / 9; position: relative; border-radius: 14px; overflow: hidden; background: var(--surface-2); box-shadow: 0 10px 30px rgba(0, 0, 0, .35); transition: transform .25s var(--ease-out), box-shadow .25s; }
        .dscroll :global(.mix:hover) { transform: scale(1.04); box-shadow: 0 18px 44px rgba(0, 0, 0, .55); }
        .mbg { position: absolute; inset: 0; background: center / cover no-repeat; }
        .mbg::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to top, rgba(0, 0, 0, .78) 0%, rgba(0, 0, 0, 0) 58%); }
        .mtext { position: absolute; left: 16px; right: 16px; bottom: 14px; display: flex; flex-direction: column; min-width: 0; }
        .mtext b { font-family: var(--font-display); font-weight: 300; font-size: 20px; letter-spacing: -.02em; color: #fff; }
        .mtext span { margin-top: 2px; font-size: 13px; color: rgba(245, 245, 246, .78); }
        .rep { flex: 0 0 172px; min-width: 0; text-align: start; display: flex; flex-direction: column; }
        .rart { width: 172px; height: 172px; margin-bottom: 10px; border-radius: 10px; box-shadow: 0 8px 24px rgba(0, 0, 0, .35), 0 0 0 1px var(--row-hover); transition: transform .25s var(--ease-out); }
        .rep:hover .rart { transform: scale(1.05); }
        .rep.on .rart { box-shadow: 0 8px 24px rgba(0, 0, 0, .35), 0 0 0 2px var(--ink); }
        .rt { font-size: 14px; font-weight: 500; color: var(--ink); }
        .ra { font-size: 13px; color: var(--muted); }
        .dgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 18px; }
        .dgrid :global(.day) { position: relative; height: 120px; border-radius: 14px; overflow: hidden; display: flex; align-items: center; gap: 16px; padding: 14px; background: var(--surface); transition: transform .25s var(--ease-out); }
        .dgrid :global(.day:hover) { transform: scale(1.03); }
        .dbg { position: absolute; inset: -20%; background: center / cover no-repeat; filter: blur(40px) saturate(1.4); opacity: .6; }
        .dart { position: relative; flex: none; width: 92px; height: 92px; border-radius: 50%; background: var(--surface-2) center / cover no-repeat; box-shadow: 0 6px 18px rgba(0, 0, 0, .4); }
        .dtext { position: relative; min-width: 0; display: flex; flex-direction: column; }
        .dtext b { font-family: var(--font-display); font-weight: 300; font-size: 18px; letter-spacing: -.015em; color: #fff; }
        .dtext span { margin-top: 2px; font-size: 13px; line-height: 1.35; color: rgba(245, 245, 246, .8); }
        @media (prefers-reduced-transparency: reduce) { .hglass { background: var(--surface-2); -webkit-backdrop-filter: none; backdrop-filter: none; } }
      `}</style>
    </div>
  );
}
