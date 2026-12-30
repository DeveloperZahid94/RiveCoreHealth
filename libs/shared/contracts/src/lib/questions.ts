import { z } from 'zod';

/** The clinic's own questions in the online booking (docs 5.3): steps between "who" and "check". */

export const QUESTION_KINDS = ['text', 'long', 'yes_no', 'choice'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
/** More would not fit a phone without scrolling, and fewer people would finish. */
export const MAX_QUESTION_STEPS = 3, MAX_QUESTIONS = 4, MAX_OPTIONS = 8;
const id = z.string().regex(/^[a-z0-9_]{1,40}$/);
const words = (max: number) => z.string().trim().min(2).max(max);

export const bookingQuestionSchema = z.object({ id, label: words(150), kind: z.enum(QUESTION_KINDS), options: z.array(z.string().trim().min(1).max(60)).max(MAX_OPTIONS), required: z.boolean() })
  .refine((q) => q.kind !== 'choice' || (q.options.length >= 2 && new Set(q.options).size === q.options.length), { path: ['options'], message: 'Give at least two different answers to choose from' });
export type BookingQuestion = z.infer<typeof bookingQuestionSchema>;
export const bookingStepSchema = z.object({ title: words(30), questions: z.array(bookingQuestionSchema).min(1, 'A step needs a question').max(MAX_QUESTIONS) });
export type BookingStep = z.infer<typeof bookingStepSchema>;
/** The texts of the four steps that every booking has, and of the questions in them. */
export const BOOKING_WORDS = ['service', 'serviceTitle', 'time', 'timeTitle', 'with', 'patient', 'patientTitle', 'relation', 'fullName', 'birth', 'sex', 'phone', 'confirm', 'confirmTitle', 'note'] as const;
export type BookingWord = (typeof BOOKING_WORDS)[number];
/** Names of steps stand beside each other on a phone. */
export const wordLimit = (word: BookingWord) => (['service', 'time', 'patient', 'confirm'].includes(word) ? 30 : 100);
export const bookingQuestionsSchema = z.object({
  steps: z.array(bookingStepSchema).max(MAX_QUESTION_STEPS), /** Patients may choose with whom. */ practitioner: z.boolean(), /** Patients may write a note. */ note: z.boolean(),
  /** Patients are asked for it. */ sex: z.boolean().default(true), /** The step "service" is left out: every booking is for this one. */ service: z.uuid().nullable().default(null),
  /** The clinic's own words; without one, those of the software. */ words: z.partialRecord(z.enum(BOOKING_WORDS), words(100)).default({}).refine((w) => BOOKING_WORDS.every((k) => (w[k]?.length ?? 0) <= wordLimit(k)), 'A name of a step is too long'),
});
export type BookingQuestions = z.infer<typeof bookingQuestionsSchema>;
export const answersInputSchema = z.record(id, z.string().trim().max(1000)).refine((a) => Object.keys(a).length <= 20, 'Too many answers');
export const givenAnswersSchema = z.array(z.object({ question: z.string(), answer: z.string() }));
