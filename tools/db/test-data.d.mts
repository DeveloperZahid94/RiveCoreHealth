export const TEST_SLUG: string;
export const TEST_TEAM: string;
export function addTestClinic(connectionString: string, clinic: { run: string; name?: string; categories?: string[]; planCode?: string }): Promise<string>;
export function finishVisit(connectionString: string, run: string): Promise<string>;
export function removeTestData(connectionString: string): Promise<void>;
export function openTestClinic(connectionString: string, run: string): Promise<Record<'receptionist' | 'nurse' | 'doctor' | 'pharmacist', string>>;
export function remindNow(connectionString: string, run: string): Promise<void>;
/** A signed visit without an invoice, and the names of the two services on it. */
export function addVisitToBill(connectionString: string, run: string, fullName: string): Promise<{ patientId: string; services: [string, string] }>;
/** Two medicines in stock and an issued prescription for 21 capsules of Amoxil. */
export function addPatients(connectionString: string, run: string, count: number): Promise<void>;
export function addPrescription(connectionString: string, run: string, fullName: string): Promise<{ patientId: string }>;
/** Opens the clinic's patient portal. Two services of half an hour can be booked; returns their names. */
/** The doctor writes a prescription, today, for a patient who is there already. */
export function writePrescription(connectionString: string, run: string, fullName: string): Promise<void>;
export function openTestPortal(connectionString: string, run: string, settings?: { approval?: boolean; prices?: boolean; cancelHours?: number; dailyLimit?: number }): Promise<{ slug: string; services: [string, string] }>;
/** Switches modules on for one clinic, as the Super Admin does. */
export function giveModules(connectionString: string, run: string, ...features: string[]): Promise<void>;
