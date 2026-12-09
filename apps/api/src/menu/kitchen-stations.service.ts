import { Injectable } from '@nestjs/common';

import { KitchenStationsRepository, MenuCategoriesRepository } from '@radd/db';
import {
  assertCan,
  DomainError,
  type KitchenStationInput,
  type KitchenStationList,
  type KitchenStationView,
  type MemberActor,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { canonical, toKitchenStationView } from './menu-views';

const stationNotFound = () => new DomainError('NOT_FOUND', { detail: 'Kitchen station not found' });

/**
 * Kitchen stations (P2-T03, ADR-038): added, renamed and deleted from the station picker of the
 * category and dish forms. A deleted station is taken off every category and dish first.
 */
@Injectable()
export class KitchenStationsService {
  constructor(
    private readonly stations: KitchenStationsRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly audit: AuditService,
  ) {}

  async list(actor: MemberActor, restaurantId: string): Promise<KitchenStationList> {
    assertCan(actor, 'menu.read');
    const rows = await this.stations.list(restaurantId);
    return { items: rows.map(toKitchenStationView) };
  }

  async create(
    actor: MemberActor,
    restaurantId: string,
    input: KitchenStationInput,
  ): Promise<KitchenStationView> {
    assertCan(actor, 'menu.edit');
    // The same lock as categories, so two new stations never share a position.
    if (!(await this.categories.lockRestaurant(restaurantId))) {
      throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    }
    const view = toKitchenStationView(await this.stations.create(restaurantId, input.name));
    await this.audit.record(
      {
        action: 'menu.station.create',
        entityType: 'kitchen_station',
        entityId: view.id,
        after: view,
      },
      { restaurantId },
    );
    return view;
  }

  async rename(
    actor: MemberActor,
    restaurantId: string,
    stationId: string,
    input: KitchenStationInput,
  ): Promise<KitchenStationView> {
    assertCan(actor, 'menu.edit');
    const current = await this.stations.find(restaurantId, stationId);
    if (!current) throw stationNotFound();
    if (canonical(current.name) === canonical(input.name)) return toKitchenStationView(current);
    const row = await this.stations.rename(restaurantId, stationId, input.name);
    if (!row) throw stationNotFound();
    await this.audit.record(
      {
        action: 'menu.station.update',
        entityType: 'kitchen_station',
        entityId: stationId,
        before: { name: current.name },
        after: { name: row.name },
      },
      { restaurantId },
    );
    return toKitchenStationView(row);
  }

  async delete(actor: MemberActor, restaurantId: string, stationId: string): Promise<void> {
    assertCan(actor, 'menu.edit');
    const current = await this.stations.find(restaurantId, stationId);
    if (!current) throw stationNotFound();
    if (!(await this.stations.delete(restaurantId, stationId))) throw stationNotFound();
    await this.audit.record(
      {
        action: 'menu.station.delete',
        entityType: 'kitchen_station',
        entityId: stationId,
        before: toKitchenStationView(current),
      },
      { restaurantId },
    );
  }
}
