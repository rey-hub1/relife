# Kanban workspace

- Shell: `public_html/kanban/index.html`; base styles in `assets/styles/style.css`, workspace refinements in `assets/styles/workspace.css`.
- `assets/scripts/workspace.js` owns search/priority view filters, the completion summary and the quick-create dialog. Filters stay in memory and never rewrite saved cards or order.
- New card and per-list Add card open the same dialog; project and list are explicit. Cancel writes nothing. Creation validates the destination/title before appending to `kanban_boards_v1`, then uses existing `saveState()`.
- `board-tabs.js` renders project navigation and invokes the overview; `board-view.js` and `all-projects-view.js` filter at render time with `kanbanMatches`.
- All projects includes Goal/Task entries through `external-tasks.js`; progress counts the full unfiltered view, while search results show visible/total.
- Normal cards retain original source indices so deletion/drag ordering remain correct under filtering. Card Enter/Space opens the editor; dragging and touch helpers retain existing data semantics.
- Card action menus use a manual native popover to avoid clipping inside scrollable columns. Existing details/click/keyboard handlers still close menus.
- All projects remains the default on each visit; returning focus refreshes external entries only when no editor/menu/draft is open.
- Mobile uses horizontally scrollable project tabs and list columns, with full-width creation actions. CSS uses existing dark/light and per-board background tokens.
- Bump changed asset query versions in Kanban HTML together. No Beads/Ghostex sync.
- Tests: `node --test tests/kanban-workspace.test.mjs`; browser-check search, quick-create/cancel, drag and mobile dialog. Remove only the temporary verification card, preserving user data.
