export const rootUrl = new URL(location.pathname.match(/^\/[^/]+\/(?:t\/[^/]+\/)?/)[0], location.origin);
