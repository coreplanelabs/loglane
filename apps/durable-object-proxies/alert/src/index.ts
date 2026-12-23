// Hosts the DurableAlert Durable Object class: the api and ingest workers bind
// to it by script name, so the class deploys on its own and is never public.
export default {
  async fetch(): Promise<Response> {
    return new Response("Not found", { status: 404 });
  },
};

export { DurableAlert } from "@loglane/durable-alerts";
