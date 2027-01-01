# Vendored browser libraries

Unmodified copies from the `preact` and `htm` packages, which the pages load through an import map. `pnpm-lock.yaml` holds their versions, and `tests/agent-pages-vendor.test.mts` checks that the copies match. To update one, run this in the root of the checkout:

```bash
pnpm add -D preact@VERSION
pnpm vendor
```

Licences: `LICENSE-preact` (MIT) and `LICENSE-htm` (Apache-2.0).
