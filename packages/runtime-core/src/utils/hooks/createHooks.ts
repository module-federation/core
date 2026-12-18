type HookConstructor = new (type?: any) => any;
type HookDefinition = HookConstructor | [HookConstructor, string?];

type HookInstances<Definitions extends Record<string, HookDefinition>> = {
  [Key in keyof Definitions]: Definitions[Key] extends [
    infer Constructor extends HookConstructor,
    string?,
  ]
    ? InstanceType<Constructor>
    : Definitions[Key] extends HookConstructor
      ? InstanceType<Definitions[Key]>
      : never;
};

/** Preserve each hook's constructor, order and historical diagnostic name. */
export function createHooks<Definitions extends Record<string, HookDefinition>>(
  definitions: Definitions,
): HookInstances<Definitions> {
  const hooks = {} as HookInstances<Definitions>;
  for (const name of Object.keys(definitions) as Array<keyof Definitions>) {
    const definition = definitions[name];
    hooks[name] = Array.isArray(definition)
      ? new definition[0](definition[1])
      : new definition(name);
  }
  return hooks;
}
