---
'@module-federation/node': patch
'@module-federation/esbuild': patch
---

Load remote entries through the instance platform's `loadScriptNode`, retain `federation.runtime.loadScriptNode` for older runtime instances, and initialize esbuild containers through `bundlerRuntime.init`. Both work with the composed bundler runtime, whose `federation.runtime.init` shim also supports older Rspack native runtimes.
