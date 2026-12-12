/**
 * Regression fixture: setShared destructuring without loading/get defaults.
 * scriptc 0.5.2 must report SC1090 (TS2739) when call sites omit those fields.
 * Kept to prove the preflight harness still detects the original failure mode.
 */
function setShared({ pkgName, shared, from, lib, loading, loaded, get }) {
  void pkgName;
  void shared;
  void from;
  void lib;
  void loading;
  void loaded;
  void get;
}

setShared({
  pkgName: 'react',
  loaded: true,
  from: 'host',
  lib: () => {},
  shared: {},
});
setShared({
  pkgName: 'react',
  loaded: true,
  from: 'host',
  lib: () => {},
  shared: {},
});

export { setShared };
