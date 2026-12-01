export function engineeringSecrets(): string[] {
  return Object.entries(process.env)
    .filter(([key, value]) => /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION/i.test(key) && (value?.length ?? 0) >= 12)
    .map(([, value]) => value!);
}
