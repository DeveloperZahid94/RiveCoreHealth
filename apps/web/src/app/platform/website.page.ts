import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { SiteEditor, type SiteSource } from '@rivecore/web-site';
import { PlatformApi } from './platform-api';

/** The website of one clinic, written by the platform team (docs 5.11). The clinic sees each change in its log. */
@Component({
  selector: 'rc-clinic-website-page',
  imports: [Icon, RouterLink, SiteEditor, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="rc-btn rc-btn-quiet back" [routerLink]="['/platform/clinics', id()]"><rc-icon name="back" />{{ name() || ('platform.nav.clinics' | t) }}</a>
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.website.title' | t: { name: name() } }}</h1>
      @if (open()) {<a class="rc-btn" [href]="'/c/' + slug()" target="_blank" rel="noopener"><rc-icon name="globe" />{{ 'platform.website.see' | t }}</a>}</div>
    <p class="rc-muted">{{ 'platform.website.text' | t }}</p>
    <rc-site-editor [source]="source" [readonly]="!api.isSuperAdmin()" />
  `,
  styles: ':host { display: block; } .back { margin-inline-start: calc(-1 * var(--rc-space-4)); }',
})
export default class ClinicWebsitePage {
  readonly id = input.required<string>();
  protected readonly api = inject(PlatformApi);
  protected readonly name = signal('');
  protected readonly slug = signal('');
  protected readonly open = signal(false);
  private version = 0;
  protected readonly source: SiteSource = {
    load: async () => {
      const w = await this.api.website(this.id());
      this.version = w.version; this.name.set(w.name); this.slug.set(w.slug); this.open.set(w.open);
      return w;
    },
    save: async (site) => {
      await this.api.saveWebsite(this.id(), this.version, site);
      await this.api.refreshSite(this.slug());
    },
    pictures: async () => (await this.api.website(this.id())).pictures,
    upload: (file) => this.api.addSitePicture(this.id(), file),
    uploadVideo: (file) => this.api.addSiteVideo(this.id(), file),
    poster: (video, picture) => this.api.addSitePoster(this.id(), video, picture),
    describe: (picture, alt) => this.api.describeSitePicture(this.id(), picture, alt),
    remove: (picture) => this.api.removeSitePicture(this.id(), picture),
    picture: (picture) => this.api.sitePicture(this.id(), picture),
  };
}
