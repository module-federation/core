/**
 * Compatible setShared destructuring with optional loading/get defaults.
 * scriptc 0.5.2 must report zero SC1090 (TS2739) diagnostics on this file.
 */
function setShared({
  pkgName,
  shared,
  from,
  lib,
  loading = undefined,
  loaded,
  get = undefined,
}) {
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
