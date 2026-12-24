const credentials = new Set(['cookie', 'authorization', 'proxy-authorization']);
const excluded = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  'content-type',
  'content-encoding',
  'accept',
  'set-cookie',
  'origin',
  'referer',
  'x-mf-bridge-buffer-bytes',
  'forwarded',
]);
const token = /^[!#$%&'*+.^_`|~\w-]+$/;

/** The producer can request business headers, but only the consumer can opt in to credentials. */
export function selectBridgeServiceForwardHeaders(
  source: Headers,
  requested: readonly string[] = [],
  allowed: readonly string[] = [],
): Record<string, string> {
  const names = requested
    .filter((name) => typeof name === 'string')
    .map((name) => name.trim().toLowerCase());
  const explicit = new Set(allowed.map((name) => name.trim().toLowerCase()));
  const connection = new Set(
    source
      .get('connection')
      ?.split(',')
      .map((name) => name.trim().toLowerCase()),
  );
  return Object.fromEntries(
    [...source].filter(
      ([name]) =>
        !excluded.has(name) &&
        !connection.has(name) &&
        !name.startsWith('sec-') &&
        !name.startsWith('x-forwarded-') &&
        (!credentials.has(name) || explicit.has(name)) &&
        names.some(
          (pattern) =>
            pattern === name ||
            (pattern.endsWith('*') &&
              token.test(pattern.slice(0, -1)) &&
              name.startsWith(pattern.slice(0, -1))),
        ),
    ),
  );
}
