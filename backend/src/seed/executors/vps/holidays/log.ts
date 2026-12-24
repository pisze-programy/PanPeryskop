export function logHolidays(message: string): void {
  console.log(`[holidays-job] ${new Date().toISOString()} ${message}`);
}
