import { readFileSync } from 'node:fs';
test('index.html has noindex', () => {
  expect(readFileSync('index.html', 'utf8')).toMatch(/<meta name="robots" content="noindex,nofollow">/);
});
test('vite base is relative', () => {
  expect(readFileSync('vite.config.ts', 'utf8')).toMatch(/base:\s*'\.\/'/);
});
