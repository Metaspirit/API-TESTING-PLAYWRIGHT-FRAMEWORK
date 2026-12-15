import type { components } from '@api-types/petstore';
import { BaseBuilder, faker } from '@builders/BaseBuilder';

/** The contract makes `id` optional. Tests always send one, so that they can remove the pet. */
export type Pet = components['schemas']['Pet'] & { id: number };
export type PetStatus = NonNullable<Pet['status']>;

const STATUSES = ['available', 'pending', 'sold'] as const satisfies readonly PetStatus[];

/** Unique in practice, and exact as a JavaScript number. */
export const randomPetId = (): number => faker.number.int({ min: 1, max: Number.MAX_SAFE_INTEGER });

export default class PetBuilder extends BaseBuilder<Pet> {
  /** Cannot find pets without a valid status, because the API has no other general search. */
  override readonly listings = STATUSES.map((status) => ({
    endpoint: 'findPetsByStatus',
    options: { query: { status } },
  }));

  protected readonly rules = {
    id: { type: 'integer', format: 'int64' },
    name: { type: 'string', required: true },
    category: { type: 'object' },
    photoUrls: { type: 'array', required: true },
    tags: { type: 'array' },
    status: { type: 'string', enum: STATUSES },
  } as const;

  /** The "base pet" of the test design. */
  valid(): this {
    return this.set({
      id: randomPetId(),
      name: this.unique(),
      photoUrls: [`${this.unique()}.png`],
    });
  }

  /** A base pet with every documented field. */
  complete(status: PetStatus = 'available'): this {
    return this.valid().set({
      category: { id: randomPetId(), name: this.unique() },
      tags: [
        { id: randomPetId(), name: this.unique() },
        { id: randomPetId(), name: this.unique() },
      ],
      status,
    });
  }
}
