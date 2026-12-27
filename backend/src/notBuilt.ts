/** For a part whose lane has not landed yet. Gone once all have. */
export const notBuilt = (): never => {
  throw new Error("not built");
};
