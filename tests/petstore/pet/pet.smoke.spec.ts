import PetBuilder from '@builders/petstore/pet.builder';
import { expect, test } from '@fixtures/api.fixture';
import { createOwnPet, readPet, tracked, uniqueText } from '../support/pets';

test.describe('petstore/pet: smoke', { tag: ['@pet', '@smoke'] }, () => {
  test(
    'TC-PET-001 create pet with mandatory fields returns 200',
    {
      tag: ['@EP', '@P1'],
      annotation: { type: 'requirement', description: 'SPEC:addPet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const pet = new PetBuilder().valid().build();

      const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.addPet.200');
      expect(await res.json()).toMatchObject(pet);
    },
  );

  test(
    'TC-PET-023 update pet name returns 200',
    {
      tag: ['@contract', '@EP', '@P1'],
      annotation: { type: 'requirement', description: 'SPEC:updatePet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const pet = await createOwnPet(pets, cleanup);
      const { id } = pet;
      const name = uniqueText();

      const res = await tracked(pets, cleanup, pets.update(id, { ...pet, name }), id);

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.updatePet.200');
      expect(await res.json()).toMatchObject({ id, name });
      expect(await readPet(pets, id)).toMatchObject({ id, name });
    },
  );

  test(
    'TC-PET-032 find pets by status available returns 200',
    {
      tag: ['@readonly', '@EP', '@P2'],
      annotation: { type: 'requirement', description: 'SPEC:findPetsByStatus' },
    },
    async ({ resource }) => {
      const pets = resource('petstore', 'pet');

      const res = await pets.call('findPetsByStatus', { query: { status: 'available' } });

      await expect(res).toHaveStatus(200);
      await expect(res).toHaveHeader('content-type', /^application\/json\b/);
      expect(Array.isArray(await res.json()), 'the body is an array').toBe(true);
    },
  );

  test(
    'TC-PET-045 get existing pet returns 200',
    {
      tag: ['@contract', '@EP', '@P1'],
      annotation: { type: 'requirement', description: 'SPEC:getPetById' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const pet = await createOwnPet(pets, cleanup, new PetBuilder().complete().build());

      const res = await pets.get(pet.id);

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.getPetById.200');
      expect(await res.json()).toMatchObject(pet);
    },
  );

  test(
    'TC-PET-060 delete existing pet returns 200',
    {
      tag: ['@contract', '@EP', '@P1'],
      annotation: { type: 'requirement', description: 'SPEC:deletePet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup);

      const res = await pets.remove(id);

      await expect(res).toHaveStatus(200);
      await expect(await pets.get(id)).toHaveStatus(404);
    },
  );
});
