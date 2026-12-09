let signedOut = () => {};
export const onSignedOut = (f: () => void) => {
  signedOut = f;
};

let refreshing: Promise<boolean> | null = null;

export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST' })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function api(input: string, init?: RequestInit): Promise<Response> {
  let r = await fetch(input, init);
  if (r.status === 401) {
    if (await refreshSession()) r = await fetch(input, init);
    else signedOut();
  }
  return r;
}
