/** An error whose message is safe and useful to show to the person using the app. */
export class UserError extends Error {}

export const isUniqueViolation = (e: unknown, constraint: string) =>
  (e as { code?: string })?.code === "23505" && (e as { constraint?: string }).constraint === constraint;
