import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { changedText } from './change-announcer';

describe('changedText', () => {
  it('is silent on the first value and returns each later change once', () => {
    const price = signal('4,590 ₪');
    const text = changedText(() => `מחיר: ${price()}`, TestBed.inject(Injector));
    TestBed.tick();
    expect(text()).toBe('');
    price.set('4,990 ₪');
    TestBed.tick();
    expect(text()).toBe('מחיר: 4,990 ₪');
    price.set('4,990 ₪');
    TestBed.tick();
    expect(text()).toBe('מחיר: 4,990 ₪');
  });

  it('ignores an empty source until it has a value, and that first value stays silent', () => {
    const total = signal('');
    const text = changedText(() => total(), TestBed.inject(Injector));
    TestBed.tick();
    total.set('סה״כ: 100 ₪');
    TestBed.tick();
    expect(text()).toBe('');
    total.set('סה״כ: 120 ₪');
    TestBed.tick();
    expect(text()).toBe('סה״כ: 120 ₪');
  });
});
