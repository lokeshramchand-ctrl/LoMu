'use client';
import { useState } from 'react';
import { Icon } from './Icon';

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
