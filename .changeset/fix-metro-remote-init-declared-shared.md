---
'@module-federation/metro': patch
---

fix(metro): load only the shared modules a remote declares in its `init`. A remote no longer fails to initialize with `#RUNTIME-015` (`TypeError: undefined is not a function`) when the share scope it is given holds a package that it doesn't declare.
