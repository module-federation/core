import * as runtime from './index.js';

// Compiler-owned root aliases preserve the namespace default that legacy
// CommonJS runtimes exposed, while keeping every named API on the full runtime.
export * from './index.js';
export default runtime;
