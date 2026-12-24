export type SharedModuleInfo = {
  name: string;
  /** The provided version, or the one version a consumer accepts. */
  version?: string;
  shareScope: string | string[];
  layer?: string;
};

type SharedModule = { type: string; layer?: string | null };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value !== '';
const isShareScope = (value: unknown): value is string | string[] =>
  typeof value === 'string' ||
  (Array.isArray(value) && value.every((item) => typeof item === 'string'));

/**
 * Native webpack stores a consumer's range parsed: the number of leading parts
 * that must match, then the parts, with `undefined` before a prerelease. More
 * than two fixed parts mean an exact version.
 */
function getExactVersion(range: unknown): string | undefined {
  if (!Array.isArray(range) || !(range[0] > 2)) return undefined;
  let version = '';
  let separator = '';
  for (const part of range.slice(1)) {
    if (part === undefined) {
      separator = '-';
    } else {
      version += separator + part;
      separator = '.';
    }
  }
  return version;
}

/**
 * Read a webpack provide or consume module without parsing its identifiers.
 *
 * The enhanced plugin publishes `data` during code generation. Native webpack
 * does not, so read the fields its shared modules are constructed with. Returns
 * undefined when neither has the expected shape.
 */
export function readSharedModule(
  module: SharedModule,
  data?: any,
): SharedModuleInfo | undefined {
  const provide = module.type === 'provide-module';
  if (!provide && module.type !== 'consume-shared-module') return undefined;

  let name: unknown;
  let version: unknown;
  let shareScope: unknown;
  let layer = module.layer ?? undefined;
  if (data) {
    name = provide ? data.name : data.shareKey;
    version = provide ? JSON.parse(data.version) : undefined;
    shareScope = data.shareScope;
    layer = data.shareConfig.layer ?? undefined;
  } else if (provide) {
    const fields = module as SharedModule & Record<string, unknown>;
    name = fields['_name'];
    // Webpack registers a provider without a version as `0`.
    version = fields['_version'] === false ? '0' : fields['_version'];
    shareScope = fields['_shareScope'];
  } else {
    const { options } = module as SharedModule & {
      options?: {
        shareKey?: unknown;
        shareScope?: unknown;
        requiredVersion?: unknown;
      };
    };
    name = options?.shareKey;
    shareScope = options?.shareScope;
    version = getExactVersion(options?.requiredVersion);
  }

  if (!isName(name) || !isShareScope(shareScope)) return undefined;
  if (isName(version)) return { name, version, shareScope, layer };
  return provide ? undefined : { name, shareScope, layer };
}

/** Read consecutive `<byte length>:<value>` components. */
function componentReader(bytes: Buffer) {
  let offset = 0;
  return {
    done: () => offset === bytes.length,
    marker: () => String.fromCharCode(bytes[offset++]),
    component: () => {
      const start = bytes.indexOf(':', offset) + 1;
      const digits = start ? bytes.toString('utf8', offset, start - 1) : '';
      const end = start + Number(digits);
      if (!/^\d+$/.test(digits) || end > bytes.length)
        throw new Error('Invalid shared identity');
      offset = end;
      return bytes.toString('utf8', start, end);
    },
  };
}

function decodeKey(key: string) {
  const identity = componentReader(Buffer.from(key));
  const scope = componentReader(Buffer.from(identity.component()));
  const layerMarker = identity.marker();
  const layer = layerMarker === 'l' ? identity.component() : undefined;
  const name = identity.component();
  const scopeMarker = scope.marker();
  let shareScope: string | string[];
  if (scopeMarker === 's') {
    shareScope = scope.component();
  } else {
    let count = '';
    for (let next = scope.marker(); next !== ':'; next = scope.marker()) {
      if (!/^\d$/.test(next)) throw new Error('Invalid shared scope');
      count += next;
    }
    shareScope = [];
    while (!scope.done()) shareScope.push(scope.component());
    if (count === '' || shareScope.length !== Number(count))
      throw new Error('Invalid shared scope');
  }
  if (
    !identity.done() ||
    !scope.done() ||
    !'ln'.includes(layerMarker) ||
    !'sm'.includes(scopeMarker)
  )
    throw new Error('Invalid shared identity');
  return { key, name, layer, shareScope };
}

/**
 * Decode the ` [identity:<key>]` that Rspack appends to a shared module's
 * identifier, where `<key>` is a `getSharedIdentityKey()` value. Rspack can add
 * ` [behavior:...]` after it. Text before the identity, such as a module path,
 * can contain the same marker, so start from the last one and accept only a
 * complete key.
 */
export function decodeSharedIdentity(identifier: string) {
  const marker = ' [identity:';
  for (
    let start = identifier.lastIndexOf(marker);
    start > 0;
    start = identifier.lastIndexOf(marker, start - 1)
  ) {
    const rest = identifier.slice(start + marker.length);
    for (
      let end = rest.indexOf(']');
      end >= 0;
      end = rest.indexOf(']', end + 1)
    ) {
      const suffix = rest.slice(end + 1);
      if (suffix && !/^ \[behavior:[\s\S]*\]$/.test(suffix)) continue;
      try {
        return decodeKey(rest.slice(0, end));
      } catch {
        // Not a complete key. A name or scope can contain `]`.
      }
    }
  }
  return undefined;
}
