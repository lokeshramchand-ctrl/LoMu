'use client';
import { useEffect, useRef } from 'react';
import { usePlayer } from '@/player/store';
import { useLyrics } from '@/data/queries';
import { artistNames } from '@/lib/format';
import type { Track } from '@/lib/types';
import { Cover } from './Art';
import { Icon } from './Icon';
import { Bars } from './Cards';
import { useConnect, remoteDevice, sendCommand } from '@/player/connect';

export function Lyrics({ track, at, seek }: { track: Track; at?: number; seek?: (s: number) => void }) {
  const { data, isLoading } = useLyrics(track);
  const localPos = usePlayer((s) => s.position);
  const position = at ?? localPos;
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
            onClick={() => synced && l.t >= 0 && (seek ?? usePlayer.getState().seek)(l.t / 1000)}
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

export function Queue() {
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
