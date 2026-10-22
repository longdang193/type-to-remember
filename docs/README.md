# Developer documentation

How Type to Remember is built.

- Design intent and specs: `../initial-details/` (source of truth).
- Layout: `src/core` pure logic (no `obsidian` imports), `src/modes` typing modes, `src/obsidian` vault and commands,
  `src/storage` files in the plugin folder, `src/views` UI.
- Testing in a real app: `npm run vault:create`, `npm run debug:launch`, then `npm run debug -- <command>`
  (`status`, `eval "<js>"`, `reload`, `console`, `screenshot`, `stop`). The scratch Obsidian uses its own profile and a
  copy of the test vault, never your real one.
- Each phase is planned, approved, built, tested and summarised before the next starts. Progress is in `../track/`.
