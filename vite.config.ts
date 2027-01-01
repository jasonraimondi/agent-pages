import { defineConfig } from 'vite-plus';

// Code that is not rewritten yet keeps its own style.
const ignorePatterns = [
  '/*',
  '!/vite.config.ts',
  '!/agent-pages',
  '/agent-pages/*',
  '!/agent-pages/src',
  '!/agent-pages/web',
  '/agent-pages/web/**/*.*',
  '!/agent-pages/web/**/*.ts',
  '!/agent-pages/web/**/*.tsx',
];

export default defineConfig({
  fmt: { ignorePatterns, singleQuote: true },
  lint: {
    ignorePatterns,
    options: { typeAware: true, typeCheck: true },
    categories: { correctness: 'error' },
  },
  test: {
    include: ['agent-pages/src/**/*.test.ts'],
    // Some tests go through many desks, and a busy Mac needs far longer for them than the usual 5 seconds.
    testTimeout: 60_000,
  },
});
