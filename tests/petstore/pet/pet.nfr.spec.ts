import { expect, test } from '@fixtures/api.fixture';
import { createOwnPet, petWith, readPet, tracked, uniqueText } from '../support/pets';

// Automatic retries are off, because they would repeat the requests and hide 5xx responses.
test.describe('petstore/pet: nfr', { tag: ['@pet', '@nfr'] }, () => {
  test(
    'TC-PET-031 repeat identical pet update returns the same result',
    {
      tag: ['@EG', '@P2'],
      annotation: { type: 'requirement', description: 'SPEC:updatePet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const pet = await createOwnPet(pets, cleanup);
      const { id } = pet;
      const changed = { ...pet, name: uniqueText() };
      const update = () => tracked(pets, cleanup, pets.update(id, changed, { retry: false }), id);

      const first = await update();
      await expect(first).toHaveStatus(200);
      await expect(first).toMatchSchema('petstore.pet.updatePet.200');
      const afterFirst = await readPet(pets, id);

      const second = await update();
      await expect(second).toHaveStatus(200);
      await expect(second).toMatchSchema('petstore.pet.updatePet.200');
      expect(await readPet(pets, id)).toEqual(afterFirst);
    },
  );

  test(
    'TC-PET-063 repeat pet deletion returns no server error and leaves the pet deleted',
    {
      tag: ['@EG', '@P2'],
      annotation: { type: 'requirement', description: 'SPEC:deletePet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup, petWith({ status: 'pending' }));

      const first = await pets.remove(id, { retry: false });
      await expect(first).toHaveStatus(200);

      // The contract does not say which status a second deletion returns (Q9).
      const second = await pets.remove(id, { retry: false });
      expect(second.status(), 'status of the second deletion').toBeLessThan(500);
      await expect(await pets.get(id)).toHaveStatus(404);
    },
  );
});
