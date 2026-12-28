'use strict';

const handleExport = (options) => {
  const isES6DefaultExported =
    typeof options === 'object' &&
    options !== null &&
    typeof options.default !== 'undefined';
  options = isES6DefaultExported ? options.default : options;
  return options;
};

const handleFunction = (options, argv) => {
  if (typeof options === 'function') {
    options = options(argv.env, argv);
  }
  return options;
};

module.exports = (options, argv) => {
  argv = argv || {};

  options = handleExport(options);

  if (Array.isArray(options)) {
    const prepared = options.map((option) => handleFunction(option, argv));
    if (options.parallelism !== undefined) {
      prepared.parallelism = options.parallelism;
    }
    return prepared;
  }
  return handleFunction(options, argv);
};
