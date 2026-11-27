import { fitSize, applyAlpha, resampleMask, maskBounds, cropSpritePoint } from '../../src/piece/imageIO';

describe('fitSize', () => {
  it('shrinks the long side to max', () => {
    expect(fitSize(4000, 3000, 1024)).toEqual({ width: 1024, height: 768, scale: 0.256 });
    expect(fitSize(3000, 4000, 1024).height).toBe(1024);
  });
  it('never upscales', () => {
    expect(fitSize(200, 100, 1024)).toEqual({ width: 200, height: 100, scale: 1 });
  });
  it('keeps at least 1px', () => {
    expect(fitSize(10000, 1, 1024).height).toBe(1);
  });
});

describe('applyAlpha', () => {
  it('writes alpha into every 4th byte only', () => {
    const rgba = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]);
    applyAlpha(rgba, [0, 128]);
    expect(Array.from(rgba)).toEqual([1, 2, 3, 0, 4, 5, 6, 128]);
  });
});

describe('resampleMask', () => {
  it('upsamples nearest-neighbour to 0/255', () => {
    const m = { width: 2, height: 1, data: new Uint8Array([1, 0]) };
    expect(Array.from(resampleMask(m, 4, 1))).toEqual([255, 255, 0, 0]);
  });
  it('downsamples', () => {
    const m = { width: 4, height: 1, data: new Uint8Array([0, 0, 1, 1]) };
    expect(Array.from(resampleMask(m, 2, 1))).toEqual([0, 255]);
  });
});

describe('maskBounds', () => {
  const mk = (w: number, h: number, on: [number, number][]) => {
    const data = new Uint8Array(w * h);
    for (const [x, y] of on) data[y * w + x] = 1;
    return { width: w, height: h, data };
  };
  it('bounds the foreground with padding, clamped to the mask', () => {
    const m = mk(20, 10, [[5, 3], [8, 6]]);
    expect(maskBounds(m, 2)).toEqual({ x0: 3, y0: 1, x1: 11, y1: 9 });
    expect(maskBounds(m, 0)).toEqual({ x0: 5, y0: 3, x1: 9, y1: 7 });
    expect(maskBounds(mk(20, 10, [[0, 0], [19, 9]]), 5)).toEqual({ x0: 0, y0: 0, x1: 20, y1: 10 });
  });
  it('falls back to the whole mask when empty', () => {
    expect(maskBounds(mk(6, 4, []))).toEqual({ x0: 0, y0: 0, x1: 6, y1: 4 });
  });
});

describe('crop offset math', () => {
  it('resampleMask with a region only reads inside the region', () => {
    const m = { width: 4, height: 1, data: new Uint8Array([1, 0, 1, 1]) };
    expect(Array.from(resampleMask(m, 2, 1, { x0: 1, y0: 0, x1: 3, y1: 1 }))).toEqual([0, 255]);
  });
  it('shifts the centroid by the crop origin in sprite px', () => {
    // centroid at mask px (30, 20), sprite scale 0.5 -> (15, 10) in the full sprite; crop starts at (20, 10)
    expect(cropSpritePoint({ x: 15, y: 10 }, { x0: 20, y0: 10, x1: 60, y1: 50 }, 0.5)).toEqual({ x: 5, y: 5 });
    expect(cropSpritePoint({ x: 7, y: 9 }, { x0: 0, y0: 0, x1: 10, y1: 10 }, 1)).toEqual({ x: 7, y: 9 });
  });
});
