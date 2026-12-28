// reuse `@babel/types` from `metro`
const metroPath = require.resolve('metro');
const babelTypesPath = require.resolve('@babel/types', { paths: [metroPath] });
const t = require(babelTypesPath);

const METRO_PREFIX = '__METRO_GLOBAL_PREFIX__';
const GLOBAL_NAMES_TO_PREFIX = ['__r', '__c', '__registerSegment', '__accept'];
const REFRESH_SYMBOLS = ['$RefreshReg$', '$RefreshSig$'];
const METRO_REQUIRE_PATH = 'metro-runtime/src/polyfills/require.js';
// Expo CLI serves its own copy of Metro's require runtime
const EXPO_REQUIRE_PATH = '@expo/cli/build/metro-require/require.js';

/**
 * - global.__r = metroRequire;
 * + global[`${__METRO_GLOBAL_PREFIX__}__r`] = metroRequire;
 */
function prefixGlobalNames(path) {
  const { object, property, computed } = path.node;

  if (
    t.isIdentifier(object, { name: 'global' }) &&
    t.isIdentifier(property) &&
    !computed &&
    GLOBAL_NAMES_TO_PREFIX.includes(property.name)
  ) {
    path.replaceWith(
      t.memberExpression(
        t.identifier('global'),
        t.templateLiteral(
          [
            t.templateElement({ raw: '', cooked: '' }),
            t.templateElement(
              { raw: property.name, cooked: property.name },
              true,
            ),
          ],
          [t.identifier(METRO_PREFIX)],
        ),
        true,
      ),
    );
  }
}

/**
 * - global.$RefreshReg$ = () => {};
 * - global.$RefreshSig$ = () => (type) => type;
 * + global.$RefreshReg$ = global.$RefreshReg$ ?? (() => {});
 * + global.$RefreshSig$ = global.$RefreshSig$ ?? (() => type => type);
 */
function defaultRefreshSymbols(path, state) {
  const { node } = path;

  if (
    t.isMemberExpression(node.left) &&
    t.isIdentifier(node.left.object, { name: 'global' }) &&
    t.isIdentifier(node.left.property) &&
    REFRESH_SYMBOLS.includes(node.left.property.name)
  ) {
    const propName = node.left.property.name;

    if (state.hasTransformed[propName]) {
      return;
    }

    const globalProp = t.memberExpression(
      t.identifier('global'),
      t.identifier(node.left.property.name),
    );

    path.replaceWith(
      t.assignmentExpression(
        '=',
        globalProp,
        t.logicalExpression('??', globalProp, node.right),
      ),
    );
    state.hasTransformed[propName] = true;
  }
}

/**
 * - RefreshRuntime.register(type, moduleId + " " + id);
 * + RefreshRuntime.register(type, __METRO_GLOBAL_PREFIX__ + ' ' + moduleId + ' ' + id);
 */
function prefixModuleIDs(path) {
  const { callee, arguments: args } = path.node;
  const isRegisterExports = t.isIdentifier(callee, {
    name: 'registerExportsForReactRefresh',
  });
  const isRefreshRuntimeRegister =
    t.isMemberExpression(callee) &&
    t.isIdentifier(callee.object, { name: 'RefreshRuntime' }) &&
    t.isIdentifier(callee.property, { name: 'register' });

  if (!isRegisterExports && !isRefreshRuntimeRegister) return;

  const lastArgIndex = args.length - 1;
  const lastArg = args[lastArgIndex];

  // Metro 0.82.1–0.82.4 pass moduleId or moduleId + ' ' + id. Newer
  // runtimes construct the family ID themselves before calling either helper.
  const isModuleId = (node) => t.isIdentifier(node, { name: 'moduleId' });
  if (
    !isModuleId(lastArg) &&
    !(
      t.isBinaryExpression(lastArg, { operator: '+' }) &&
      t.isBinaryExpression(lastArg.left, { operator: '+' }) &&
      isModuleId(lastArg.left.left)
    )
  )
    return;

  args[lastArgIndex] = t.binaryExpression(
    '+',
    t.identifier(METRO_PREFIX),
    t.binaryExpression('+', t.stringLiteral(' '), lastArg),
  );
}

/**
 * Read the container's own adapter, then the renderer owner recorded before
 * its entry was loaded. The global prefix is only a legacy fallback: a later
 * remote's prelude may have changed it since this module system was created.
 */
function patchRequireRefresh(path, buildRefreshLookup) {
  const funcPath = path.findParent(
    (p) =>
      (p.isFunctionDeclaration() || p.isFunctionExpression()) &&
      p.node.id?.name === 'requireRefresh',
  );

  if (!funcPath) return;

  path.get('argument').replaceWith(buildRefreshLookup());
}

function metroPatchRequireBabelPlugin({ template }) {
  const buildRefreshLookup = template.expression(
    `global[__METRO_GLOBAL_PREFIX__ + '__ReactRefresh'] ||
      global[(global.__FEDERATION__?.__NATIVE__?.[__METRO_GLOBAL_PREFIX__]?.refreshProvider ??
        global.__METRO_GLOBAL_PREFIX__) + '__ReactRefresh'] ||
      metroRequire.Refresh`,
    { placeholderPattern: false },
  );

  return {
    name: 'module-federation-metro-patch-require',
    visitor: {
      Program: {
        enter(_, state) {
          const filename = state.file.opts.filename.replaceAll('\\', '/');
          // Metro's require runtime gets every patch below
          state.shouldTransform = filename.includes(METRO_REQUIRE_PATH);
          // Expo's copy already defaults the refresh symbols and prefixes module
          // IDs, but still installs the names in GLOBAL_NAMES_TO_PREFIX unprefixed
          state.shouldPrefixGlobalNames =
            state.shouldTransform || filename.includes(EXPO_REQUIRE_PATH);
          // Perform refreshSymbols transformation only once
          // Because it is referenced in multiple places
          state.hasTransformed = {
            $RefreshReg$: false,
            $RefreshSig$: false,
          };
        },
      },
      MemberExpression(path, state) {
        if (!state.shouldPrefixGlobalNames) return;
        prefixGlobalNames(path);
      },
      AssignmentExpression(path, state) {
        if (!state.shouldTransform) return;
        defaultRefreshSymbols(path, state);
      },
      CallExpression(path, state) {
        if (!state.shouldTransform) return;
        prefixModuleIDs(path);
      },
      ReturnStatement(path, state) {
        if (!state.shouldPrefixGlobalNames) return;
        patchRequireRefresh(path, buildRefreshLookup);
      },
    },
  };
}

module.exports = metroPatchRequireBabelPlugin;
