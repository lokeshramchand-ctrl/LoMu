'use client';
import { useToast } from '@/lib/toast';

export function ToastHost() {
  const { msg, key } = useToast();
  if (!msg) return null;
  return (
    <div key={key} className="toast fade-in" role="status">
      {msg}
      <style jsx>{`
        .toast { position: fixed; left: 50%; bottom: calc(var(--player-h) + 40px); transform: translateX(-50%); z-index: 90; background: var(--ink); color: var(--on-ink); padding: 12px 20px; border-radius: var(--r); font-weight: 600; font-size: .875rem; box-shadow: var(--lift-hi); }
        @media (max-width: 900px) { .toast { bottom: calc(var(--player-h) + 118px); } }
      `}</style>
    </div>
  );
}
