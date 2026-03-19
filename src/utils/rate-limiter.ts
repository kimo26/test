import type { RateLimitConfig } from "../types/index.js";
import { logger } from "./logger.js";

interface DailyCounter {
  date: string;
  connections: number;
  messages: number;
  searches: number;
}

let counter: DailyCounter = {
  date: new Date().toISOString().split("T")[0],
  connections: 0,
  messages: 0,
  searches: 0,
};

function ensureToday() {
  const today = new Date().toISOString().split("T")[0];
  if (counter.date !== today) {
    counter = { date: today, connections: 0, messages: 0, searches: 0 };
  }
}

export function canSendConnection(config: RateLimitConfig): boolean {
  ensureToday();
  return counter.connections < config.maxConnectionsPerDay;
}

export function canSendMessage(config: RateLimitConfig): boolean {
  ensureToday();
  return counter.messages < config.maxMessagesPerDay;
}

export function canSearch(config: RateLimitConfig): boolean {
  ensureToday();
  return counter.searches < config.maxSearchesPerDay;
}

export function recordConnection() {
  ensureToday();
  counter.connections++;
  logger.info(`Daily connections: ${counter.connections}`);
}

export function recordMessage() {
  ensureToday();
  counter.messages++;
  logger.info(`Daily messages: ${counter.messages}`);
}

export function recordSearch() {
  ensureToday();
  counter.searches++;
  logger.info(`Daily searches: ${counter.searches}`);
}

export function getRemainingQuota(config: RateLimitConfig) {
  ensureToday();
  return {
    connections: config.maxConnectionsPerDay - counter.connections,
    messages: config.maxMessagesPerDay - counter.messages,
    searches: config.maxSearchesPerDay - counter.searches,
  };
}

/**
 * Human-like delay with jitter to avoid detection.
 */
export async function humanDelay(
  baseMs: number,
  jitterPercent: number = 30
): Promise<void> {
  const jitter = baseMs * (jitterPercent / 100);
  const delay = baseMs + (Math.random() * 2 - 1) * jitter;
  const actual = Math.max(500, Math.round(delay));
  logger.debug(`Waiting ${actual}ms`);
  return new Promise((resolve) => setTimeout(resolve, actual));
}
