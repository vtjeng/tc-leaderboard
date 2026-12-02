import { DurableObject } from "cloudflare:workers";
import { tick } from "./core.mjs";
export class SourceWatch extends DurableObject {
  async check() {
    // One instance for this upstream/target pair. Synchronous persistent lease
    // prevents interleaved cron deliveries, including after instance restarts.
    const kv = this.ctx.storage.kv;
    if ((kv.get("lease") || 0) > Date.now()) return "busy";
    kv.put("lease", Date.now() + 120000);
    let state = kv.get("state") || {};
    try {
      const outcome = await tick(state, async value => kv.put("state", value), this.env.GITHUB_TOKEN);
      state.lastOutcome = outcome;
      delete state.error;
      kv.put("state", state);
      console.log(JSON.stringify({ outcome, runUrl: state.runUrl }));
      return outcome;
    } catch (error) {
      state.error = error.message;
      kv.put("state", state);
      console.error(JSON.stringify({ error: error.message }));
      throw error;
    } finally { kv.delete("lease"); }
  }
  status() { return this.ctx.storage.kv.get("state") || { lastOutcome: "not-started" }; }
}
export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(env.WATCH.getByName("mazesofmenace-tc-leaderboard").check());
  },
  async fetch(request, env) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/status")
      return new Response("Not found", { status: 404 });
    return Response.json(await env.WATCH.getByName("mazesofmenace-tc-leaderboard").status(),
      { headers: { "Cache-Control": "no-store" } });
  }
};
