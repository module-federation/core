---
'@module-federation/modern-js': patch
'@module-federation/modern-js-v3': patch
---

Serve empty bundle files instead of treating them as missing, and stop serving stale content after a bundle is replaced by a file with the same or an older modification time. The server's static file cache now also compares file identity, size and change time, and follows symlinks when it checks for changes.
