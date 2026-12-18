import { bindings, defineConfig, triggers } from "cf/config";

// Ardoise background Worker: Google Calendar two-way sync and web push reminders.
// Public values are inline; secrets are uploaded with `cf deploy --secrets-file` (never committed).
export default defineConfig({
  accountId: "84a39bac79010ed6458e396a4b052443",
  worker: {
    name: "ardoise-sync",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-01",
    workersDev: true,
    env: {
      STATE: bindings.kv(), // Google tokens and sync state, keyed by user id
      SUPABASE_URL: bindings.text("https://aonhmzowzbpzpnxpbgfg.supabase.co"),
      SUPABASE_ANON_KEY: bindings.text("sb_publishable_FYxH15SjSGZSmbwLJkIwsA_uExOowWn"),
      APP_ORIGINS: bindings.text("https://ardoise.benlafqih.com,https://quests.benlafqih.com,https://quest-task-manager.pages.dev,https://ardoise.quest-task-manager.pages.dev,http://127.0.0.1:8765,http://localhost:8765"),
      GOOGLE_CLIENT_ID: bindings.text(""),
      VAPID_PUBLIC: bindings.text("BAZiqrL4nBVMDTUptxOzDidgtQnPHkHyM2XyoCWeJfROV3njVek82qgkwrFFknX2Fo--Xjf-kbml_CTMxAOegP4"),
      VAPID_SUBJECT: bindings.text("https://ardoise.benlafqih.com"),
      WORKER_KEY: bindings.secret(), // proves the Worker to the Ardoise database functions
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      VAPID_PRIVATE_JWK: bindings.secret(),
      STATE_SIGNING_KEY: bindings.secret(), // signs the OAuth state parameter
    },
    triggers: [triggers.scheduled({ schedule: "* * * * *" })],
  },
});
