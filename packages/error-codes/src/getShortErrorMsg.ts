const getDocsUrl = (errorCode: string) => {
  const type = errorCode.split('-')[0].toLowerCase();
  return `View the docs to see how to solve: https://module-federation.io/guide/troubleshooting/${type}#${errorCode.toLowerCase()}`;
};

export const getShortErrorMsg = (
  errorCode: string,
  errorDescMap: Record<string, string>,
  args?: Record<string, unknown>,
  originalErrorMsg?: string,
) => {
  const desc = errorDescMap?.[errorCode];
  const msg = [desc ? `${desc} #${errorCode}` : `#${errorCode}`];
  args && msg.push(`args: ${JSON.stringify(args)}`);
  msg.push(getDocsUrl(errorCode));
  originalErrorMsg && msg.push(`Original Error Message:\n ${originalErrorMsg}`);
  return msg.join('\n');
};
