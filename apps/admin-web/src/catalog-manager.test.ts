import { describe, expect, it } from 'vitest';
import {
  CatalogManager,
  applyCatalogDraftDefaults,
  bookLookupPolicy,
  canSubmitHqStoreCatalogEdit,
  canSubmitHqProductEdit,
  isPreviewableProductImage,
  isCurrentHqCatalogEditorRead,
  omitUnchangedBookAuthor,
  parseYuanToMinor,
} from './catalog-manager';

describe('HQ catalog session scope', () => {
  it('remounts product and store editors when the login session changes', () => {
    const staffAccountId = '11111111-1111-4111-8111-111111111111';
    expect(CatalogManager({ token: 'staff-session-a', staffAccountId }).key).toBe(
      `${staffAccountId}:staff-session-a`,
    );
    expect(CatalogManager({ token: 'staff-session-b', staffAccountId }).key).toBe(
      `${staffAccountId}:staff-session-b`,
    );
  });
});

describe('HQ store catalog edit submit gating', () => {
  it('blocks duplicate saves during an in-flight preview/update and blocks stale revisions', () => {
    expect(canSubmitHqStoreCatalogEdit(false, false)).toBe(true);
    expect(canSubmitHqStoreCatalogEdit(true, false)).toBe(false);
    expect(canSubmitHqStoreCatalogEdit(false, true)).toBe(false);
    expect(canSubmitHqStoreCatalogEdit(true, true)).toBe(false);
  });
});

describe('HQ product create and edit submit gating', () => {
  it('blocks another submission while the first product write is pending', () => {
    expect(canSubmitHqProductEdit(false)).toBe(true);
    expect(canSubmitHqProductEdit(true)).toBe(false);
  });
});

describe('HQ store catalog latest editor selection', () => {
  const first = { storeId: 'east', storeVersion: 4, requestVersion: 10 };

  it('accepts only the latest requested SKU in the currently selected store', () => {
    expect(isCurrentHqCatalogEditorRead(first, first)).toBe(true);
    expect(isCurrentHqCatalogEditorRead(first, { ...first, requestVersion: 11 })).toBe(false);
    expect(isCurrentHqCatalogEditorRead(first, { ...first, storeVersion: 5 })).toBe(false);
    expect(isCurrentHqCatalogEditorRead(first, { ...first, storeId: 'south' })).toBe(false);
  });
});

describe('HQ new-book price input', () => {
  it.each([
    ['12.00', 1200],
    ['15.00', 1500],
    ['39.80', 3980],
    ['0.01', 1],
    ['0.00', 0],
  ])('converts %s yuan to %s minor units exactly', (input, expected) => {
    expect(parseYuanToMinor(input)).toBe(expected);
  });

  it.each(['', '1.234', '-1.00', '01.00', 'NaN', 'Infinity', '21474836.48'])(
    'rejects %s',
    (input) => {
      expect(parseYuanToMinor(input)).toBeNull();
    },
  );
});

// Regression: editing an existing book must not call ISBN lookup on blur,
// replace unsaved form fields, or be rejected as a duplicate new book.
describe('HQ new-book lookup isolation', () => {
  it('allows a lookup but blocks duplicate creation for a new book', () => {
    expect(bookLookupPolicy(false, true)).toEqual({
      canLookUp: true,
      blockDuplicateCreate: true,
    });
    expect(bookLookupPolicy(false, false)).toEqual({
      canLookUp: true,
      blockDuplicateCreate: false,
    });
  });

  it('never looks up or blocks saving when editing an existing book', () => {
    expect(bookLookupPolicy(true, true)).toEqual({
      canLookUp: false,
      blockDuplicateCreate: false,
    });
    expect(bookLookupPolicy(true, false)).toEqual({
      canLookUp: false,
      blockDuplicateCreate: false,
    });
  });
});

describe('HQ product creation is safe by default (#208)', () => {
  const input = {
    name: '食品',
    status: 'ACTIVE' as const,
    book: null,
    sku: {
      code: 'TEST',
      name: '成品',
      priceMinor: 1000,
      status: 'ACTIVE' as const,
      availableForSale: true,
    },
  };
  it('never publishes or permits purchases on initial save', () => {
    expect(applyCatalogDraftDefaults(input, false)).toMatchObject({
      status: 'DRAFT',
      sku: { availableForSale: false },
    });
    expect(input.status).toBe('ACTIVE');
    expect(input.sku.availableForSale).toBe(true);
  });
  it('preserves explicit status changes while editing an existing product', () => {
    expect(applyCatalogDraftDefaults(input, true)).toEqual(input);
  });
});

describe('HQ legacy NULL-author editing (#208)', () => {
  const book = { title: 'Legacy', author: '', isbn: '9781234567890', publisher: null };
  it('omits an unchanged author so the server keeps the real NULL', () => {
    expect(omitUnchangedBookAuthor(book, null)).toEqual({
      title: 'Legacy',
      isbn: '9781234567890',
      publisher: null,
    });
  });
  it('keeps a newly supplied author', () => {
    expect(omitUnchangedBookAuthor({ ...book, author: '新作者' }, null)).toMatchObject({
      author: '新作者',
    });
  });
  it('never silently drops an attempt to clear a real author', () => {
    expect(omitUnchangedBookAuthor(book, 'Real Author')).toMatchObject({ author: '' });
  });
  it('omits an unchanged real author and keeps a changed one', () => {
    expect(omitUnchangedBookAuthor({ ...book, author: 'Real Author' }, 'Real Author')).toEqual({
      title: 'Legacy',
      isbn: '9781234567890',
      publisher: null,
    });
    expect(omitUnchangedBookAuthor({ ...book, author: 'New' }, 'Real Author')).toMatchObject({
      author: 'New',
    });
  });
});

describe('HQ photo preview rejects private and unsafe sources', () => {
  it('previews only stable public HTTPS URLs', () => {
    expect(isPreviewableProductImage('https://cdn.example.com/a.jpg')).toBe(true);
    for (const url of [
      'http://cdn.example.com/a.jpg',
      'https://cdn.example.com/a.jpg?signature=private',
      'https://127.0.0.1/a.jpg',
      'https://localhost/a.jpg',
      'https://cdn.example.invalid/a.jpg',
      'javascript:alert(1)',
    ]) {
      expect(isPreviewableProductImage(url), url).toBe(false);
    }
  });
});
