'use client';
import { useState } from 'react';
import { Icon } from './Icon';
import { useArt } from '@/data/queries';
import { appleArt, googleArt } from '@/lib/artwork';
import type { Track } from '@/lib/types';

// YouTube only makes hq720.jpg for some videos; every video has hqdefault and mqdefault, so step down before giving up.
const SMALLER = ['hq720.jpg', 'hqdefault.jpg', 'mqdefault.jpg'];
const smaller = (url: string) => {
  const i = SMALLER.findIndex((n) => url.includes('/' + n));
  return i >= 0 && i < SMALLER.length - 1 ? url.replace(SMALLER[i], SMALLER[i + 1]) : null;
};

function Img({ src, alt }: { src?: string; alt: string }) {
  const [cur, setCur] = useState(src);
  const [prev, setPrev] = useState(src);
  if (src !== prev) {
    setPrev(src);
    setCur(src);
  }
  if (!cur) return <div className="ph" style={{ width: '100%', height: '100%' }} aria-hidden><Icon name="note" size={20} /></div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={cur} alt={alt} width={512} height={512} loading="lazy" decoding="async" draggable={false} onError={() => setCur(smaller(cur) ?? undefined)} referrerPolicy="no-referrer" />;
}

export function Cover({ src, size, radius, alt = '' }: { src?: string; size: number | string; radius?: number; alt?: string }) {
  return (
    <div className="cover" style={{ width: size, height: size, borderRadius: radius }}>
      <Img src={src} alt={alt} />
    </div>
  );
}

export function Avatar({ src, size, alt = '' }: { src?: string; size: number | string; alt?: string }) {
  return (
    <div className="cover round" style={{ width: size, height: size }}>
      <Img src={src} alt={alt} />
    </div>
  );
}

// Sharpest cover we can find (Apple's catalogue, else Google's original), faded in over whatever is already drawn underneath.
export function HiArt({ track, px, on = true, radius }: { track: Track; px: number; on?: boolean; radius?: number }) {
  const { data, isPending } = useArt(track, on);
  const [ready, setReady] = useState<string | null>(null);
  const src = data?.base ? appleArt(data.base, px) : googleArt(track.thumb, px);
  if (!on || (isPending && !data) || !src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={src}
      src={src}
      alt=""
      className={`hiart${ready === src ? ' ready' : ''}`}
      style={radius ? { borderRadius: radius } : undefined}
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onLoad={() => setReady(src)}
    />
  );
}
