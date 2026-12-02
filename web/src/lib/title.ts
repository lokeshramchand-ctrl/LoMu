'use client';
import { useEffect } from 'react';

// Pages that only know their name after loading data set the tab title here.
export function useTitle(name?: string | null) {
  useEffect(() => {
    if (name) document.title = `${name} · LoMu`;
  }, [name]);
}
