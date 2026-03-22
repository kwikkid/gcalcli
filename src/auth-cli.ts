import { authorize } from "./auth.js";

/**
 * Standalone script for one-time OAuth setup.
 * Run this before registering the MCP server with Claude Code.
 *
 * Usage: npm run auth
 */
async function main() {
  console.log("Starting Google Calendar authentication...");
  console.log("A browser window will open for you to grant access.\n");

  try {
    await authorize();
    console.log("Authenticated successfully!");
    console.log("You can now use the MCP server with Claude Code.");
  } catch (error) {
    console.error("Authentication failed:", error instanceof Error ? error.message : error);
    console.error("\nMake sure credentials.json exists in the project root.");
    console.error("See README.md for setup instructions.");
    process.exit(1);
  }
}

main();
