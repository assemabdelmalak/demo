import 'reflect-metadata';

import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isAction } from '@radd/shared';

import { AppModule } from '../src/app.module';
import { accessPolicyOf, type AccessPolicy } from '../src/authz/access.decorators';
import { testEnv } from './support/env';

interface RouteHandler {
  name: string;
  policy: AccessPolicy | undefined;
}

/**
 * Every route handler in the production module graph. Preview mode builds the graph without
 * instantiating providers, so nothing connects to Postgres or Valkey (as `pnpm openapi` does).
 */
async function collectRoutes(): Promise<RouteHandler[]> {
  const app = await NestFactory.create(AppModule.register(testEnv()), new FastifyAdapter(), {
    preview: true,
    logger: false,
  });
  try {
    const scanner = new MetadataScanner();
    const routes: RouteHandler[] = [];
    for (const module of app.get(ModulesContainer).values()) {
      for (const wrapper of module.controllers.values()) {
        const controller = wrapper.metatype as (new (...args: never[]) => object) | null;
        if (!controller) continue;
        const prototype = controller.prototype as Record<string, unknown>;
        for (const methodName of scanner.getAllMethodNames(prototype)) {
          const handler = prototype[methodName];
          if (typeof handler !== 'function') continue;
          // The same test Nest's router uses to decide a method is a route.
          if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;
          if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
          routes.push({
            name: `${controller.name}.${methodName}`,
            policy: accessPolicyOf(handler, controller),
          });
        }
      }
    }
    return routes;
  } finally {
    await app.close();
  }
}

describe('route access policies (ADR-024)', () => {
  let routes: RouteHandler[];

  beforeAll(async () => {
    routes = await collectRoutes();
  });

  afterAll(() => {
    routes = [];
  });

  it('finds the API routes', () => {
    const names = routes.map((route) => route.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'MeController.me',
        'OrganizationsController.update',
        'RestaurantsController.read',
        'HealthController.live',
      ]),
    );
  });

  it('declares @Public, @AuthenticatedOnly or @RequirePermission on every route', () => {
    const undeclared = routes.filter((route) => route.policy === undefined).map((r) => r.name);
    expect(undeclared, `routes without an access policy: ${undeclared.join(', ')}`).toEqual([]);
  });

  it('names only known actions in @RequirePermission', () => {
    const unknown = routes
      .filter((route) => route.policy?.kind === 'permission' && !isAction(route.policy.action))
      .map((route) => route.name);
    expect(unknown).toEqual([]);
  });

  it('keeps public routes to the known few', () => {
    const publicRoutes = routes.filter((route) => route.policy?.kind === 'public');
    expect(publicRoutes.map((route) => route.name).sort()).toEqual([
      'HealthController.live',
      'HealthController.ready',
      // The phone's analytics (ADR-056): only with a genuine device cookie, limited per device;
      // events naming anything but the restaurant's current menu are dropped.
      'MenuEventsController.ingest',
      // The bill (P5-T02.a, ADR-070, ADR-071): the participant token of that session and the same
      // device, the person still at the table; amounts worked out by the server; only the host
      // changes the split; where each phone orders on its own, only the person's own card; 30
      // reads and 2 requests a person a minute.
      'PublicBillController.addNote',
      'PublicBillController.read',
      // The person's own receipt link (ADR-073), with the same token, also once the table closed.
      'PublicBillController.receipt',
      'PublicBillController.request',
      'PublicBillController.setSplit',
      'PublicBillController.withdrawNote',
      // The current version of a live restaurant's menu, read through `withPublic` (RLS shows no
      // other version), and a draft preview behind a random 32-byte token in Valkey (ADR-041).
      // What diners cannot order right now: IDs only, of a live restaurant's published menu,
      // through `public_unavailable_menu_ids` and the public view (ADR-042).
      'PublicMenuController.liveAvailability',
      'PublicMenuController.preview',
      'PublicMenuController.version',
      // One person's receipt, for whoever holds its signed link, until 30 days after the table
      // closed (ADR-073).
      'PublicReceiptsController.read',
      // The diner's lookups and device cookie (ADR-049): a live restaurant's published profile by
      // its link, an active table by its printed code (through `public_table_by_qr_token`), and
      // a signed anonymous device ID that only keys the rate limiter.
      'PublicResolveController.device',
      'PublicResolveController.restaurant',
      'PublicResolveController.table',
      // A person's draft lines (ADR-062): the same participant token and device, the person
      // still at the table, only their own drafts, 60 changes a minute; lines are checked and
      // priced by the server from the published menu; only the owner sets who shares a line.
      'PublicSessionItemsController.add',
      'PublicSessionItemsController.move',
      'PublicSessionItemsController.remove',
      'PublicSessionItemsController.share',
      'PublicSessionItemsController.update',
      // Sending a round (ADR-063): the same token and device, the person still at the table, the
      // lines checked and priced again by the server; only the host sends everyone's ready
      // drafts, and never the drafts of someone who is not ready; one send a person in 10 s.
      'PublicSessionRoundsController.send',
      // Joining a table (ADR-059): only with a genuine device cookie, five a device a minute; the
      // organisation comes from the table's code. Every session route needs the participant
      // token for that session together with the same device's cookie, and checks in the
      // session's transaction that the person is still there; the host's controls need the host.
      'PublicSessionsController.approve',
      'PublicSessionsController.deny',
      // The session's life (P4-T12, ADR-065): leaving and the host's remove need the same token
      // and the person still there (the host's remove also the host, and nothing of the person's
      // sent); the rating needs the token and comes only once the table closed.
      'PublicSessionsController.feedback',
      'PublicSessionsController.join',
      'PublicSessionsController.leave',
      'PublicSessionsController.lock',
      'PublicSessionsController.me',
      'PublicSessionsController.remove',
      'PublicSessionsController.state',
      'PublicSessionsController.unlock',
      'PublicSessionsController.updateMe',
      // Waiter calls (ADR-065): from a person at the table (the same token and device, still
      // there), or from a phone with a genuine device cookie that has not joined, which joins
      // silently only where a join would let it straight in; one call of each kind a minute.
      'PublicWaiterCallsController.fromSession',
      'PublicWaiterCallsController.fromTable',
      // The members a shared tablet may switch to (ADR-044): only with that device's own cookie,
      // refused like a failed switch otherwise; staff and kitchen with a PIN, no email or user ID.
      'StaffDevicesController.members',
      // A shared tablet may have nobody signed in (ADR-026). It needs the device's own cookie and
      // the member's PIN, counted in Valkey before any check, and refuses every failure alike.
      'StaffDevicesController.switch',
    ]);
  });

  it('keeps super-admin routes to the admin controllers', () => {
    const adminRoutes = routes.filter((route) => route.policy?.kind === 'super_admin');
    expect(adminRoutes.map((route) => route.name).sort()).toEqual([
      'AdminOrganizationsController.list',
      'AdminOrganizationsController.read',
      'AdminOrganizationsController.update',
    ]);
  });
});
