const seen = new Set<string>();
let total = 0;

export const stubCount = () => total;

export const resetStubLog = () => {
  seen.clear();
  total = 0;
};

export const logStub = (
  method: string,
  pathAndQuery: string,
  sink: (line: string) => void = (line) => console.log(line),
) => {
  total++;
  const key = `${method} ${pathAndQuery.split("?")[0]}`;
  if (seen.has(key)) return false;
  seen.add(key);
  sink(`[stub] ${method} ${pathAndQuery}`);
  return true;
};
