import { isMaskUsable } from '../../src/piece/shape';

describe('isMaskUsable', () => {
  const mk = (w: number, h: number, on: number) => {
    const data = new Uint8Array(w * h);
    data.fill(1, 0, on);
    return { width: w, height: h, data };
  };
  it('rejects empty and near-empty masks', () => {
    expect(isMaskUsable(mk(100, 100, 0))).toBe(false);
    expect(isMaskUsable(mk(100, 100, 50))).toBe(false); // 0.5%
  });
  it('accepts masks at or above the threshold', () => {
    expect(isMaskUsable(mk(100, 100, 100))).toBe(true); // 1%
    expect(isMaskUsable(mk(100, 100, 5000))).toBe(true);
  });
  it('rejects zero-size masks', () => {
    expect(isMaskUsable({ width: 0, height: 0, data: new Uint8Array(0) })).toBe(false);
  });
});
