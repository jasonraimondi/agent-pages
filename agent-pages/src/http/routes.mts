import { Hono, type MiddlewareHandler } from 'hono';
import { fromPage, HttpError, sendText } from '../../http.mts';
import type { Page, Request as PageRequest } from '../../server.mts';

/** What each route of a page gets in `c.env`. The server checked it before, and `path` is below the mount. */
export type PageEnv = { Bindings: PageRequest };

/** Makes a route of a function that answers on the response of Node, as streams, media and uploads need. What it gives Hono is dropped. */
export const sent =
  <Vars,>(answer: (request: PageRequest, vars: Vars) => unknown) =>
  async ({ env, var: vars }: { env: PageRequest; var: Vars }): Promise<Response> => {
    await answer(env, vars);
    return new Response();
  };

export const notFound = sent(({ res }) => sendText(res, 404, 'not found'));

/** Hono answers a HEAD with the GET route. The routes after this one do not. */
export const refuseHead: MiddlewareHandler<PageEnv> = (c, next) =>
  c.req.method === 'HEAD' ? notFound(c) : next();

/** Lets only a page that this server served go on to the route. `what` ends the sentence "only the page may". */
export const pageOnly =
  (what: string): MiddlewareHandler<PageEnv> =>
  (c, next) => {
    if (!fromPage(c.env.req)) throw new HttpError(403, `only the page may ${what}`);
    return next();
  };

/**
 * Gives a page the routes of `app`, which start below its mount. They match the path as the server checked it: Hono
 * alone would decode it first, so that `%61pi/push` got past `localOnly`.
 */
export function mounted<E extends PageEnv>(app: Hono<E>): Pick<Page, 'routes' | 'handle'> {
  const root = new Hono<PageEnv>({ getPath: (_, options) => `/${options?.env?.path}` })
    .onError((err) => {
      throw err;
    })
    .notFound(notFound)
    .route('/', app);
  return {
    routes: app.routes,
    async handle(request) {
      const web = request.web ?? new Request('http://localhost/', { method: request.req.method });
      const response = await root.fetch(web, request);
      if (!request.res.headersSent) return response;
    },
  };
}
