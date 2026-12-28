import { and, asc, eq } from 'drizzle-orm';

import { type GlossaryTerm } from '@radd/shared';

import { glossaryTerms } from '../schema/restaurants.js';
import { BaseTenantRepository } from '../tenant.js';

/**
 * The words a restaurant writes its own way, for translations (P6-T04.a, ADR-079). Every query also
 * names the organisation; RLS is the backstop.
 */
export class GlossaryRepository extends BaseTenantRepository {
  private of(restaurantId: string) {
    return and(
      eq(glossaryTerms.organizationId, this.organizationId),
      eq(glossaryTerms.restaurantId, restaurantId),
    );
  }

  /** In the owner's order: IDs grow with time. */
  async list(restaurantId: string): Promise<GlossaryTerm[]> {
    return this.tx
      .select({ term: glossaryTerms.term, notes: glossaryTerms.notes })
      .from(glossaryTerms)
      .where(this.of(restaurantId))
      .orderBy(asc(glossaryTerms.id));
  }

  /** Puts exactly these words in the list. Lock the restaurant first. */
  async replace(restaurantId: string, terms: readonly GlossaryTerm[]): Promise<void> {
    await this.tx.delete(glossaryTerms).where(this.of(restaurantId));
    if (terms.length === 0) return;
    await this.tx.insert(glossaryTerms).values(
      terms.map(({ term, notes }) => ({
        organizationId: this.organizationId,
        restaurantId,
        term,
        notes,
      })),
    );
  }
}
