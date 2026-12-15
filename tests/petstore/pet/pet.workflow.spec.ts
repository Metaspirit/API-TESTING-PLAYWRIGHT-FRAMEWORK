import type { PetStatus } from '@builders/petstore/pet.builder';
import { expect, test } from '@fixtures/api.fixture';
import { createOwnPet, ownPetsIn, petWith, readPet, tracked } from '../support/pets';

interface StatusChange {
  readonly title: string;
  readonly from: PetStatus;
  readonly to: PetStatus;
}

test.describe('petstore/pet: workflow', { tag: ['@pet', '@workflow'] }, () => {
  test.describe(
    'status changes',
    { annotation: { type: 'requirement', description: 'SPEC:updatePet' } },
    () => {
      // One loop per priority, because the lint rule needs literal tags.
      const towardsSale: StatusChange[] = [
        {
          title: 'TC-PET-070 change pet status from available to pending returns 200',
          from: 'available',
          to: 'pending',
        },
        {
          title: 'TC-PET-071 change pet status from available to sold returns 200',
          from: 'available',
          to: 'sold',
        },
        {
          title: 'TC-PET-073 change pet status from pending to sold returns 200',
          from: 'pending',
          to: 'sold',
        },
      ];
      for (const { title, from, to } of towardsSale) {
        test(title, { tag: ['@ST', '@P1'] }, async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = await createOwnPet(pets, cleanup, petWith({ status: from }));
          const { id } = pet;

          const res = await tracked(pets, cleanup, pets.update(id, { ...pet, status: to }), id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.updatePet.200');
          expect(await readPet(pets, id)).toMatchObject({ id, status: to });
        });
      }

      const otherChanges: StatusChange[] = [
        {
          title: 'TC-PET-072 change pet status from pending to available returns 200',
          from: 'pending',
          to: 'available',
        },
        {
          title: 'TC-PET-074 change pet status from sold to available returns 200',
          from: 'sold',
          to: 'available',
        },
        {
          title: 'TC-PET-075 change pet status from sold to pending returns 200',
          from: 'sold',
          to: 'pending',
        },
      ];
      for (const { title, from, to } of otherChanges) {
        test(title, { tag: ['@ST', '@P2'] }, async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = await createOwnPet(pets, cleanup, petWith({ status: from }));
          const { id } = pet;

          const res = await tracked(pets, cleanup, pets.update(id, { ...pet, status: to }), id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.updatePet.200');
          expect(await readPet(pets, id)).toMatchObject({ id, status: to });
        });
      }

      test(
        'TC-PET-078 update deleted pet returns 404',
        { tag: ['@ST', '@P2'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = await createOwnPet(pets, cleanup);
          await expect(await pets.remove(pet.id), 'Precondition: delete own pet').toHaveStatus(200);

          const res = await tracked(pets, cleanup, pets.update(pet.id, pet), pet.id);

          await expect(res).toHaveStatus(404);
        },
      );
    },
  );

  test(
    'TC-PET-076 sell and remove a pet returns 200 at every step',
    {
      tag: ['@UC', '@P1'],
      annotation: [
        { type: 'requirement', description: 'SPEC:addPet' },
        { type: 'requirement', description: 'SPEC:updatePet' },
        { type: 'requirement', description: 'SPEC:getPetById' },
        { type: 'requirement', description: 'SPEC:deletePet' },
      ],
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const pet = petWith({ status: 'available' });
      const { id } = pet;

      const created = await tracked(pets, cleanup, pets.create(pet), id);
      await expect(created).toHaveStatus(200);
      await expect(created).toMatchSchema('petstore.pet.addPet.200');
      expect(await readPet(pets, id)).toMatchObject({ id, status: 'available' });

      const toPending = pets.update(id, { ...pet, status: 'pending' });
      const pending = await tracked(pets, cleanup, toPending, id);
      await expect(pending).toHaveStatus(200);
      await expect(pending).toMatchSchema('petstore.pet.updatePet.200');
      expect(await readPet(pets, id)).toMatchObject({ id, status: 'pending' });

      const toSold = pets.update(id, { ...pet, status: 'sold' });
      const sold = await tracked(pets, cleanup, toSold, id);
      await expect(sold).toHaveStatus(200);
      await expect(sold).toMatchSchema('petstore.pet.updatePet.200');
      expect(await readPet(pets, id)).toMatchObject({ id, status: 'sold' });

      await expect(await pets.remove(id)).toHaveStatus(200);
      await expect(await pets.get(id)).toHaveStatus(404);
    },
  );

  test(
    'TC-PET-077 change pet status returns the pet only in the new status search',
    {
      tag: ['@UC', '@P2'],
      annotation: [
        { type: 'requirement', description: 'SPEC:updatePet' },
        { type: 'requirement', description: 'SPEC:findPetsByStatus' },
      ],
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const pet = await createOwnPet(pets, cleanup);

      const request = pets.update(pet.id, { ...pet, status: 'sold' });
      const updated = await tracked(pets, cleanup, request, pet.id);
      await expect(updated).toHaveStatus(200);
      await expect(updated).toMatchSchema('petstore.pet.updatePet.200');

      // Only TC-PET-037 validates the list, which also holds other users' pets.
      const sold = await pets.call('findPetsByStatus', { query: { status: 'sold' } });
      await expect(sold).toHaveStatus(200);
      expect(await ownPetsIn(sold, pet)).toMatchObject([{ id: pet.id, status: 'sold' }]);

      const available = await pets.call('findPetsByStatus', { query: { status: 'available' } });
      await expect(available).toHaveStatus(200);
      expect(await ownPetsIn(available, pet)).toEqual([]);
    },
  );
});
