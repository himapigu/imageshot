type Sentinel = { release(): Promise<void> };

let wanted = false;
let sentinel: Sentinel | null = null;
let hooked = false;

async function acquire(): Promise<void> {
  if (!wanted || sentinel || document.visibilityState !== 'visible') return;
  const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<Sentinel> } }).wakeLock;
  if (!wl) return;
  try {
    const s = await wl.request('screen');
    if (wanted) sentinel = s;
    else void s.release().catch(() => {});
  } catch (e) {
    console.warn('[wakeLock] request failed', e);
  }
}

/** Keep the screen awake while in a room (the host in particular must not be suspended). */
export function setWakeLock(on: boolean): void {
  wanted = on;
  if (!hooked) {
    hooked = true;
    // The browser drops the lock when the tab is hidden; take it again on return.
    document.addEventListener('visibilitychange', () => {
      sentinel = null;
      void acquire();
    });
  }
  if (on) void acquire();
  else if (sentinel) {
    const s = sentinel;
    sentinel = null;
    s.release().catch(() => {});
  }
}
