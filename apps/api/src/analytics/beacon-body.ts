import { type FastifyInstance } from 'fastify';

/** The one route whose body may come as `text/plain` JSON: the analytics beacon (ADR-056). */
export const BEACON_ROUTES: ReadonlySet<string> = new Set(['/v1/public/events']);

/**
 * `navigator.sendBeacon` with a `text/plain` body is a simple request, so a phone can send its
 * analytics without a CORS preflight. Fastify hands such a body over as a string; for the beacon
 * route only, it is read as JSON before validation. A string that is not JSON stays a string and
 * fails validation (`400`) like any bad body.
 */
export function registerBeaconBodies(fastify: FastifyInstance): void {
  fastify.addHook('preValidation', (request, _reply, done) => {
    const route = request.routeOptions.url;
    if (route !== undefined && BEACON_ROUTES.has(route) && typeof request.body === 'string') {
      try {
        request.body = JSON.parse(request.body) as unknown;
      } catch {
        // Left as it is: the route's validation refuses it.
      }
    }
    done();
  });
}
