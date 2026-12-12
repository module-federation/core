---
'@module-federation/runtime-core': patch
---

Keep a superseded load's remote entry apart from the registration that replaced it. After `registerRemotes` with `force: true`, a load from the replaced registration requests its own entry and keeps that container to itself. The new registration no longer waits on that request or reuses its container, and the replaced load no longer reuses the new registration's container.
