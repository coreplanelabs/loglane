import { defineEventHandler } from "h3";
// /api/* belongs to the api worker: the session, the management API and the telemetry query API.
export default defineEventHandler((event) => forwardToApi(event));
