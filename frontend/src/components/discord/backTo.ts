/** Where the focus goes after a question about the token. When what asked is gone by then, as after handing over, the title of its part takes it. */
export function backTo(asked: HTMLElement | null) {
  const title = asked?.closest(".discordPart")?.querySelector("h2");
  return () => (asked?.isConnected ? null : title);
}
