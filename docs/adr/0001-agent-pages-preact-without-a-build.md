# Agent pages use vendored Preact and htm, with no build step

Status: superseded by ADR 0003, which allows a build step. ADR 0004 introduces the build for the pages, which now use React with TSX.

The agent pages kept typed text alive across server pushes with hand-written DOM bookkeeping, which made every change to a card costly. The page scripts used Preact with `htm` templates, loaded through an import map from copies tracked in `agent-pages/vendor/`, so the checkout served each file as written and an edit needed no rebuild.

`package.json` locked the development tools and the versions of the vendored libraries, and a test held the copies equal to the packages. ADR 0002 says how the pages may use a package when they run.

## Considered Options

- **Svelte, or React with JSX.** Both need a bundler, which ends live edits from the checkout.
- **Alpine.** It is markup-first, so pages that build themselves in script would be rewritten, and it has no components that own their state.
- **The single-file `htm/preact/standalone` bundle.** It carries an old Preact 10 and gets no releases.
- **A CDN or a Nix pin for the library.** A CDN needs internet on the phone. With a Nix pin the server must find a store path, and each update needs a rebuild.
- **Preact and htm served from `node_modules`.** It works without a bundler, but every machine would need an install to replace three small files.
- **A runtime package.** It needed a check that stops a push while a package is missing. ADR 0002 adds that check.
