import { TestBed } from '@angular/core/testing';
import type { OptionAxis, VariantDetail } from '@hg/models';
import { VariantPicker } from './variant-picker';

describe('VariantPicker', () => {
  // Audit A-12: the chaise-side helper ("למסתכלים מול הספה") was not tied to its radiogroup.
  it('ties the chaise-side helper to its radiogroup', () => {
    const fixture = TestBed.createComponent(VariantPicker);
    const axes = [
      {
        code: 'chaise-side',
        nameHe: 'צד הפינה או השזלונג',
        values: [
          { code: 'right', labelHe: 'ימין' },
          { code: 'left', labelHe: 'שמאל' },
        ],
      },
      { code: 'size', nameHe: 'מידה', values: [{ code: '200', labelHe: '200 ס״מ' }] },
    ] as unknown as OptionAxis[];
    fixture.componentRef.setInput('axes', axes);
    fixture.componentRef.setInput('current', {
      options: { 'chaise-side': 'right', size: '200' },
    } as unknown as VariantDetail);
    fixture.componentRef.setInput('states', {});
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const [side, size] = Array.from(el.querySelectorAll('[role="radiogroup"]'));
    const hint = el.querySelector(`#${side.getAttribute('aria-describedby')}`);
    expect(hint?.textContent?.trim()).toBe('למסתכלים מול הספה');
    expect(size.hasAttribute('aria-describedby')).toBe(false);
  });
});
