import { MAT_BUTTON_CONFIG } from '@angular/material/button';
import { appConfig } from './app.config';

// Admin pass (9d-2): a save button that disables itself while saving used to drop the focus to <body>.
describe('appConfig', () => {
  it('keeps disabled Material buttons focusable (disabledInteractive)', () => {
    const entry = appConfig.providers.find(
      (p): p is { provide: unknown; useValue: { disabledInteractive?: boolean } } =>
        typeof p === 'object' && p !== null && 'provide' in p && p.provide === MAT_BUTTON_CONFIG,
    );
    expect(entry?.useValue.disabledInteractive).toBe(true);
  });
});
