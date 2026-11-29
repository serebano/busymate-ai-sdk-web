// Entry of `busymate-ai-web.openers.iife.js`: registers the lazy chunk for the script-tag build.
import { createFeatures } from "./features.js";

(globalThis as Record<string, unknown>).BusymateAIWebLazy = { createFeatures };
