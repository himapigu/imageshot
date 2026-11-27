import { fitSize, applyAlpha, resampleMask } from '../../src/piece/imageIO';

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
