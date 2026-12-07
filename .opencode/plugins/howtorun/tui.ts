import { Plugin } from "@opencode/plugin/tui"

export default Plugin.define({
  id: "howtorun",
  setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "howtorun.show",
        title: "How to run",
        slash: { name: "howtorun" },
        run: () => context.ui.dialog.alert({
          title: "WhatsDash",
          message: `From the repository root:
bun install --frozen-lockfile
bun run build
bun run start

Open http://127.0.0.1:3000.
For the standard import workflow, install wacrawl:
brew install openclaw/tap/wacrawl

Docker: docker compose up --build
Development: bun run dev
Frontend changes require bun run build and a browser refresh.
See README.md for archive setup and optional configuration.`,
        }),
      }],
    }))
  },
})
