import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideI18n } from '../i18n/i18n.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideI18n()
  ]
};
