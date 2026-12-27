import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';

// Patients come on a phone: the portal's files start loading while Angular starts.
if (location.pathname.startsWith('/c/')) void import('./app/portal/portal.routes');
// Zod would try out eval, which the Content-Security-Policy refuses and reports. Set here by name, without loading Zod.
Object.assign(globalThis, { __zod_globalConfig: { jitless: true } });

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
