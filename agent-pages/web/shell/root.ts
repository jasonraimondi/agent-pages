const path = location.pathname.match(/^\/[^/]+\/(?:t\/[^/]+\/)?/)?.[0];
if (!path) throw new Error('Missing page root');
export const rootUrl = new URL(path, location.origin);
