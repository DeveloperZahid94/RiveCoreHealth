import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Alert, Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { SiteEditor, type SiteSource } from '@rivecore/web-site';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';

/** The clinic's website (docs 5.11): design, parts, words and pictures, all decided here. */
@Component({
  selector: 'rc-website-page',
  imports: [Alert, Icon, RouterLink, SiteEditor, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.website.title' | t }}</h1>
      <a class="rc-btn" routerLink="/settings/poster"><rc-icon name="image" />{{ 'staff.poster.title' | t }}</a>
      @if (portal.value()) {<a class="rc-btn" [href]="address()" target="_blank" rel="noopener"><rc-icon name="globe" />{{ 'staff.website.see' | t }}</a>}</div>
    <p class="rc-muted">{{ 'staff.website.text' | t }}</p>
    @if (portal.value() === false) {<rc-alert kind="info">{{ 'staff.website.closed' | t }}&ngsp;<a routerLink="/settings/portal">{{ 'staff.portal.title' | t }}</a></rc-alert>}
    <rc-site-editor [source]="source" />
  `,
  styles: ':host { display: block; }',
})
export default class WebsitePage {
  private readonly api = inject(ClinicApi);
  private readonly store = inject(ClinicStore);
  protected readonly address = computed(() => `/c/${this.store.clinic()?.slug ?? ''}`);
  protected readonly portal = resource({ loader: async () => (await this.api.settings()).portal.open });
  private version = 0;
  protected readonly source: SiteSource = {
    load: async () => {
      const [settings, choice, pictures] = await Promise.all([this.api.settings(), this.api.siteTemplates(), this.api.sitePictures()]);
      this.version = settings.version;
      return { site: settings.site, choice, pictures };
    },
    save: async (site) => {
      await this.api.saveSettings('site', this.version, site);
      await this.api.refreshSite(this.store.clinic()?.slug ?? '');
    },
    pictures: this.api.sitePictures, upload: this.api.addSitePicture, uploadVideo: this.api.addSiteVideo, poster: this.api.addSitePoster, describe: this.api.describeSitePicture, remove: this.api.removeSitePicture, picture: this.api.sitePicture,
  };
}
