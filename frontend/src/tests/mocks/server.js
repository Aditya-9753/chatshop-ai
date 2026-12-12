/**
 * MSW server setup for Node.js / Vitest environment.
 * Uses the Node integration (not the browser service worker).
 */
import { setupServer } from "msw/node";
import { handlers } from "./handlers";

export const server = setupServer(...handlers);
