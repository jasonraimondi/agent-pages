# Build the browser pages at install

The installer runs Vite+ on the user's machine. This starts the build step of ADR 0003 while the five pages still use Preact and htm. The server, commands and start page need no compiler. We keep the output out of git so reviews show the changes to the sources.

A build id covers the sources, build settings and locked browser and build packages. With the locked runtime packages in place, the installer first looks for a complete build of that id. After reverting a page edit, run the installer again to switch back to the retained build. If the build is missing and the locked development packages are present, the installer builds locally. Neither path needs the registry or changes `node_modules`.

Otherwise the installer stages the locked packages, including development tools, and copies the browser sources beside them.

Only after the build and its checks succeed does the installer publish the result in `dist/<id>/` by renaming a link over `dist/current` and replace the packages. The preceding build stays available for asset requests from a document that loaded during the switch. All scripts load with the document. A tab that stays open learns the new id from its stream and follows the existing reload rules.

If the build fails, the installer prints the error and discards the staging folder. The packages, current pages and running server stay in place. Commands refuse a missing or stale build before sending anything or stopping the server. Repair the source and install again, or restore the checkout that matches the current build. As in ADR 0003, interruption between package renames can require another install.

Building at server startup would delay the first command and leave a build failure for the next agent. Downloading a build would add a second distribution channel. The existing installer already runs at the point where a person can see and repair the failure.
