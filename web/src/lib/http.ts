let signedOut = () => {};
export const onSignedOut = (f: () => void) => {
  signedOut = f;
};

export async function api(input: string, init?: RequestInit): Promise<Response> {
  let r = await fetch(input, init);
  if (r.status === 401) {
    const rr = await fetch('/api/auth/refresh', { method: 'POST' });
    if (rr.ok) r = await fetch(input, init);
    else signedOut();
  }
  return r;
}
