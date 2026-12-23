// React Native's URL polyfill does not consistently expose IPv6 hostnames or
// normalized origins. HMR only needs absolute HTTP(S) development server URLs.
export function parseHmrUrl(url: string) {
  const match = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(?:#.*)?$/i.exec(
    url,
  );
  if (!match) {
    return null;
  }

  const [, rawScheme, authority, pathname = '', search = ''] = match;
  if (/[\s\\]/.test(authority)) {
    return null;
  }
  // Credentials do not identify the server. Use the authority after the last
  // @ so a host name in userinfo cannot route a foreign bundle to this client.
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  const server = /^(\[[\da-f:.]+\]|[^:[\]@]+)(?::(\d*))?$/i.exec(hostPort);
  if (!server || (server[1].startsWith('[') && !server[1].includes(':'))) {
    return null;
  }

  const scheme = rawScheme.toLowerCase();
  const host = server[1].toLowerCase();
  const numericPort = server[2] ? Number(server[2]) : null;
  if (numericPort !== null && numericPort > 65535) {
    return null;
  }
  const port =
    numericPort === null || numericPort === (scheme === 'https' ? 443 : 80)
      ? ''
      : String(numericPort);

  return {
    scheme,
    host,
    port,
    origin: `${scheme}://${host}${port ? `:${port}` : ''}`,
    // Keep escaped paths, repeated separators, and query bytes unchanged.
    path: pathname.slice(1) + search,
  };
}
