export default function observeProvider() {
  return {
    name: 'packed-compat-provider-observer',
    beforeInit(args) {
      (globalThis.__MF_PROVIDER_TRACE__ ??= []).push({
        name: args.options.name,
        published: Boolean(globalThis._FEDERATION_RUNTIME_CORE),
        metadata: globalThis._FEDERATION_RUNTIME_CORE_FROM?.name ?? null,
      });
      return args;
    },
  };
}
