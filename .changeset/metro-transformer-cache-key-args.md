---
'@module-federation/metro': patch
---

Pass Metro's options to the `getCacheKey` of the app's Babel transformer again. Metro 0.84 passes the project root, which the transformers of Metro and Expo use to include the app's Babel config in the cache key, so changes to `babel.config.js` invalidate cached transforms again.
