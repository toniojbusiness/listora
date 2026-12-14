import { describe, expect, it } from 'vitest';

import {
  agreementPagePath,
  itemPhotoFolder,
  ownerLabel,
  photoPath,
  safeName,
} from './photo-paths.ts';

const ID = '019b1f2e-7c3a-7d4e-9f10-a1b2c3d4e5f6';

describe("a photo's place in a full backup", () => {
  it("files a client's item under the client's number and the item's code", () => {
    const folder = itemPhotoFolder({
      id: ID,
      ownership: 'client',
      clientNumber: 3,
      clientCode: 'JR044',
      title: 'Linen shirt',
    });
    expect(folder).toBe('Photos/Client 3/JR044');
    expect(photoPath(folder, 2)).toBe('Photos/Client 3/JR044/2.jpg');
  });

  it("files the seller's own item under its title and the end of its id", () => {
    expect(
      itemPhotoFolder({
        id: ID,
        ownership: 'own',
        clientNumber: null,
        clientCode: null,
        title: 'Vintage denim jacket',
      }),
    ).toBe('Photos/My own/Vintage denim jacket d4e5f6');
  });

  it('keeps two items with one title apart', () => {
    const item = { ownership: 'own', clientNumber: null, clientCode: null, title: 'Tee' } as const;
    expect(itemPhotoFolder({ ...item, id: ID })).not.toBe(
      itemPhotoFolder({ ...item, id: '019b1f2e-7c3a-7d4e-9f10-a1b2c3000001' }),
    );
  });

  it('files an item with no title, and one not sorted yet', () => {
    expect(
      itemPhotoFolder({
        id: ID,
        ownership: 'unsorted',
        clientNumber: null,
        clientCode: null,
        title: null,
      }),
    ).toBe('Photos/To sort/Untitled item d4e5f6');
  });

  it("files a client's item that has no code yet under its title", () => {
    expect(
      itemPhotoFolder({
        id: ID,
        ownership: 'client',
        clientNumber: 1,
        clientCode: null,
        title: 'Wool coat',
      }),
    ).toBe('Photos/Client 1/Wool coat d4e5f6');
  });

  it('names whose an item is as the lists do', () => {
    expect(ownerLabel({ ownership: 'client', clientNumber: 12 })).toBe('Client 12');
    expect(ownerLabel({ ownership: 'own', clientNumber: null })).toBe('My own');
    expect(ownerLabel({ ownership: 'unsorted', clientNumber: null })).toBe('To sort');
  });
});

describe('a title as a folder name', () => {
  it('takes out what a file name cannot hold', () => {
    expect(safeName('Levi\'s 501 / "Big E" <rare>: 32x30?')).toBe("Levi's 501 Big E rare 32x30");
    expect(safeName('a\\b|c*d')).toBe('a b c d');
    expect(safeName('line one\nline two\ttabbed')).toBe('line one line two tabbed');
  });

  it('leaves no dot or space at either end', () => {
    expect(safeName('  ..hidden. ')).toBe('hidden');
    expect(safeName('...')).toBe('');
  });

  it('cuts a long title at 60 whole characters', () => {
    const cut = safeName(`${'x'.repeat(59)}\u{1F9E5}\u{1F9E5}`);
    expect(Array.from(cut)).toHaveLength(60);
    expect(cut.endsWith('\u{1F9E5}')).toBe(true);
  });

  it('keeps letters of any alphabet', () => {
    expect(safeName('Robe d’été 紅')).toBe('Robe d’été 紅');
  });
});

describe("a signed agreement page's place in a full backup", () => {
  it("files it under the client's number, by its place in the agreement and its kind", () => {
    expect(agreementPagePath({ clientNumber: 3, position: 1, contentType: 'image/jpeg' })).toBe(
      'Agreements/Client 3/Page 1.jpg',
    );
    expect(
      agreementPagePath({ clientNumber: 12, position: 6, contentType: 'application/pdf' }),
    ).toBe('Agreements/Client 12/Page 6.pdf');
  });
});
