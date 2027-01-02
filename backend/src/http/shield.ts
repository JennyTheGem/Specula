import { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import { addressForm } from "../auth/limits.ts";
import { opensHere, type Config } from "../config.ts";
import type { Parts } from "../parts.ts";
import { Refusal } from "./errors.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** Where the request comes from, in the form of addressForm. Behind a proxy the forwarded one. */
    address: string;
  }
}

/** What the log writes of a request that failed. Never the address that was called: it can hold the token of a link. Only main.ts turns the log on. */
export const LOGGER = {
  // A request that Fastify itself refuses has no address yet.
  serializers: { req: ({ method, address, ip, routeOptions }: FastifyRequest) => ({ method, address: address ?? ip, route: routeOptions.url }) },
};

const rules = (parts: Record<string, string>) => Object.entries(parts).map(([name, value]) => `${name} ${value}`).join("; ");
const CSP = rules({
  "default-src": "'none'",
  "script-src": "'self'",
  // The hash is that of an empty <style>, which the animation library adds and fills by script.
  "style-src": "'self' 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='",
  "img-src": "'self' blob: data:",
  "media-src": "'self' blob:",
  "font-src": "'self'",
  "connect-src": "'self' blob:",
  "frame-src": "'self'",
  "base-uri": "'none'",
  "form-action": "'none'",
  "frame-ancestors": "'none'",
});
/** For a page that is not ours, such as the map: it runs shut off in its frame, also when someone opens it alone. */
export const FRAMED_CSP = rules({ sandbox: "allow-scripts", "default-src": "'none'", "script-src": "'unsafe-inline'", "style-src": "'unsafe-inline'", "frame-ancestors": "'self'" });

const headersOf = ({ https }: Config): Record<string, string> => ({
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  // No robots.txt that forbids something: search engines would never see this then.
  "x-robots-tag": "noindex",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
  ...(https && { "strict-transport-security": "max-age=31536000" }),
});

/** What Fastify needs at its start: a time limit, no log line for each request, and the answers no hook runs for. */
export function shieldOptions(config: Config): FastifyServerOptions {
  const headers = headersOf(config);
  return {
    // For receiving a request, not for the answer.
    requestTimeout: 60_000,
    // Strangers could fill the disk with them.
    logController: new LogController({ disableRequestLogging: true }),
    // An address it cannot read, such as /%.
    frameworkErrors: (error, _request, reply: FastifyReply) => void reply.headers(headers).code(error.statusCode ?? 400).send({ error: "invalid" }),
    // No HTTP at all, or it took too long.
    clientErrorHandler(error, socket) {
      if (socket.writable) {
        const status = { ERR_HTTP_REQUEST_TIMEOUT: "408 Request Timeout", HPE_HEADER_OVERFLOW: "431 Request Header Fields Too Large" }[error.code] ?? "400 Bad Request";
        const body = '{"error":"invalid"}';
        const lines = Object.entries({ ...headers, "content-type": "application/json", "content-length": body.length, connection: "close" }).map(([name, value]) => `${name}: ${value}`);
        socket.write([`HTTP/1.1 ${status}`, ...lines, "", body].join("\r\n"));
      }
      socket.destroy();
    },
  };
}

/** Headers on every answer, and which Host, Origin and address may call. Before the gate, so nothing reads a session for a request from elsewhere. It adds no route: the gate would not see it. */
export function shield(app: FastifyInstance, { config, steady }: Parts) {
  const { publicUrl, https, trustedProxy } = config;
  const headers = headersOf(config);
  const hosts = publicUrl && [new URL(publicUrl).host, `${new URL(publicUrl).hostname}:${https ? 443 : 80}`];
  const isOurs = (host = "") => (hosts ? hosts.includes(host.toLowerCase()) : /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(host));
  /** Without an address for others there is no proxy, only this computer or a tunnel. */
  const hasProxy = publicUrl !== null && !opensHere(publicUrl);
  /** Only the last one is from our proxy, the ones before it anyone can send. */
  const forwarded = ({ headers }: FastifyRequest) => hasProxy && addressForm(String(headers["x-forwarded-for"] ?? "").split(",").at(-1)!);
  let toldMissing = false;
  let toldRefused = -Infinity;

  app.decorateRequest("address", {
    getter() {
      const address = addressForm(this.ip ?? "");
      return (address === trustedProxy && forwarded(this)) || address;
    },
  });

  app.addHook("onRequest", async (request) => {
    const { method, routeOptions, headers: sent } = request;
    // Docker's check asks under any name, and it tells nothing.
    if (routeOptions.url === "/api/health") return;
    const refuse = () => {
      throw new Refusal("forbidden");
    };

    // Node keeps it once it was read. Read first after the browser is gone, it would be empty.
    const from = addressForm(request.ip ?? "");
    if (trustedProxy) {
      if (from !== trustedProxy) {
        if (steady() - toldRefused >= 60_000) {
          toldRefused = steady();
          request.log.warn(`Refused ${from}: only TRUSTED_PROXY may connect. If this is your proxy, set TRUSTED_PROXY to this address.`);
        }
        refuse();
      }
      if (hasProxy && !toldMissing && !forwarded(request)) {
        toldMissing = true;
        request.log.warn("The proxy sent no usable X-Forwarded-For, so everyone behind it counts as one address.");
      }
      if (sent["x-forwarded-host"] !== undefined && !isOurs(String(sent["x-forwarded-host"]))) refuse();
    }
    if (!isOurs(sent.host)) refuse();

    const sameOrigin = sent.origin === (publicUrl ?? `http://${sent.host!.toLowerCase()}`);
    const changes = method !== "GET" && method !== "HEAD";
    if ((changes || sent.upgrade !== undefined) && !sameOrigin) refuse();
    if (changes) {
      if (sent["x-specula"] !== "1") refuse();
      const hasBody = sent["transfer-encoding"] !== undefined || Number(sent["content-length"] ?? 0) !== 0;
      if (hasBody && !/^application\/json\s*(;|$)/i.test(sent["content-type"] ?? "")) throw new Refusal("invalid");
    }
    // Browsers send no Origin for the event stream of the own page.
    if (routeOptions.config?.access === "stream" && ((sent.origin !== undefined && !sameOrigin) || (sent["sec-fetch-site"] ?? "same-origin") !== "same-origin")) refuse();
  });

  // A route may set its own, such as a file that can be kept.
  app.addHook("onSend", async (_request, reply) => {
    if (reply.statusCode >= 400) reply.removeHeader("cache-control");
    for (const [name, value] of Object.entries(headers)) if (!reply.hasHeader(name)) reply.header(name, value);
  });
}
