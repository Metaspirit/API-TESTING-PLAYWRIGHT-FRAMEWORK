import PetBuilder from '@builders/petstore/pet.builder';
import { expect, test } from '@fixtures/api.fixture';
import {
  createOwnPet,
  imageUpload,
  malformedJson,
  ownPetsIn,
  petWith,
  readPet,
  REJECTED,
  tracked,
  uniqueText,
} from '../support/pets';

/** Java, JavaScript and Python traces. "\\t" is a tab that was escaped inside JSON text. */
const STACK_TRACE =
  /(?:\\t|\b)at\s+\S+\s?\((?:[^()\n]*:\d+|Native Method|Unknown Source)\)|Traceback \(most recent/;

// The contract documents no status for bad credentials. 401 is an agreed decision (D3).
test.describe('petstore/pet: security', { tag: ['@pet', '@security'] }, () => {
  test.beforeEach(({ requireCapability }) => requireCapability('allowSecurityProbes'));

  test.describe(
    'addPet',
    { annotation: { type: 'requirement', description: 'SPEC:addPet' } },
    () => {
      for (const { title, auth } of [
        { title: 'TC-PET-019 create pet without credentials returns 401', auth: 'missing' },
        { title: 'TC-PET-020 create pet with invalid bearer token returns 401', auth: 'invalid' },
      ] as const) {
        test(
          title,
          { tag: ['@DT', '@P1'], annotation: { type: 'issue', description: 'DEF-PET-001' } },
          async ({ resource, cleanup }) => {
            const pets = resource('petstore', 'pet');
            const pet = new PetBuilder().valid().build();

            const res = await tracked(pets, cleanup, pets.create(pet, { auth }), pet.id);

            await expect.soft(res).toHaveStatus(401);
            await expect.soft(await pets.get(pet.id), 'no pet was created').toHaveStatus(404);
          },
        );
      }

      test(
        'TC-PET-021 create pet with SQL-like name returns 200 with the name unchanged',
        { tag: ['@EG', '@P2'] },
        async ({ resource, cleanup, runId }) => {
          const pets = resource('petstore', 'pet');
          const pet = petWith({ name: `${runId}' OR '1'='1` });

          const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.addPet.200');
          expect(await res.json()).toMatchObject({ id: pet.id, name: pet.name });
        },
      );

      test(
        'TC-PET-022 create pet with markup in name returns 200 with the name unchanged',
        { tag: ['@EG', '@P2'] },
        async ({ resource, cleanup, runId }) => {
          const pets = resource('petstore', 'pet');
          const pet = petWith({ name: `<b>${runId}</b>` });

          const res = await tracked(pets, cleanup, pets.create(pet), pet.id);

          await expect(res).toHaveStatus(200);
          await expect(res).toHaveHeader('content-type', /^application\/json\b/);
          await expect(res).toMatchSchema('petstore.pet.addPet.200');
          expect(await res.json()).toMatchObject({ id: pet.id, name: pet.name });
        },
      );
    },
  );

  test.describe(
    'updatePet',
    { annotation: { type: 'requirement', description: 'SPEC:updatePet' } },
    () => {
      test(
        'TC-PET-029 update pet without credentials returns 401',
        { tag: ['@DT', '@P1'], annotation: { type: 'issue', description: 'DEF-PET-001' } },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = await createOwnPet(pets, cleanup);
          const before = await readPet(pets, pet.id);
          const changed = { ...pet, name: uniqueText() };

          const request = pets.update(pet.id, changed, { auth: 'missing' });
          const res = await tracked(pets, cleanup, request, pet.id);

          await expect.soft(res).toHaveStatus(401);
          expect.soft(await readPet(pets, pet.id), 'the pet is unchanged').toEqual(before);
        },
      );

      test(
        'TC-PET-030 update pet with malformed JSON returns an error without a stack trace',
        { tag: ['@EG', '@P2'] },
        async ({ resource, cleanup }) => {
          const pets = resource('petstore', 'pet');
          const pet = await createOwnPet(pets, cleanup);

          const request = pets.call('updatePet', {
            rawBody: malformedJson(pet),
            headers: { 'content-type': 'application/json' },
          });
          const res = await tracked(pets, cleanup, request, pet.id);

          await expect.soft(res).toHaveStatus(REJECTED);
          expect.soft(await res.text()).not.toMatch(STACK_TRACE);
        },
      );
    },
  );

  test(
    'TC-PET-038 find pets by status without credentials returns 401',
    {
      tag: ['@readonly', '@DT', '@P1'],
      annotation: [
        { type: 'requirement', description: 'SPEC:findPetsByStatus' },
        { type: 'issue', description: 'DEF-PET-001' },
      ],
    },
    async ({ resource }) => {
      const res = await resource('petstore', 'pet').call('findPetsByStatus', {
        query: { status: 'available' },
        auth: 'missing',
      });

      await expect(res).toHaveStatus(401);
    },
  );

  test.describe(
    'findPetsByTags',
    { annotation: { type: 'requirement', description: 'SPEC:findPetsByTags' } },
    () => {
      test(
        'TC-PET-043 find pets by tags without credentials returns 401',
        {
          tag: ['@readonly', '@DT', '@P1'],
          annotation: { type: 'issue', description: 'DEF-PET-001' },
        },
        async ({ resource }) => {
          const res = await resource('petstore', 'pet').call('findPetsByTags', {
            query: { tags: [uniqueText()] },
            auth: 'missing',
          });

          await expect(res).toHaveStatus(401);
        },
      );

      test(
        'TC-PET-044 find pets by SQL-like tag returns 200 without unrelated pets',
        { tag: ['@EG', '@P2'] },
        async ({ resource, cleanup, runId }) => {
          const pets = resource('petstore', 'pet');
          const tags = [{ name: uniqueText() }];
          const pet = await createOwnPet(pets, cleanup, petWith({ tags }));

          const res = await pets.call('findPetsByTags', {
            query: { tags: [`${runId}' OR '1'='1`] },
          });

          await expect(res).toHaveStatus(200);
          await expect(res).toMatchSchema('petstore.pet.findPetsByTags.200');
          expect(await ownPetsIn(res, pet)).toEqual([]);
        },
      );
    },
  );

  for (const { title, auth } of [
    { title: 'TC-PET-053 get pet without credentials returns 401', auth: 'missing' },
    // Sends a random api_key, the first security scheme of this endpoint, and no token.
    { title: 'TC-PET-054 get pet with invalid API key returns 401', auth: 'invalid' },
  ] as const) {
    test(
      title,
      {
        tag: ['@DT', '@P1'],
        annotation: [
          { type: 'requirement', description: 'SPEC:getPetById' },
          { type: 'issue', description: 'DEF-PET-001' },
        ],
      },
      async ({ resource, cleanup }) => {
        const pets = resource('petstore', 'pet');
        const { id } = await createOwnPet(pets, cleanup);

        const res = await pets.get(id, { auth });

        await expect(res).toHaveStatus(401);
      },
    );
  }

  test(
    'TC-PET-059 update pet by query without credentials returns 401',
    {
      tag: ['@DT', '@P1'],
      annotation: [
        { type: 'requirement', description: 'SPEC:updatePetWithForm' },
        { type: 'issue', description: 'DEF-PET-001' },
      ],
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup);
      const before = await readPet(pets, id);

      const request = pets.call('updatePetWithForm', {
        params: { petId: id },
        query: { name: uniqueText() },
        auth: 'missing',
      });
      const res = await tracked(pets, cleanup, request, id);

      await expect.soft(res).toHaveStatus(401);
      expect.soft(await readPet(pets, id), 'the pet is unchanged').toEqual(before);
    },
  );

  test(
    'TC-PET-062 delete pet without credentials returns 401',
    {
      tag: ['@DT', '@P1'],
      annotation: [
        { type: 'requirement', description: 'SPEC:deletePet' },
        { type: 'issue', description: 'DEF-PET-001' },
      ],
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup);

      const res = await pets.remove(id, { auth: 'missing' });

      await expect.soft(res).toHaveStatus(401);
      await expect.soft(await pets.get(id), 'the pet still exists').toHaveStatus(200);
    },
  );

  test(
    'TC-PET-069 upload image without credentials returns 401',
    {
      tag: ['@DT', '@P1'],
      annotation: [
        { type: 'requirement', description: 'SPEC:uploadFile' },
        { type: 'issue', description: 'DEF-PET-001' },
      ],
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup);
      const before = await readPet(pets, id);

      const res = await pets.call('uploadFile', {
        params: { petId: id },
        auth: 'missing',
        ...imageUpload,
      });

      await expect.soft(res).toHaveStatus(401);
      expect.soft(await readPet(pets, id), 'the pet is unchanged').toEqual(before);
    },
  );
});
