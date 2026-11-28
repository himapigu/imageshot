import { isLowMemory } from '../../src/piece/segment';

const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36';

describe('isLowMemory', () => {
  it('desktop with plenty of memory is not low', () => {
    expect(isLowMemory({ userAgent: desktop, maxTouchPoints: 0, deviceMemory: 8 })).toBe(false);
  });
  it('Android and iPhone are low', () => {
    expect(isLowMemory({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile Safari', maxTouchPoints: 5 })).toBe(true);
    expect(isLowMemory({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 })).toBe(true);
  });
  it('iPadOS posing as a Mac is low', () => {
    expect(isLowMemory({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', maxTouchPoints: 5 })).toBe(true);
  });
  it('userAgentData.mobile or <=4 GB is low', () => {
    expect(isLowMemory({ userAgent: desktop, maxTouchPoints: 0, mobile: true })).toBe(true);
    expect(isLowMemory({ userAgent: desktop, maxTouchPoints: 0, deviceMemory: 4 })).toBe(true);
  });
});
