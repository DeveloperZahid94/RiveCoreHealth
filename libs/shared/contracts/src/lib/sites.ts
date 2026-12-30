import { z } from 'zod';
import { optionalText } from './clinic';
import { SITE_BLOCKS, SITE_DESIGNS, SITE_LOOKS, SITE_PLACES, SITE_TEXTS, SITE_WORK_MAX, type SiteText } from './codes';

/** Websites of the clinics (docs 5.11). A template has a design, colours and words; a clinic may write its own words over them. */
const code = z.string().regex(/^[a-z_]{2,40}$/, 'Use small letters and _ only');
const design = z.enum(SITE_DESIGNS), look = z.enum(SITE_LOOKS);
const keys = Object.keys(SITE_TEXTS) as [SiteText, ...SiteText[]];

export const siteTextsSchema = z.partialRecord(z.enum(keys), z.string());
export type SiteTexts = z.infer<typeof siteTextsSchema>;
/** Empty: the template's words. Unknown keys are dropped. */
const textsInput = z.object(Object.fromEntries(keys.map((k) => [k, optionalText(SITE_TEXTS[k])])) as Record<SiteText, ReturnType<typeof optionalText>>)
  .transform((t) => Object.fromEntries(Object.entries(t).filter(([, v]) => v)) as SiteTexts);

/** A part of the page: one of SITE_SECTIONS, or the id of an own block. */
const section = z.object({ id: z.string().max(40), on: z.boolean() });
const block = z.object({ id: z.string(), kind: z.enum(SITE_BLOCKS), title: z.string(), text: z.string(), pictures: z.array(z.uuid()), items: z.array(z.object({ title: z.string(), text: z.string() })) });
export type SiteBlock = z.infer<typeof block>;
const content = { sections: z.array(section), blocks: z.array(block), /** By place: SITE_PLACES, or the id of a treatment. */ pictures: z.record(z.string(), z.uuid()) };
/** Photos and videos of the clinic's work, in its order. */
const work = z.object({ id: z.uuid(), video: z.boolean(), /** Of a video: what is seen before it plays. */ poster: z.uuid().nullable() });
export type SiteWork = z.infer<typeof work>;
const words = (max: number) => z.string().trim().max(max);
const contentInput = {
  sections: z.array(section).max(20).default([]),
  blocks: z.array(z.object({
    id: z.string().regex(/^own-[a-z0-9]{4,20}$/), kind: z.enum(SITE_BLOCKS), title: words(70), text: words(2000), pictures: z.array(z.uuid()).max(12), items: z.array(z.object({ title: words(120).min(1), text: words(800) })).max(20),
  })).max(12).default([]),
  pictures: z.record(z.union([z.enum(SITE_PLACES), z.uuid()]), z.uuid()).refine((p) => Object.keys(p).length <= 200).default({}),
  work: z.array(z.uuid()).max(SITE_WORK_MAX).refine((w) => new Set(w).size === w.length).default([]),
};
export const publicSiteSchema = z.object({ design, look, /** Show who works here. */ team: z.boolean(), texts: siteTextsSchema, ...content, work: z.array(work), /** What a picture shows, by its id. */ alts: z.record(z.string(), z.string()) });
export type PublicSite = z.infer<typeof publicSiteSchema>;
/** What a clinic chose. null: what the platform gives this kind of clinic. */
export const siteSettingsSchema = z.object({ template: z.string().nullable(), look: look.nullable(), team: z.boolean(), texts: siteTextsSchema, ...content, work: z.array(z.uuid()) });
export type SiteSettings = z.infer<typeof siteSettingsSchema>;
export const siteSettingsInput = z.object({ template: code.nullable(), look: look.nullable(), team: z.boolean(), texts: textsInput, ...contentInput });
export type SiteSettingsInput = z.input<typeof siteSettingsInput>;

const template = z.object({ code: z.string(), name: z.string(), description: z.string(), design, look, content: siteTextsSchema });
export const siteChoiceSchema = z.object({ /** The one the clinic has now. */ current: z.string().nullable(), templates: z.array(template), /** Treatments that can have a picture. */ services: z.array(z.object({ id: z.uuid(), name: z.string() })) });
export type SiteChoice = z.infer<typeof siteChoiceSchema>;

export const siteTemplateSchema = template.extend({ category: z.string().nullable(), position: z.number().int(), isActive: z.boolean(), version: z.number().int(), clinics: z.number().int() });
export type SiteTemplate = z.infer<typeof siteTemplateSchema>;
const templateInput = z.object({
  name: z.string().trim().min(2).max(80), description: z.string().trim().max(300), design, look, category: code.nullable(), content: textsInput, position: z.number().int().min(0).max(1000), isActive: z.boolean(),
});
export type SiteTemplateInput = z.input<typeof templateInput>;
export const siteTemplateCreateSchema = templateInput.extend({ code });
export const siteTemplateUpdateSchema = templateInput.extend({ version: z.number().int().positive() });
export const sitePictureSchema = work.extend({ alt: z.string(), /** The website shows it now. */ used: z.boolean() });
export type SitePicture = z.infer<typeof sitePictureSchema>;
export const sitePictureInput = z.object({ alt: z.string().trim().max(160) });
/** The website of one clinic, in the console. */
export const clinicSiteSchema = z.object({ version: z.number().int(), name: z.string(), slug: z.string(), open: z.boolean(), site: siteSettingsSchema, choice: siteChoiceSchema, pictures: z.array(sitePictureSchema) });
export type ClinicSiteData = z.infer<typeof clinicSiteSchema>;
export const clinicSiteInput = siteSettingsInput.extend({ version: z.number().int().positive() });
/** The platform gives a clinic a template. null: back to the first that fits. */
export const siteGiveSchema = z.object({ version: z.number().int().positive(), template: code.nullable() });
