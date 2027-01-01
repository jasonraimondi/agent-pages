# The agent pages move to Effect, and a build step is allowed

The agent pages are rewritten piece by piece with Effect 4 on the server and in the commands, and later with React in the browser. This supersedes ADR 0001 and ADR 0002. pnpm installs the packages, and Vite+ (`vite-plus`) checks, formats and tests the new code, and will build the browser part.

Node runs the TypeScript of the server and the commands as it stands, so that part needs no build. React with JSX needs one. That gives up what ADR 0001 kept, an edit in the checkout that the next load of a page shows, for a component model that agents and the user know better. The build will run on the user's machine with each install and before the switch, so a failed build leaves the old pages running. Until React lands, the page scripts stay as they are: vendored Preact and `htm`, without a build.

What ADR 0002 decided about runtime packages stays. They stand under `dependencies` in the root `package.json`, each command compares the lockfile with `node_modules` before it does anything, and the code of a new server is loaded once before the old one stops. The installer fills a folder beside `node_modules` and swaps the two when it is complete, so a failed install keeps the packages that worked. A kill between the two renames of the swap leaves the checkout without packages, and its commands refused, until the next install.

pnpm runs no install script of a package and takes no version that is younger than a week, as npm did here before. It also checks the age of every locked version at each install, so an install of the live pages needs the registry data of the development packages too. `package.json` names its exact version, which the installer gets from the npm registry under the same two rules; npm checks it against the registry, not against the checksums in the lockfile.

## Considered Options

- **A fresh start beside the old pages.** Two versions would need every fix until the new one can do everything.
- **Effect only in new parts.** The parts with the most faults (saved answers, handovers, waiting agents) are old ones.
- **npm.** It works, but the user wants pnpm in all his projects, and pnpm does not let code import a package that is not declared.
- **Corepack to get pnpm.** Node 26 does not ship it, and pnpm advises against it. The installer lets the npm that comes with Node fetch the exact version.
- **mise to get pnpm.** It installs Node for these pages, but on a clean home it refused each pnpm that was tried, because its check of GitHub's attestation failed (mise 2026.11.6).
- **A YAML parser for the check.** The check runs while packages can be missing, so it reads the few lines it needs from `pnpm-lock.yaml` itself.
- **Lint and format everything at once.** It would touch every line of code that is about to be replaced. Both cover only the new code, and the rest joins as it is rewritten.

## Consequences

A process that loads all of `effect` starts about 0.08 seconds later than one that loads only `zod`. With `effect/Effect` alone there is almost no difference, so code imports the modules by their own paths.
