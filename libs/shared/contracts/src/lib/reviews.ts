import { z } from 'zod';
import { optionalText } from './clinic';

/** Reviews by patients (docs 5.12): written after a visit, on the website once the clinic allowed them. */

export const REVIEW_STATUSES = ['waiting', 'published', 'hidden'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
const stars = z.number().int().min(1).max(5);

export const reviewInputSchema = z.object({ stars, comment: optionalText(1000), showName: z.boolean() });
export type ReviewInput = z.input<typeof reviewInputSchema>;
export const ownReviewSchema = z.object({ stars, comment: z.string().nullable(), showName: z.boolean(), status: z.enum(REVIEW_STATUSES), reply: z.string().nullable() });
export type OwnReview = z.infer<typeof ownReviewSchema>;

export const publicReviewsSchema = z.object({
  count: z.number().int(), average: z.number().nullable(),
  items: z.array(z.object({ /** null: "A patient". */ name: z.string().nullable(), stars, comment: z.string(), reply: z.string().nullable(), month: z.string() })),
});
export type PublicReviews = z.infer<typeof publicReviewsSchema>;

export const reviewListQuerySchema = z.object({ status: z.enum(REVIEW_STATUSES).optional(), offset: z.coerce.number().int().min(0).default(0) });
export const reviewListSchema = z.object({
  total: z.number().int(), waiting: z.number().int(),
  rows: z.array(z.object({ id: z.uuid(), version: z.number().int(), stars, comment: z.string().nullable(), status: z.enum(REVIEW_STATUSES), reply: z.string().nullable(), patient: z.string(), shownAs: z.string().nullable(), visitDay: z.string(), at: z.string() })),
});
export type ReviewList = z.infer<typeof reviewListSchema>;
export type Review = ReviewList['rows'][number];
export const reviewDecideSchema = z.object({ version: z.number().int().positive(), publish: z.boolean(), reply: optionalText(500) });
export type ReviewDecision = z.input<typeof reviewDecideSchema>;
