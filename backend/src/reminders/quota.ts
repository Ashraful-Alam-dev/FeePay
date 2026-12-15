/** The SMS provider's monthly cap, counted in Redis per Dhaka month. */
export const smsQuotaKey = (month: string) => `quota:sms:${month}`;
export const DEFAULT_MONTHLY_LIMIT = 300;
