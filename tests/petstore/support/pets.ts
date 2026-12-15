import { faker } from '@builders/BaseBuilder';
import PetBuilder, { type Pet } from '@builders/petstore/pet.builder';
import type { petCollection } from '@collections/petstore/pet.collection';
import type { BaseResource } from '@core/BaseResource';
import { expect } from '@fixtures/api.fixture';
import type { Cleanup } from '@fixtures/Cleanup';
import { runContext } from '@utils/run';

export type Pets = BaseResource<typeof petCollection>;
type Response = Awaited<ReturnType<Pets['call']>>;
type PetId = string | number;

/** Invalid pet data may be answered with either status (decision D2 of the test design). */
export const REJECTED = [400, 422];

/** A 1x1 GIF. */
const IMAGE = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const BINARY = { 'content-type': 'application/octet-stream' };
export const imageUpload = { rawBody: IMAGE, headers: BINARY };
export const emptyUpload = { rawBody: '', headers: BINARY };

/** The documented fields of an upload response. */
export const uploadResult: unknown = expect.objectContaining({
  code: expect.any(Number),
  type: expect.any(String),
  message: expect.any(String),
});

/** Text with the run ID that no other record contains. */
export const uniqueText = (): string => `${runContext().runId}-${faker.string.alphanumeric(8)}`;

/**
 * Awaits a request that creates a pet, or could do so by mistake, and registers its cleanup even
 * if the request fails. `sentId` is an id chosen by this test. Any other id the API returns is
 * only deleted when its record contains the run ID, because it may be another user's pet.
 */
export async function tracked(
  pets: Pets,
  cleanup: Cleanup,
  request: Promise<Response>,
  sentId?: unknown,
): Promise<Response> {
  // Invalid payloads can hold an id that is not a number, which identifies nothing.
  if (typeof sentId === 'number') removeLater(pets, cleanup, sentId);
  const response = await request;
  const returnedId = response.ok() ? ownRecordId(await response.text()) : undefined;
  if (returnedId !== undefined) removeLater(pets, cleanup, returnedId);
  return response;
}

/** Precondition: creates a pet, `available` unless stated otherwise, and returns its data. */
export async function createOwnPet(
  pets: Pets,
  cleanup: Cleanup,
  pet: Pet = petWith({ status: 'available' }),
): Promise<Pet> {
  const response = await tracked(pets, cleanup, pets.create(pet), pet.id);
  await expect(response, 'Precondition: create own pet').toHaveStatus(200);
  return pet;
}

/** The base pet with some fields added or replaced. */
export function petWith(fields: Partial<Pet>): Pet {
  return new PetBuilder().valid().with(fields).build();
}

/** Reads a pet that must exist. */
export async function readPet(pets: Pets, id: number): Promise<Pet> {
  const response = await pets.get(id);
  await expect(response, 'Read the pet back').toHaveStatus(200);
  return (await response.json()) as Pet;
}

/** The given pets that a search returned. Everything else in it belongs to other users. */
export async function ownPetsIn(response: Response, ...own: readonly Pet[]): Promise<Pet[]> {
  const found = (await response.json()) as Pet[];
  return found.filter((pet) => own.some(({ id }) => id === pet?.id));
}

/** For ids that other users may have created: a missing pet has no body to validate. */
export async function expectPetSchemaIfFound(response: Response): Promise<void> {
  if (response.status() === 200) await expect(response).toMatchSchema();
}

/** JSON with a category id that a JavaScript number cannot hold exactly. */
export const jsonWithCategoryId = (pet: Pet, id: string): string =>
  `${malformedJson(pet)},"category":{"id":${id},"name":${JSON.stringify(pet.name)}}}`;

/** JSON without its closing brace. */
export const malformedJson = (pet: Pet): string => JSON.stringify(pet).slice(0, -1);

type ExactReviver = (key: string, value: unknown, context: { source?: string }) => unknown;

/** Parses JSON, keeping integers that JavaScript would round as text. */
export function parseExact(text: string): unknown {
  const keepExact: ExactReviver = (_, value, { source }) =>
    Number.isInteger(value) && !Number.isSafeInteger(value) ? source : value;
  // TypeScript's types do not know the third argument yet.
  return JSON.parse(text, keepExact as (key: string, value: unknown) => unknown);
}

function ownRecordId(text: string): PetId | undefined {
  if (!text.includes(runContext().runId)) return undefined;
  try {
    const id = (parseExact(text) as { id?: unknown } | null)?.id;
    return typeof id === 'number' || typeof id === 'string' ? id : undefined;
  } catch {
    return undefined;
  }
}

const scheduled = new WeakMap<Cleanup, Set<PetId>>();

/** Schedules one removal per pet, however many requests touch it. */
function removeLater(pets: Pets, cleanup: Cleanup, id: PetId): void {
  const ids = scheduled.get(cleanup) ?? new Set();
  scheduled.set(cleanup, ids);
  if (ids.has(id)) return;
  ids.add(id);
  cleanup.register(() => pets.remove(id));
}
