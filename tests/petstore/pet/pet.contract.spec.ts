import PetBuilder from '@builders/petstore/pet.builder';
import { expect, test } from '@fixtures/api.fixture';
import { createOwnPet, imageUpload, uploadResult, tracked } from '../support/pets';

// Contract cases of other categories carry the @contract tag in their own spec files.
test.describe('petstore/pet: contract', { tag: ['@pet', '@contract'] }, () => {
  test(
    'TC-PET-017 create pet with XML body returns 200',
    {
      tag: ['@EP', '@P3'],
      annotation: { type: 'requirement', description: 'SPEC:addPet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id, name, photoUrls } = new PetBuilder().valid().build();
      const photos = photoUrls.map((url) => `<photoUrl>${url}</photoUrl>`).join('');

      const request = pets.call('addPet', {
        rawBody:
          '<?xml version="1.0" encoding="UTF-8"?>' +
          `<pet><id>${id}</id><name>${name}</name><photoUrls>${photos}</photoUrls></pet>`,
        headers: { 'content-type': 'application/xml', accept: 'application/json' },
      });
      const res = await tracked(pets, cleanup, request, id);

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.addPet.200');
      expect(await res.json()).toMatchObject({ id, name });
    },
  );

  test(
    'TC-PET-018 create pet with form-encoded body returns 200',
    {
      tag: ['@EP', '@P3'],
      annotation: { type: 'requirement', description: 'SPEC:addPet' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id, name, photoUrls } = new PetBuilder().valid().build();

      const request = pets.call('addPet', {
        form: { id: String(id), name, photoUrls: photoUrls.join() },
      });
      const res = await tracked(pets, cleanup, request, id);

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.addPet.200');
      expect(await res.json()).toMatchObject({ id, name });
    },
  );

  test(
    'TC-PET-037 find pets by status returns 200 matching the schema',
    {
      tag: ['@nightly', '@readonly', '@EP', '@P2'],
      annotation: [
        { type: 'requirement', description: 'SPEC:findPetsByStatus' },
        { type: 'issue', description: 'DEF-PET-002' },
      ],
    },
    async ({ resource }) => {
      const pets = resource('petstore', 'pet');

      const res = await pets.call('findPetsByStatus', { query: { status: 'available' } });

      await expect(res).toHaveStatus(200);
      // Can fail because of another user's pet, which is still a contract violation (Q1).
      await expect(res).toMatchSchema('petstore.pet.findPetsByStatus.200');
    },
  );

  test(
    'TC-PET-052 get pet as XML returns 200',
    {
      tag: ['@EP', '@P3'],
      annotation: { type: 'requirement', description: 'SPEC:getPetById' },
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const pet = await createOwnPet(pets, cleanup);

      const res = await pets.get(pet.id, { headers: { accept: 'application/xml' } });

      await expect(res).toHaveStatus(200);
      await expect(res).toHaveHeader('content-type', /^application\/xml\b/);
      const text = await res.text();
      expect.soft(text).toContain(String(pet.id));
      expect.soft(text).toContain(pet.name);
    },
  );

  test(
    'TC-PET-064 upload image for existing pet returns 200',
    {
      tag: ['@nightly', '@EP', '@P3'],
      annotation: [
        { type: 'requirement', description: 'SPEC:uploadFile' },
        { type: 'issue', description: 'DEF-PET-006' },
      ],
    },
    async ({ resource, cleanup }) => {
      const pets = resource('petstore', 'pet');
      const { id } = await createOwnPet(pets, cleanup);

      const res = await pets.call('uploadFile', { params: { petId: id }, ...imageUpload });

      await expect(res).toHaveStatus(200);
      await expect(res).toMatchSchema('petstore.pet.uploadFile.200');
      // The schema requires none of these fields, so it accepts almost any object.
      expect(await res.json()).toEqual(uploadResult);
    },
  );
});
