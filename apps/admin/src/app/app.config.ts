import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { TitleStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { provideLucideConfig } from '@lucide/angular';
import { MAT_BUTTON_CONFIG } from '@angular/material/button';
import { routes } from './app.routes';
import { AdminTitleStrategy } from './core/admin-title';
import { sessionExpiredInterceptor } from './core/guards';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    { provide: TitleStrategy, useClass: AdminTitleStrategy },
    provideHttpClient(withFetch(), withInterceptors([sessionExpiredInterceptor])),
    provideLucideConfig({ strokeWidth: 1.5 }),
    // Admin pass (9d-2): a button that turns disabled while it works ("שומר…") keeps the keyboard focus instead of
    // dropping it to <body>; it is aria-disabled and Material swallows its clicks.
    { provide: MAT_BUTTON_CONFIG, useValue: { disabledInteractive: true } },
  ],
};
