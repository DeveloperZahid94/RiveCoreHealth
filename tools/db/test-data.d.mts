export const TEST_SLUG: string;
export const TEST_TEAM: string;
export function addTestClinic(connectionString: string, clinic: { run: string; name?: string; categories?: string[] }): Promise<string>;
export function removeTestData(connectionString: string): Promise<void>;
