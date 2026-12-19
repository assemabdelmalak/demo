/**
 * Who carries the menu's live events (P4-T02.b, ADR-060, ADR-061). Browsing, `LiveMenu` opens the
 * public `/diner` socket for the restaurant's room. Once the phone is at the table, its
 * participant socket is in that room too, so it carries the menu's events (sold out, the rate, a
 * new version) and `LiveMenu` closes its own: a phone never holds two sockets. When the table's
 * channel ends (the person left, the session closed), `LiveMenu` opens its own again.
 */

/** What `LiveMenu` does with the events and the connection of the table's channel. */
export interface MenuFeedSink {
  event(type: string, envelope: unknown): void;
  /** The carrying connection is live (true) or lost (false). */
  connection(live: boolean): void;
  /** The table's channel took the menu's events over (true) or gave them back (false). */
  carried(yes: boolean): void;
}

/** What the table's channel holds while it carries the menu's events. */
export interface MenuFeedCarrier {
  event(type: string, envelope: unknown): void;
  connection(live: boolean): void;
  /** Gives the events back to `LiveMenu`'s own socket. */
  release(): void;
}

export class MenuFeedRelay {
  private sink: MenuFeedSink | undefined;
  private carrier: object | undefined;

  /** True while a table's channel carries the menu's events. */
  get carried(): boolean {
    return this.carrier !== undefined;
  }

  /** `LiveMenu` listens; returns the way to stop. */
  attach(sink: MenuFeedSink): () => void {
    this.sink = sink;
    return () => {
      if (this.sink === sink) this.sink = undefined;
    };
  }

  /** The table's channel takes the events over (one at a time: a newer carrier replaces one). */
  carry(): MenuFeedCarrier {
    const token = {};
    const wasCarried = this.carried;
    this.carrier = token;
    if (!wasCarried) this.sink?.carried(true);
    const current = () => this.carrier === token;
    return {
      event: (type, envelope) => {
        if (current()) this.sink?.event(type, envelope);
      },
      connection: (live) => {
        if (current()) this.sink?.connection(live);
      },
      release: () => {
        if (!current()) return;
        this.carrier = undefined;
        this.sink?.carried(false);
      },
    };
  }
}

export const menuFeed = new MenuFeedRelay();
