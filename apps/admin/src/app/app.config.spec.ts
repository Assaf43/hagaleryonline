import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_BUTTON_CONFIG } from '@angular/material/button';
import { appConfig } from './app.config';

// Admin pass (9d-2): a save button that disables itself while saving used to drop the focus to <body>. Disabled
// Material buttons now stay focusable (aria-disabled), and the app swallows their clicks itself: Material 22 halts
// clicks only on anchors, so without the guard a "disabled" button would still run its handler or submit its form.
describe('appConfig', () => {
  afterEach(() => document.body.replaceChildren());

  it('keeps disabled Material buttons focusable (disabledInteractive)', () => {
    const entry = appConfig.providers.find(
      (p): p is { provide: unknown; useValue: { disabledInteractive?: boolean } } =>
        typeof p === 'object' && p !== null && 'provide' in p && p.provide === MAT_BUTTON_CONFIG,
    );
    expect(entry?.useValue.disabledInteractive).toBe(true);
  });

  it('blocks a click and a form submit on an aria-disabled button, and lets an enabled one through', async () => {
    TestBed.configureTestingModule({ providers: appConfig.providers });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    document.body.innerHTML = `
      <form><input name="q" /><button type="submit" aria-disabled="true"><span>שמירה</span></button></form>
      <button type="button" id="off" aria-disabled="true">x</button>
      <button type="button" id="on">y</button>`;
    let submits = 0;
    let clicks = 0;
    document.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      submits++;
    });
    document.getElementById('off')!.addEventListener('click', () => clicks++);
    document.getElementById('on')!.addEventListener('click', () => clicks++);
    // a click on the label inside the button counts as a click on the button
    document.querySelector<HTMLElement>('button[type="submit"] span')!.click();
    expect(submits).toBe(0);
    document.getElementById('off')!.click();
    expect(clicks).toBe(0);
    document.getElementById('on')!.click();
    expect(clicks).toBe(1);
  });
});
