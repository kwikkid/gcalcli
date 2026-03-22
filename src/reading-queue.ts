import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// --- Queue File Path ---

const __dirname = dirname(fileURLToPath(import.meta.url));
const QUEUE_PATH = resolve(__dirname, "..", "data", "reading-queue.json");

// --- Types ---

export interface Article {
  url: string;
  title: string;
  notes: string;
  addedAt: string; // ISO 8601
}

interface QueueData {
  articles: Article[];
}

// --- Helpers ---

function loadQueue(): QueueData {
  if (!existsSync(QUEUE_PATH)) {
    return { articles: [] };
  }
  const raw = readFileSync(QUEUE_PATH, "utf-8");
  return JSON.parse(raw) as QueueData;
}

function saveQueue(data: QueueData): void {
  const dir = dirname(QUEUE_PATH);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(QUEUE_PATH, JSON.stringify(data, null, 2), "utf-8");
}

// --- Public API ---

export function addArticle(url: string, title: string, notes: string): Article {
  const queue = loadQueue();
  const article: Article = {
    url,
    title: title || url,
    notes: notes || "",
    addedAt: new Date().toISOString(),
  };
  queue.articles.push(article);
  saveQueue(queue);
  return article;
}

export function listQueue(): Article[] {
  return loadQueue().articles;
}

export function removeArticle(url: string): boolean {
  const queue = loadQueue();
  const before = queue.articles.length;
  queue.articles = queue.articles.filter((a) => a.url !== url);
  if (queue.articles.length === before) return false;
  saveQueue(queue);
  return true;
}

export function clearQueue(): number {
  const queue = loadQueue();
  const count = queue.articles.length;
  saveQueue({ articles: [] });
  return count;
}
