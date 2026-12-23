import type { SmrtApi } from "./web/bridge.ts";

declare global {
  interface Window {
    smrt: SmrtApi;
  }
}
