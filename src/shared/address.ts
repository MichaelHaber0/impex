// The one email-address check used everywhere (config, outgoing mail, sender matching): a bare addr-spec.
export const EMAIL_ADDRESS = /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/;

export function isEmailAddress(text: string): boolean {
  return EMAIL_ADDRESS.test(text);
}
