import { resultsStatus } from './results-status';

describe('resultsStatus', () => {
  const words = { none: 'לא נמצאו לקוחות.', one: 'נמצא לקוח אחד.', many: (n: number) => `נמצאו ${n} לקוחות.` };
  it('is empty before the first answer', () => expect(resultsStatus(null, words)).toBe(''));
  it('says none, one and many', () => {
    expect(resultsStatus(0, words)).toBe('לא נמצאו לקוחות.');
    expect(resultsStatus(1, words)).toBe('נמצא לקוח אחד.');
    expect(resultsStatus(42, words)).toBe('נמצאו 42 לקוחות.');
  });
});
