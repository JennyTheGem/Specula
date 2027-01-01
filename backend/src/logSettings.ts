import type { ServerType } from "../../shared/contract.ts";
import type { serverFiles } from "./serverFiles.ts";

/** The container's template names it. Not log4j2.xml, the image deletes that one. */
export const LOG_SETTINGS = "specula-log4j2.xml";

/** Below 1.12 log4j does not know nolookups and would follow an address a player writes into the chat. */
const isOld = (version: string) => /^1\.(?:\d|1[01])(?:\D|$)/.test(version);

/**
 * How a server writes its log: one form for every type, which readLines reads, and files that cannot fill the disk.
 * It takes the place of Mojang's own fix against log4shell. type is null for an own jar, nobody knows what is in that.
 */
export function logSettings({ type, version }: { type: ServerType | null; version: string }) {
  // Vanilla's own names are only a few random letters. The others say which mod or plugin wrote it.
  const layout = `<PatternLayout pattern="[%d{HH:mm:ss}] [%t/%level]${type === null || type === "Vanilla" ? "" : " [%logger]"}: %msg{nolookups}%n"/>`;
  // Mojang's own expression for these versions.
  const filter = type === null || isOld(version) ? '\n        <RegexFilter regex="(?s).*\\$\\{[^}]*\\}.*" onMatch="DENY" onMismatch="NEUTRAL"/>' : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Specula writes this file before every start. -->
<Configuration status="WARN">
  <Appenders>
    <Console name="Console" target="SYSTEM_OUT">
      ${layout}
    </Console>
    <RollingRandomAccessFile name="File" fileName="logs/latest.log" filePattern="logs/old-%i.log.gz">
      ${layout}
      <Policies>
        <OnStartupTriggeringPolicy/>
        <SizeBasedTriggeringPolicy size="10 MB"/>
      </Policies>
      <!-- old-1 is the newest. -->
      <DefaultRolloverStrategy fileIndex="min" max="20"/>
    </RollingRandomAccessFile>
  </Appenders>
  <Loggers>
    <Root level="info">
      <Filters>
        <MarkerFilter marker="NETWORK_PACKETS" onMatch="DENY" onMismatch="NEUTRAL"/>${filter}
      </Filters>
      <AppenderRef ref="Console"/>
      <AppenderRef ref="File"/>
    </Root>
  </Loggers>
</Configuration>
`;
}

/** serverControl.ts will call it before each start: the server can write into its folder too. Throws like write of serverFiles. */
export const writeLogSettings = (files: Pick<ReturnType<typeof serverFiles>, "write">, server: Parameters<typeof logSettings>[0]) => files.write(LOG_SETTINGS, logSettings(server));
