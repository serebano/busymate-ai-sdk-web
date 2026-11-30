import { createBusymateChat, type BusymateChatOptions, type BusymateChatWithFeatures, type FeaturesOptions } from "../src/index.js";
import { attach } from "../src/features.js";

/** What an integrator writes: one options object for the chat and for the features entry. */
export function make(options: BusymateChatOptions & FeaturesOptions): BusymateChatWithFeatures {
  return attach(createBusymateChat(options), options);
}
