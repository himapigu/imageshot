import type { Mask } from '../shared/types';

/** alpha >= threshold -> 1, else 0. */
export function binarize(alpha: Uint8ClampedArray, width: number, height: number, threshold = 128): Mask {
  const n = width * height;
  const data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = alpha[i] >= threshold ? 1 : 0;
  return { width, height, data };
}

export function maskArea(m: Mask): number {
  let c = 0;
  for (let i = 0; i < m.data.length; i++) if (m.data[i]) c++;
  return c;
}

/** Keep only the largest 4-connected component of 1s (iterative BFS). */
export function largestComponent(m: Mask): Mask {
  const { width: w, height: h, data } = m;
  const n = w * h;
  const out = new Uint8Array(n);
  const label = new Uint8Array(n); // visited
  const queue = new Int32Array(n);
  let bestStart = -1;
  let bestSize = 0;

  for (let s = 0; s < n; s++) {
    if (!data[s] || label[s]) continue;
    let head = 0, tail = 0;
    queue[tail++] = s;
    label[s] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      if (x > 0 && data[p - 1] && !label[p - 1]) { label[p - 1] = 1; queue[tail++] = p - 1; }
      if (x < w - 1 && data[p + 1] && !label[p + 1]) { label[p + 1] = 1; queue[tail++] = p + 1; }
      if (p >= w && data[p - w] && !label[p - w]) { label[p - w] = 1; queue[tail++] = p - w; }
      if (p < n - w && data[p + w] && !label[p + w]) { label[p + w] = 1; queue[tail++] = p + w; }
    }
    if (tail > bestSize) { bestSize = tail; bestStart = s; }
  }

  if (bestStart >= 0) {
    // Re-flood the winner into `out`.
    let head = 0, tail = 0;
    queue[tail++] = bestStart;
    out[bestStart] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      if (x > 0 && data[p - 1] && !out[p - 1]) { out[p - 1] = 1; queue[tail++] = p - 1; }
      if (x < w - 1 && data[p + 1] && !out[p + 1]) { out[p + 1] = 1; queue[tail++] = p + 1; }
      if (p >= w && data[p - w] && !out[p - w]) { out[p - w] = 1; queue[tail++] = p - w; }
      if (p < n - w && data[p + w] && !out[p + w]) { out[p + w] = 1; queue[tail++] = p + w; }
    }
  }
  return { width: w, height: h, data: out };
}

/** Turn 0s that cannot reach the border (4-neighbour) into 1s. */
export function fillHoles(m: Mask): Mask {
  const { width: w, height: h, data } = m;
  const n = w * h;
  const outside = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (p: number) => {
    if (!data[p] && !outside[p]) { outside[p] = 1; queue[tail++] = p; }
  };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (p >= w) seed(p - w);
    if (p < n - w) seed(p + w);
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = outside[i] ? 0 : 1;
  return { width: w, height: h, data: out };
}

export function cleanMask(alpha: Uint8ClampedArray, width: number, height: number): Mask {
  return fillHoles(largestComponent(binarize(alpha, width, height)));
}
