import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling, withNavigationErrorHandler } from '@angular/router';
import { apiInterceptor, authInterceptor, ColorMode, I18n, UpdateService } from '@rivecore/web-core';
import { onNavigationError } from '@rivecore/ui';
import common from './en.json';
import { appRoutes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withFetch(), withInterceptors([authInterceptor, apiInterceptor])),
    provideRouter(appRoutes, withComponentInputBinding(), withInMemoryScrolling({ scrollPositionRestoration: 'enabled' }), withNavigationErrorHandler(onNavigationError)),
    provideAppInitializer(() => {
      inject(I18n).add(common);
      inject(ColorMode); // before the first page is painted
      inject(UpdateService).start();
    }),
  ],
};
