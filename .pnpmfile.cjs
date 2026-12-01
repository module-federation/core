const rspackPreviewCommit = 'de68d66cfdd4a4e2d473140ded9ab19bdce76fc6';
const rspackPreviewBindings = [
  '@rspack/binding-darwin-arm64',
  '@rspack/binding-linux-x64-gnu',
  '@rspack/binding-win32-x64-msvc',
];

module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name !== '@rspack/binding' || pkg.version !== '2.3.3') {
        return pkg;
      }

      const isAffectedPreview = rspackPreviewBindings.some((name) =>
        [rspackPreviewCommit, rspackPreviewCommit.slice(0, 7)].some(
          (commit) =>
            pkg.optionalDependencies?.[name] ===
              `https://pkg.pr.new/web-infra-dev/rspack/${name}@${commit}` ||
            pkg.optionalDependencies?.[name] ===
              `https://pkg.pr.new/${name}@${commit}`,
        ),
      );
      if (!isAffectedPreview) {
        return pkg;
      }

      // This preview's binding manifest omits platforms published by separate
      // jobs. Restore only those verified artifacts, all from the same commit.
      pkg.optionalDependencies = {
        ...pkg.optionalDependencies,
        ...Object.fromEntries(
          rspackPreviewBindings.map((name) => [
            name,
            `https://pkg.pr.new/web-infra-dev/rspack/${name}@${rspackPreviewCommit}`,
          ]),
        ),
      };
      return pkg;
    },
  },
};
