/**
 * Where a staff screen opens its live connection (P4-T03.b, ADR-060). A signed-in browser goes
 * to the API's own address, with WebSockets. A shared tablet's PIN session counts only with the
 * tablet's device cookie, which lives on the console's host (ADR-026), so a tablet connects to
 * the console's own `/socket.io` instead, which relays long-polling only (`socket-relay.server.ts`):
 * no WebSocket upgrade, and no trailing slash on the path.
 */
export interface StaffSocketTarget {
  baseUrl: string;
  options: { transports?: ('polling' | 'websocket')[]; addTrailingSlash?: boolean };
}

export function staffSocketTarget(input: {
  pinSession: boolean;
  apiUrl: string;
  consoleOrigin: string;
}): StaffSocketTarget {
  if (input.pinSession) {
    return {
      baseUrl: input.consoleOrigin,
      options: { transports: ['polling'], addTrailingSlash: false },
    };
  }
  return { baseUrl: input.apiUrl, options: {} };
}
