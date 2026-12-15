import PetBuilder, { randomPetId } from '@builders/petstore/pet.builder';
import { expect, test } from '@fixtures/api.fixture';
import {
  createOwnPet,
  emptyUpload,
  imageUpload,
  jsonWithCategoryId,
  malformedJson,
  REJECTED,
  tracked,
  uniqueText,
} from '../support/pets';

const JSON_TYPE = { 'content-type': 'application/json' };
const NOT_A_NUMBER = 'not-a-number';

interface InvalidPet {
  readonly title: string;
  /** Known defect that makes the test fail. */
  readonly issue?: string;
  readonly change: (pet: PetBuilder) => PetBuilder;
}

// The contract defines no error bodies, so only the status is checked.
test.describe('petstore/pet: negative', { tag: ['@pet', '@negative'] }, () => {
  test.describe(
    'addPet',
    { annotation: { type: 'requirement', description: 'SPEC:addPet' } },
    () => {
      // One loop per priority, because the lint rule needs literal tags.
      const highRisk: InvalidPet[] = [
        {
          title: 'TC-PET-007 create pet without name returns 400 or 422',
          issue: 'DEF-PET-002',
          change: (pet) => pet.invalid('name', 'missing'),
        },
        {
          title: 'TC-PET-008 create pet without photoUrls returns 400 or 422',
          issue: 'DEF-PET-002',
          change: (pet) => pet.invalid('photoUrls', 'missing'),
        },
        {
          title: 'TC-PET-009 create pet with status outside the enum returns 400 or 422',
          issue: 'DEF-PET-003',
          change: (pet) => pet.invalid('status', 'notInEnum'),
        },
      ];
      for (const { title, issue, change } of highRisk) {
        const annotation = issue ? [{ type: 'issue', description: issue }] : [];

        test(title, { tag: ['@EP', '@P1'], annotation }, async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = change(new PetBuilder().valid()).build();

          const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

          await expect(res).toHaveStatus(REJECTED);
        });
      }

      const mediumRisk: InvalidPet[] = [
        {
          title: 'TC-PET-010 create pet with null name returns 400 or 422',
          issue: 'DEF-PET-002',
          change: (pet) => pet.invalid('name', 'null'),
        },
        {
          title: 'TC-PET-011 create pet with numeric name returns 400 or 422',
          issue: 'DEF-PET-004',
          change: (pet) => pet.with({ name: 12345 }),
        },
        {
          title: 'TC-PET-012 create pet with non-numeric id returns 400 or 422',
          change: (pet) => pet.with({ id: NOT_A_NUMBER }),
        },
        {
          title: 'TC-PET-013 create pet with photoUrls as text returns 400 or 422',
          change: (pet) => pet.with({ photoUrls: uniqueText() }),
        },
      ];
      for (const { title, issue, change } of mediumRisk) {
        const annotation = issue ? [{ type: 'issue', description: issue }] : [];

        test(title, { tag: ['@EP', '@P2'], annotation }, async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = change(new PetBuilder().valid()).build();

          const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

          await expect(res).toHaveStatus(REJECTED);
        });
      }

      test(
        'TC-PET-014 create pet with empty body returns 400 or 422',
        { tag: ['@EG', '@P2'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');

          const request = pets.call('addPet', { rawBody: '', headers: JSON_TYPE });
          const res = await tracked(pets, cleanup, request);

          await expect(res).toHaveStatus(REJECTED);
        },
      );

      test(
        'TC-PET-015 create pet with malformed JSON returns 400 or 422',
        { tag: ['@contract', '@EG', '@P2'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = new PetBuilder().valid().build();

          const request = pets.call('addPet', { rawBody: malformedJson(pet), headers: JSON_TYPE });
          const res = await tracked(pets, cleanup, request, pet.id);

          await expect(res).toHaveStatus(REJECTED);
        },
      );

      test(
        'TC-PET-016 create pet with category id above int64 maximum returns 400 or 422',
        { tag: ['@BVA', '@P3'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = new PetBuilder().valid().build();

          const request = pets.call('addPet', {
            rawBody: jsonWithCategoryId(pet, '9223372036854775808'),
            headers: JSON_TYPE,
          });
          const res = await tracked(pets, cleanup, request, pet.id);

          await expect(res).toHaveStatus(REJECTED);
        },
      );
    },
  );

  test.describe(
    'updatePet',
    { annotation: { type: 'requirement', description: 'SPEC:updatePet' } },
    () => {
      test(
        'TC-PET-025 update pet with unused id returns 404',
        { tag: ['@contract', '@EP', '@P1'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = new PetBuilder().valid().build();

          const res = await tracked(pets, cleanup, pets.update(pet.id, pet), pet.id);

          await expect(res).toHaveStatus(404);
        },
      );

      const invalidUpdates: InvalidPet[] = [
        {
          title: 'TC-PET-026 update pet without name returns 400 or 422',
          issue: 'DEF-PET-002',
          change: (pet) => pet.invalid('name', 'missing'),
        },
        {
          title: 'TC-PET-027 update pet with status outside the enum returns 400 or 422',
          issue: 'DEF-PET-003',
          change: (pet) => pet.invalid('status', 'notInEnum'),
        },
      ];
      for (const { title, issue, change } of invalidUpdates) {
        const annotation = issue ? [{ type: 'issue', description: issue }] : [];

        test(title, { tag: ['@EP', '@P1'], annotation }, async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = await createOwnPet(pets, cleanup);
          const invalid = change(new PetBuilder().with(pet)).build();

          const res = await tracked(pets, cleanup, pets.update(pet.id, invalid), pet.id);

          await expect(res).toHaveStatus(REJECTED);
        });
      }

      test(
        'TC-PET-028 update pet with non-numeric id returns 400 or 422',
        { tag: ['@contract', '@EP', '@P2'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = new PetBuilder().valid().with({ id: NOT_A_NUMBER }).build();

          const res = await tracked(pets, cleanup, pets.update(NOT_A_NUMBER, pet));

          await expect(res).toHaveStatus(REJECTED);
        },
      );
    },
  );

  test(
    'TC-PET-036 find pets by status outside the enum returns 400',
    {
      tag: ['@contract', '@readonly', '@EP', '@P2'],
      annotation: { type: 'requirement', description: 'SPEC:findPetsByStatus' },
    },
    async ({ resource }) => {
      const pets = resource('petstore', 'pet');

      const res = await pets.call('findPetsByStatus', { query: { status: 'not-in-enum' } });

      await expect(res).toHaveStatus(400);
    },
  );

  test(
    'TC-PET-042 find pets without the tags parameter returns 400',
    {
      tag: ['@contract', '@readonly', '@EP', '@P2'],
      annotation: { type: 'requirement', description: 'SPEC:findPetsByTags' },
    },
    async ({ resource }) => {
      const res = await resource('petstore', 'pet').call('findPetsByTags');

      await expect(res).toHaveStatus(400);
    },
  );

  test.describe(
    'getPetById',
    { annotation: { type: 'requirement', description: 'SPEC:getPetById' } },
    () => {
      test(
        'TC-PET-046 get pet with unused id returns 404',
        { tag: ['@contract', '@readonly', '@EP', '@P1'] },
        async ({ resource }) => {
          const res = await resource('petstore', 'pet').get(randomPetId());

          await expect(res).toHaveStatus(404);
        },
      );

      test(
        'TC-PET-047 get pet with non-numeric id returns 400',
        { tag: ['@contract', '@readonly', '@EP', '@P2'] },
        async ({ resource }) => {
          const res = await resource('petstore', 'pet').get(NOT_A_NUMBER);

          await expect(res).toHaveStatus(400);
        },
      );

      for (const { title, petId } of [
        {
          title: 'TC-PET-050 get pet with id above int64 maximum returns 400',
          petId: '9223372036854775808',
        },
        {
          title: 'TC-PET-051 get pet with id below int64 minimum returns 400',
          petId: '-9223372036854775809',
        },
      ]) {
        test(title, { tag: ['@readonly', '@BVA', '@P3'] }, async ({ resource }) => {
          const res = await resource('petstore', 'pet').get(petId);

          await expect(res).toHaveStatus(400);
        });
      }
    },
  );

  test(
    'TC-PET-058 update pet by query with non-numeric id returns 400',
    {
      tag: ['@contract', '@EP', '@P2'],
      annotation: { type: 'requirement', description: 'SPEC:updatePetWithForm' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');

      const request = pets.call('updatePetWithForm', {
        params: { petId: NOT_A_NUMBER },
        query: { name: uniqueText(), status: 'available' },
      });
      const res = await tracked(pets, cleanup, request);

      await expect(res).toHaveStatus(400);
    },
  );

  test(
    'TC-PET-061 delete pet with non-numeric id returns 400',
    {
      tag: ['@contract', '@EP', '@P2'],
      annotation: { type: 'requirement', description: 'SPEC:deletePet' },
    },
    async ({ resource }) => {
      const res = await resource('petstore', 'pet').remove(NOT_A_NUMBER);

      await expect(res).toHaveStatus(400);
    },
  );

  test.describe(
    'uploadFile',
    { annotation: { type: 'requirement', description: 'SPEC:uploadFile' } },
    () => {
      test(
        'TC-PET-066 upload without a file returns 400',
        { tag: ['@contract', '@EP', '@P3'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const { id } = await createOwnPet(pets, cleanup);

          const res = await pets.call('uploadFile', { params: { petId: id }, ...emptyUpload });

          await expect(res).toHaveStatus(400);
        },
      );

      test(
        'TC-PET-067 upload image for unused id returns 404',
        { tag: ['@contract', '@EP', '@P3'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const petId = randomPetId();

          const request = pets.call('uploadFile', { params: { petId }, ...imageUpload });
          const res = await tracked(pets, cleanup, request, petId);

          await expect(res).toHaveStatus(404);
        },
      );

      test(
        'TC-PET-068 upload image with non-numeric id returns 400',
        { tag: ['@EP', '@P3'] },
        async ({ resource }) => {
          const pets = resource('petstore', 'pet');

          const res = await pets.call('uploadFile', {
            params: { petId: NOT_A_NUMBER },
            ...imageUpload,
          });

          await expect(res).toHaveStatus(400);
        },
      );
    },
  );
});
