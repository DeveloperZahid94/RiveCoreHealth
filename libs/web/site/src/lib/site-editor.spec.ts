import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ClinicSiteData, SiteSettings } from '@rivecore/contracts';
import { SiteEditor, type SiteSource } from './site-editor';

const site: SiteSettings = { template: null, look: null, team: true, texts: {}, sections: [], blocks: [], pictures: {}, work: [] };
const template = { code: 'plain', name: 'Plain', description: '', design: 'simple' as const, look: 'pearl' as const, content: {} };
const load = async () => ({ site, choice: { current: 'plain', templates: [template], services: [] }, pictures: [] as ClinicSiteData['pictures'] });

describe('SiteEditor', () => {
  it('sends the parts in the order and with the switches that the clinic chose', async () => {
    const save = vi.fn(async (_: unknown) => undefined);
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(SiteEditor), page = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('source', { load, save } as unknown as SiteSource);
    await fixture.whenStable();
    const names = () => [...page.querySelectorAll('.part .name strong')].slice(1).map((x) => x.textContent);
    const press = async (label: string) => { (page.querySelector(`[aria-label="${label}"]`) as HTMLElement).click(); await fixture.whenStable(); };
    expect(names()).toEqual(['Treatments', 'Our work', 'About us', 'Team', 'Reviews', 'Contact and opening hours']); // the simple design has no more
    await press('Move Contact and opening hours up');
    await press('Move Contact and opening hours up');
    expect(names()).toEqual(['Treatments', 'Our work', 'About us', 'Contact and opening hours', 'Team', 'Reviews']);
    (page.querySelectorAll('[role="switch"]')[0] as HTMLElement).click();
    await fixture.whenStable();
    (page.querySelector('.bar button') as HTMLElement).click();
    await fixture.whenStable();
    const sent = save.mock.calls[0][0] as SiteSettings;
    expect(sent.sections.filter((s) => ['treatments', 'contact', 'team'].includes(s.id))).toEqual([{ id: 'treatments', on: false }, { id: 'contact', on: true }, { id: 'team', on: true }]);
  });
});
