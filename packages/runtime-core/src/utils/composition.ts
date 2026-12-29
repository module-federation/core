import type { Capabilities, Platform, ResolvedCapabilities } from '../type';

export function platformIdentity(platform: Platform): string | Platform {
  return platform.entryCacheKey ?? platform;
}

/** Construction is immutable: reinitialization can only reuse compatible services. */
export function assertCompatibleCapabilities(
  instance: {
    name: string;
    capabilities?: Readonly<Partial<ResolvedCapabilities>>;
  },
  requested: Capabilities,
): void {
  const current = instance.capabilities;
  function incompatible(part: string): never {
    throw new Error(
      `Cannot reuse federation instance "${instance.name}": ${part}. ` +
        'Capabilities are fixed at construction; use a compatible composition or createInstance for an independent instance.',
    );
  }

  for (const name of ['shared', 'remote', 'snapshot'] as const) {
    const next = requested[name];
    if (!next) continue;
    const existing = current?.[name];
    if (!existing) {
      incompatible(`the requested ${name} capability is unavailable`);
    }
    if (
      existing !== next &&
      !(existing.id !== undefined && existing.id === next.id)
    ) {
      incompatible(
        `the requested ${name} capability has a different implementation`,
      );
    }
  }

  if (requested.platform) {
    if (!current?.platform) {
      incompatible('the existing platform cannot be verified');
    }
    if (
      platformIdentity(current.platform) !==
      platformIdentity(requested.platform)
    ) {
      incompatible('the requested platform uses a different evaluator');
    }
  }
}

/** Fail at construction for invalid JavaScript/custom implementations. */
export function assertCapabilityMethods(
  name: string,
  service: object,
  methods: readonly string[],
): void {
  for (const method of methods) {
    if (typeof (service as Record<string, unknown>)?.[method] !== 'function') {
      throw new Error(
        `Invalid ${name} capability: ${method} must be a function.`,
      );
    }
  }
}
