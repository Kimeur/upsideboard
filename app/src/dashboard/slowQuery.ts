import { api, handleApiError } from "wasp/client/api";
import { deserialize, serialize } from "wasp/core/serialization";

// Wasp's client gives up on a request after 10 s. Lookups that ask Apple take longer: iTunes Search is called a few
// seconds apart for the whole server, so a term nobody searched yet waits its turn. Past 60 s nginx answers 504; the
// limit here is above that, so the server always has the last word.
const SLOW_MS = 75_000;

// Calls a query (its route is "operations/<name-in-kebab-case>") like Wasp's own client, with that longer limit.
export async function slowQuery(name: "explore-keyword" | "lookup-keyword" | "get-store-preview", args: Record<string, string>): Promise<any> {
  try {
    return deserialize(await api.post(`operations/${name}`, { json: serialize(args), timeout: SLOW_MS }).json());
  } catch (e) {
    throw handleApiError(e);
  }
}
