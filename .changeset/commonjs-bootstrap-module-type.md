---
'@module-federation/enhanced': patch
---

Parse the generated federation bootstrap independently of the consumer's CommonJS package type. Both full and composed runtimes now compile in `type: commonjs` projects while preserving extensionless runtime plugin imports and the module type of application and plugin files.
