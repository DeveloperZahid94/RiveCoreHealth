import { z } from 'zod';
import { optionalText } from './clinic';
import { SITE_DESIGNS, SITE_LOOKS, SITE_TEXTS, type SiteText } from './codes';

/** Websites of the clinics (docs 5.11). A template has a design, colours and words; a clinic may write its own words over them. */
const code = z.string().regex(/^[a-z_]{2,40}$/, 'Use small letters and _ only');
const design = z.enum(SITE_DESIGNS), look = z.enum(SITE_LOOKS);
const keys = Object.keys(SITE_TEXTS) as [SiteText, ...SiteText[]];

export const siteTextsSchema = z.partialRecord(z.enum(keys), z.string());
export type SiteTexts = z.infer<typeof siteTextsSchema>;
/** Empty: the template's words. Unknown keys are dropped. */
const textsInput = z.object(Object.fromEntries(keys.map((k) => [k, optionalText(SITE_TEXTS[k])])) as Record<SiteText, ReturnType<typeof optionalText>>)
  .transform((t) => Object.fromEntries(Object.entries(t).filter(([, v]) => v)) as SiteTexts);

export const publicSiteSchema = z.object({ design, look, /** Show who works here. */ team: z.boolean(), texts: siteTextsSchema });
/** What a clinic chose. null: what the platform gives this kind of clinic. */
export const siteSettingsSchema = z.object({ template: z.string().nullable(), look: look.nullable(), team: z.boolean(), texts: siteTextsSchema });
export const siteSettingsInput = z.object({ template: code.nullable(), look: look.nullable(), team: z.boolean(), texts: textsInput });

const template = z.object({ code: z.string(), name: z.string(), description: z.string(), design, look, content: siteTextsSchema });
export const siteChoiceSchema = z.object({ /** The one the clinic has now. */ current: z.string().nullable(), templates: z.array(template) });
export type SiteChoice = z.infer<typeof siteChoiceSchema>;

export const siteTemplateSchema = template.extend({ category: z.string().nullable(), position: z.number().int(), isActive: z.boolean(), version: z.number().int(), clinics: z.number().int() });
export type SiteTemplate = z.infer<typeof siteTemplateSchema>;
const templateInput = z.object({
  name: z.string().trim().min(2).max(80), description: z.string().trim().max(300), design, look, category: code.nullable(), content: textsInput, position: z.number().int().min(0).max(1000), isActive: z.boolean(),
});
export type SiteTemplateInput = z.input<typeof templateInput>;
export const siteTemplateCreateSchema = templateInput.extend({ code });
export const siteTemplateUpdateSchema = templateInput.extend({ version: z.number().int().positive() });
/** The platform gives a clinic a template. null: back to the first that fits. */
export const siteGiveSchema = z.object({ version: z.number().int().positive(), template: code.nullable() });
