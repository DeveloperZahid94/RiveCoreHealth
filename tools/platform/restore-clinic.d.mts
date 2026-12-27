export function restoreClinic(options: { file: string; connectionString: string; filesDir: string }): Promise<{ tenantId: string; rows: number; files: number }>;
