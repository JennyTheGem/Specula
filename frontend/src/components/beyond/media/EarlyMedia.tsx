/**
 * The layout of a server render until script has asked the screen: `match` is CSS for screens the query
 * matches, `other` for the rest. Render it only while `useHydrated()` is false.
 */
export function EarlyMedia({ query, match = "", other = "" }: { query: string; match?: string; other?: string }) {
    return <style>{`@media ${query}{${match}}@media not all and ${query}{${other}}`}</style>;
}
