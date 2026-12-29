export function httpOrigin(value: string): string {
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Invalid Service origin');
  return url.origin;
}

export function overrideBridgeServiceOrigin(
  declared: string,
  origin?: string,
): string {
  if (!origin) return declared;
  const endpoint = new URL(httpOrigin(origin));
  endpoint.pathname = new URL(declared).pathname;
  return endpoint.href;
}
