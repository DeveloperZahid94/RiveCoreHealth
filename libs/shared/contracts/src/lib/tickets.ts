import { z } from 'zod';

/** Requests of clinics to our support team (docs 6.7). */

export const TICKET_CATEGORIES = ['problem', 'question', 'billing', 'idea'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export const SUPPORT_TICKET_STATUSES = ['open', 'working', 'waiting', 'solved'] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];
const offset = z.coerce.number().int().min(0).default(0), count = z.number().int(), body = z.string().trim().min(1).max(4000);

const line = { id: z.uuid(), number: count, subject: z.string(), category: z.enum(TICKET_CATEGORIES), urgent: z.boolean(), status: z.enum(SUPPORT_TICKET_STATUSES), lastAt: z.string() };
export const ticketMessageSchema = z.object({ id: z.uuid(), by: z.string().nullable(), /** Written by RiveCoreHealth. */ ours: z.boolean(), /** Only our team sees it. */ note: z.boolean().default(false), body: z.string(), at: z.string() });
export type TicketMessage = z.infer<typeof ticketMessageSchema>;

// ---- The clinic
export const ticketListQuerySchema = z.object({ all: z.enum(['true', 'false']).default('false'), offset });
export const ticketListSchema = z.object({ total: count, rows: z.array(z.object({ ...line, by: z.string().nullable() })) });
export type TicketList = z.infer<typeof ticketListSchema>;
export const supportTicketSchema = z.object({ ...line, by: z.string().nullable(), createdAt: z.string(), messages: z.array(ticketMessageSchema) });
export type SupportTicket = z.infer<typeof supportTicketSchema>;
export const ticketInputSchema = z.object({ subject: z.string().trim().min(3).max(120), category: z.enum(TICKET_CATEGORIES), urgent: z.boolean(), body });
export type TicketInput = z.infer<typeof ticketInputSchema>;
export const ticketReplySchema = z.object({ body: z.string().trim().max(4000), solved: z.boolean() });

// ---- Our team
export const adminTicketQuerySchema = z.object({ status: z.enum([...SUPPORT_TICKET_STATUSES, 'unsolved']).optional(), mine: z.literal('true').optional(), clinic: z.uuid().optional(), q: z.string().trim().max(100).optional(), offset });
export const adminTicketListSchema = z.object({
  total: count, counts: z.object({ open: count, working: count, waiting: count }), rows: z.array(z.object({ ...line, clinicId: z.uuid(), clinic: z.string(), assignee: z.string().nullable() })),
});
export type AdminTicketList = z.infer<typeof adminTicketListSchema>;
export const adminTicketSchema = z.object({
  ...line, version: count, clinicId: z.uuid(), clinic: z.string(), by: z.string(), email: z.string(), createdAt: z.string(), assignedTo: z.uuid().nullable(), team: z.array(z.object({ id: z.uuid(), name: z.string() })), messages: z.array(ticketMessageSchema),
});
export type AdminTicket = z.infer<typeof adminTicketSchema>;
export const adminReplySchema = z.object({ body, note: z.boolean(), status: z.enum(['working', 'waiting', 'solved']) });
export type AdminReply = z.infer<typeof adminReplySchema>;
export const ticketUpdateSchema = z.object({ version: count.positive(), status: z.enum(SUPPORT_TICKET_STATUSES), urgent: z.boolean(), assignedTo: z.uuid().nullable() });
export type TicketUpdate = z.infer<typeof ticketUpdateSchema>;
