import { ChangeDetectionStrategy, Component, computed, inject, resource, signal } from '@angular/core';
import { FIELD_TYPES, type FieldType, type Template, type TemplateDefinition, type TemplateField } from '@rivecore/contracts';
import { FormBuilder } from '@angular/forms';
import { Alert, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicalApi } from '../clinical-api';
import { injectNotices } from './shared';

const TYPE_LABEL: Record<FieldType, string> = {
  long: 'staff.fieldType.long', text: 'staff.fieldType.text', number: 'staff.fieldType.number', choice: 'staff.fieldType.choice', yes_no: 'staff.fieldType.yesNo', date: 'staff.fieldType.date',
};
interface Editing { template: Template | null; name: string; definition: TemplateDefinition }

/** What is asked in a visit. A signed visit keeps the form it was written with. */
@Component({
  selector: 'rc-templates-page',
  imports: [Alert, Field, Icon, InputDirective, LoadState, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './templates.page.html',
  styles: `
    :host { display: block; max-inline-size: 60rem; } h2 { font-size: var(--rc-text-lg); }
    .question { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: var(--rc-space-3); padding: var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); }
    .question > .rc-row { grid-column: 1 / -1; } .question .rc-check { margin-inline-end: auto; }
    @media (max-width: 600px) { .question { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export default class TemplatesPage {
  private readonly api = inject(ClinicalApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectNotices();
  protected readonly types = FIELD_TYPES;
  protected readonly typeLabel = TYPE_LABEL;
  protected readonly data = resource({ loader: () => this.api.templates() });
  protected readonly editing = signal<Editing | null>(null);
  private readonly changed = signal(false);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly questions = (t: Template) => t.definition.sections.reduce((n, s) => n + s.fields.length, 0);
  protected readonly wrong = computed(() => {
    const e = this.editing();
    if (!e) return '';
    const fields = e.definition.sections.flatMap((s) => s.fields);
    if (!e.name.trim() || e.definition.sections.some((s) => !s.title.trim()) || fields.some((f) => !f.label.trim())) return 'staff.templates.needNames';
    if (!fields.length) return 'staff.templates.needQuestion';
    return fields.some((f) => f.type === 'choice' && (f.options?.length ?? 0) < 2) ? 'staff.templates.needAnswers' : '';
  });

  constructor() {
    protectUnsaved(this.changed);
  }
  protected edit(template: Template | null): void {
    this.editing.set({ template, name: template?.name ?? '', definition: template ? structuredClone(template.definition) : { sections: [{ title: '', fields: [] }] } });
    this.changed.set(false);
    this.state.reset();
  }
  protected close(): void {
    this.editing.set(null);
    this.changed.set(false);
  }
  protected rename = (name: string) => this.update((e) => ({ ...e, name }));
  private update(how: (e: Editing) => Editing): void {
    this.editing.update((e) => e && how(e));
    this.changed.set(true);
  }
  private sections = (how: (all: TemplateDefinition['sections']) => TemplateDefinition['sections']) => this.update((e) => ({ ...e, definition: { sections: how(e.definition.sections) } }));
  protected addSection = () => this.sections((all) => [...all, { title: '', fields: [] }]);
  protected title = (i: number, title: string) => this.sections((all) => all.map((s, n) => (n === i ? { ...s, title } : s)));
  protected removeSection = (i: number) => this.sections((all) => all.filter((_, n) => n !== i));
  protected moveSection = (i: number, by: number) => this.sections((all) => moved(all, i, by));
  private fields = (i: number, how: (all: TemplateField[]) => TemplateField[]) => this.sections((all) => all.map((s, n) => (n === i ? { ...s, fields: how(s.fields) } : s)));
  /** The key never changes afterwards, so old answers keep their question. */
  protected addField = (i: number) => this.fields(i, (all) => [...all, { key: `q_${crypto.randomUUID().slice(0, 8)}`, label: '', type: 'long' }]);
  protected change = (i: number, j: number, part: Partial<TemplateField>) => this.fields(i, (all) => all.map((f, n) => (n === j ? { ...f, ...part } : f)));
  protected removeField = (i: number, j: number) => this.fields(i, (all) => all.filter((_, n) => n !== j));
  protected moveField = (i: number, j: number, by: number) => this.fields(i, (all) => moved(all, j, by));
  protected answers = (text: string) => [...new Set(text.split(',').map((x) => x.trim()).filter(Boolean))];

  protected async save(archived = false): Promise<void> {
    const e = this.editing();
    if (!e) return;
    if (!archived && this.wrong()) return this.state.summary.set(this.i18n.t(this.wrong()));
    const definition = { sections: e.definition.sections.map((s) => ({ title: s.title, fields: s.fields.map(({ options, unit, ...f }) => ({ ...f, ...(f.type === 'choice' ? { options } : {}), ...(f.type === 'number' && unit ? { unit } : {}) })) })) };
    const t = e.template;
    if (!(await this.state.submit(() => this.api.saveTemplate(t?.id ?? null, t ? { name: archived ? t.name : e.name, definition: archived ? t.definition : definition, version: t.version, archived } : { name: e.name, definition })))) return;
    this.close();
    this.notices.saved();
    this.data.reload();
  }
}
function moved<T>(all: readonly T[], i: number, by: number): T[] {
  const next = [...all], [one] = next.splice(i, 1);
  next.splice(i + by, 0, one);
  return next;
}
