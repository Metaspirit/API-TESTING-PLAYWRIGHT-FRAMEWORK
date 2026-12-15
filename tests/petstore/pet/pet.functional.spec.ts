import PetBuilder, { type PetStatus } from '@builders/petstore/pet.builder';
import { expect, test } from '@fixtures/api.fixture';
import {
  createOwnPet,
  expectPetSchemaIfFound,
  imageUpload,
  uploadResult,
  jsonWithCategoryId,
  ownPetsIn,
  parseExact,
  petWith,
  readPet,
  tracked,
  uniqueText,
} from '../support/pets';

test.describe('petstore/pet: functional', { tag: ['@pet', '@functional'] }, () => {
  test.describe(
    'addPet',
    { annotation: { type: 'requirement', description: 'SPEC:addPet' } },
    () => {
      test(
        'TC-PET-002 create pet with all documented fields returns 200',
        { tag: ['@contract', '@EP', '@P1'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = new PetBuilder().complete().build();

          const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.addPet.200');
          expect(await res.json()).toMatchObject(pet);
        },
      );

      const statuses: { title: string; status: PetStatus }[] = [
        { title: 'TC-PET-003 create pet with status pending returns 200', status: 'pending' },
        { title: 'TC-PET-004 create pet with status sold returns 200', status: 'sold' },
      ];
      for (const { title, status } of statuses) {
        test(title, { tag: ['@EP', '@P2'] }, async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = petWith({ status });

          const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.addPet.200');
          expect(await res.json()).toMatchObject({ id: pet.id, status });
        });
      }

      test(
        'TC-PET-005 create pet with non-ASCII name returns 200',
        { tag: ['@EG', '@P2'] },
        async ({ resource, cleanup, runId }) => {
          const pets = resource('petstore', 'pet');
          const pet = petWith({ name: `${runId} Zoë Ñandú 小狗 🐶` });

          const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.addPet.200');
          expect(await res.json()).toMatchObject({ id: pet.id, name: pet.name });
        },
      );

      test(
        'TC-PET-006 create pet with category id at int64 maximum returns 200',
        { tag: ['@BVA', '@P3'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = new PetBuilder().valid().build();
          const max = '9223372036854775807';

          const request = pets.call('addPet', {
            rawBody: jsonWithCategoryId(pet, max),
            headers: { 'content-type': 'application/json' },
          });
          const res = await tracked(pets, cleanup, request, pet.id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.addPet.200');
          expect(parseExact(await res.text())).toMatchObject({ id: pet.id, category: { id: max } });
        },
      );
    },
  );

  test(
    'TC-PET-024 update all pet fields returns 200',
    {
      tag: ['@EP', '@P1'],
      annotation: { type: 'requirement', description: 'SPEC:updatePet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup, new PetBuilder().complete().build());
      const changed = new PetBuilder().complete('sold').with({ id }).build();

      const res = await tracked(pets, cleanup, pets.update(id, changed), id);

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.updatePet.200');
      expect(await res.json()).toMatchObject(changed);
      expect(await readPet(pets, id)).toMatchObject(changed);
    },
  );

  // Only TC-PET-037 validates the list, which also holds other users' pets.
  const searches: { title: string; status: PetStatus; other: PetStatus }[] = [
    {
      title: 'TC-PET-033 find pets by status available returns only the matching own pet',
      status: 'available',
      other: 'sold',
    },
    {
      title: 'TC-PET-034 find pets by status pending returns only the matching own pet',
      status: 'pending',
      other: 'available',
    },
    {
      title: 'TC-PET-035 find pets by status sold returns only the matching own pet',
      status: 'sold',
      other: 'available',
    },
  ];
  for (const { title, status, other } of searches) {
    test(
      title,
      {
        tag: ['@EP', '@P2'],
        annotation: { type: 'requirement', description: 'SPEC:findPetsByStatus' },
      },
      async ({ resource, cleanup }) => {
        const pets = resource('petstore', 'pet');
        const match = await createOwnPet(pets, cleanup, petWith({ status }));
        const noMatch = await createOwnPet(pets, cleanup, petWith({ status: other }));

        const res = await pets.call('findPetsByStatus', { query: { status } });

        await expect(res).toHaveStatus(200);
        expect(await ownPetsIn(res, match, noMatch)).toMatchObject([
          { id: match.id, name: match.name, status },
        ]);
      },
    );
  }

  test.describe(
    'findPetsByTags',
    { annotation: { type: 'requirement', description: 'SPEC:findPetsByTags' } },
    () => {
      test(
        'TC-PET-039 find pets by one tag returns only the matching own pet',
        { tag: ['@contract', '@EP', '@P2'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const tagA = { name: uniqueText() };
          const tagB = { name: uniqueText() };
          const match = await createOwnPet(pets, cleanup, petWith({ tags: [tagA] }));
          const noMatch = await createOwnPet(pets, cleanup, petWith({ tags: [tagB] }));

          const res = await pets.call('findPetsByTags', { query: { tags: [tagA.name] } });

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.findPetsByTags.200');
          expect(await ownPetsIn(res, match, noMatch)).toMatchObject([
            { id: match.id, tags: [tagA] },
          ]);
        },
      );

      test(
        'TC-PET-040 find pets by two tags returns the own pet with both',
        { tag: ['@EP', '@P2'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const tags = [{ name: uniqueText() }, { name: uniqueText() }];
          const pet = await createOwnPet(pets, cleanup, petWith({ tags }));

          const res = await pets.call('findPetsByTags', {
            query: { tags: tags.map(({ name }) => name) },
          });

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.findPetsByTags.200');
          const [found] = await ownPetsIn(res, pet);
          expect(found).toMatchObject({ id: pet.id, tags });
        },
      );

      test(
        'TC-PET-041 find pets by unused tag returns 200 with an empty list',
        { tag: ['@readonly', '@EP', '@P3'] },
        async ({ resource }) => {
          const pets = resource('petstore', 'pet');

          const res = await pets.call('findPetsByTags', { query: { tags: [uniqueText()] } });

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.findPetsByTags.200');
          expect(await res.json()).toEqual([]);
        },
      );
    },
  );

  for (const { title, petId } of [
    {
      title: 'TC-PET-048 get pet with id at int64 maximum returns 200 or 404',
      petId: '9223372036854775807',
    },
    {
      title: 'TC-PET-049 get pet with id at int64 minimum returns 200 or 404',
      petId: '-9223372036854775808',
    },
  ]) {
    test(
      title,
      {
        tag: ['@readonly', '@BVA', '@P3'],
        annotation: { type: 'requirement', description: 'SPEC:getPetById' },
      },
      async ({ resource }) => {
        const res = await resource('petstore', 'pet').get(petId);

        await expect(res).toHaveStatus([200, 404]);
        await expectPetSchemaIfFound(res);
      },
    );
  }

  test.describe(
    'updatePetWithForm',
    { annotation: { type: 'requirement', description: 'SPEC:updatePetWithForm' } },
    () => {
      // What happens to a field that is not sent is an open question (Q8), so it is not checked.
      const updates: {
        title: string;
        tag: string[];
        issue?: string;
        query: () => Record<string, string>;
      }[] = [
        {
          title: 'TC-PET-055 update pet name and status by query returns 200',
          tag: ['@contract'],
          query: () => ({ name: uniqueText(), status: 'pending' }),
        },
        {
          title: 'TC-PET-056 update only pet name by query returns 200',
          tag: [],
          query: () => ({ name: uniqueText() }),
        },
        {
          title: 'TC-PET-057 update only pet status by query returns 200',
          issue: 'DEF-PET-005',
          tag: [],
          query: () => ({ status: 'sold' }),
        },
      ];
      for (const { title, tag, issue, query } of updates) {
        const annotation = issue ? [{ type: 'issue', description: issue }] : [];

        test(title, { tag: ['@DT', '@P2', ...tag], annotation }, async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const { id } = await createOwnPet(pets, cleanup);
          const changes = query();

          const request = pets.call('updatePetWithForm', { params: { petId: id }, query: changes });
          const res = await tracked(pets, cleanup, request, id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.updatePetWithForm.200');
          expect(await res.json()).toMatchObject({ id, ...changes });
          expect(await readPet(pets, id)).toMatchObject({ id, ...changes });
        });
      }
    },
  );

  test(
    'TC-PET-065 upload image with metadata returns 200',
    {
      tag: ['@EP', '@P3'],
      annotation: [
        { type: 'requirement', description: 'SPEC:uploadFile' },
        { type: 'issue', description: 'DEF-PET-006' },
      ],
    },
    async ({ resource, cleanup, runId }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup);

      const res = await pets.call('uploadFile', {
        params: { petId: id },
        query: { additionalMetadata: runId },
        ...imageUpload,
      });

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.uploadFile.200');
      // The schema requires none of these fields, so it accepts almost any object.
      expect(await res.json()).toEqual(uploadResult);
    },
  );
});
