import { catalogIssueText } from './errors';

describe('catalogIssueText', () => {
  it('names what a refused Excel row still needs before the product can be shown (decision 116)', () => {
    expect(catalogIssueText('incomplete', ['no_clean_photo'])).toBe(
      'חסר מידע כדי להציג את המוצר: צריך תמונת מוצר נקייה (מקום 1 בתמונות)',
    );
    expect(catalogIssueText('incomplete')).toBe('חסר מידע כדי להציג את המוצר');
  });
});
