import { authenticate } from "@google-cloud/local-auth";
import { google } from "googleapis";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, "..");

const CREDENTIALS_PATH = path.join(PROJECT_ROOT, "credentials.json");
const TOKEN_PATH = path.join(PROJECT_ROOT, "data", "token.json");

const SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/tasks",
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAuth = any;

async function loadSavedCredentials(): Promise<AnyAuth | null> {
  try {
    const content = await fs.readFile(TOKEN_PATH, "utf-8");
    const credentials = JSON.parse(content);
    return google.auth.fromJSON(credentials);
  } catch {
    return null;
  }
}

async function saveCredentials(client: AnyAuth): Promise<void> {
  const content = await fs.readFile(CREDENTIALS_PATH, "utf-8");
  const keys = JSON.parse(content);
  const key = keys.installed || keys.web;

  const payload = {
    type: "authorized_user",
    client_id: key.client_id,
    client_secret: key.client_secret,
    refresh_token: client.credentials?.refresh_token,
  };

  await fs.mkdir(path.dirname(TOKEN_PATH), { recursive: true });
  await fs.writeFile(TOKEN_PATH, JSON.stringify(payload, null, 2));
}

/**
 * Authorize with Google Calendar.
 * Loads saved token if available, otherwise runs interactive browser flow.
 */
export async function authorize(): Promise<AnyAuth> {
  const client = await loadSavedCredentials();
  if (client) {
    return client;
  }

  const newClient = await authenticate({
    scopes: SCOPES,
    keyfilePath: CREDENTIALS_PATH,
  });

  if (newClient.credentials) {
    await saveCredentials(newClient);
  }

  return newClient;
}
