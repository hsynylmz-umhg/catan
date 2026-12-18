# Dock Trade Panel & Build Tiles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Build/Bank/Trade dialogs with a 4-row trade panel that opens from the hand cards and build tiles that wait in the dock, as in the approved prototype.

**Architecture:**
- The trade logic is pure and unit-tested. It lives in `hud/tradeDraft.ts` and works on an immutable `Draft`.
- The `Dock` holds the draft in `useState` and renders three new pieces: `TradeStrip` (the panel), tappable hand cards, and `BuildTiles`.
- The engine is untouched. The panel only sends the existing `offerTrade` and `bankTrade` actions.

**Tech Stack:** React 18, zustand, vitest, plain CSS (`styles.css`).

**Spec:** `docs/superpowers/specs/2026-12-18-trade-dock-design.md`. The visual reference is `docs/prototypes/el-takas-insa.html`; open it in a browser to see the target look and behaviour.

## Global Constraints

- No engine, protocol or rules changes. The bank rate always comes from `eng.bankRate(view, seat, good)`, and affordability always comes from `eng.canAfford(view, seat, item)` (`apps/client/src/engineSafe.ts`).
- Every new UI string goes into `apps/client/src/i18n.ts` twice: in `tr` (the Turkish block starting at line 3) and in `en` (`Record<Key,string>`, line 632).
- The goods are `RESOURCES` (5). In Wardens (`view.knights`) they are `[...RESOURCES, ...COMMODITIES]` (8). The Wardens hand count for a commodity is `view.knights.commodities[me.seat][c]`.
- The panel and the build tiles are interactive only while `myActions` is true (the same condition as today's Bank and Trade buttons in `Dock.tsx:463`).
- No new dependencies. `npm run typecheck` and `npm test` pass at the end of every task.

## Review Focus

1. **A wanted good is tapped in the give row (or the reverse).** It must be refused with a toast; the draft must never hold a good on both sides.
2. **A bank give that is not a whole multiple of the rate,** for example after switching from the Players tab. Switching the tab clears `give`, so this cannot happen. The bank button stays disabled until `credits === total want`.
3. **Several bank wants** (want {timber:1, grain:1}, give {fiber:2, ore:4} at rates fiber 2, ore 4). The panel must send exactly 2 `bankTrade` actions, each pairing one rate-chunk with one wanted card.
4. **The turn ends, a 7 is rolled, or the game pauses while the panel is open.** The panel must close, because the draft resets when `myActions` turns false.
5. **Typing in the chat box.** Digits, letters, Space and Enter must not trigger dock shortcuts.

Tests for 1–3 are in Task 1; 4 and 5 are checked in Task 4 and Task 5.

---

### Task 1: Pure trade-draft logic

**Files:**
- Create: `apps/client/src/hud/tradeDraft.ts`
- Test: `apps/client/src/hud/tradeDraft.test.ts`

**Interfaces:**
- Consumes: `Goods`, `emptyGoods`, `goodsTotal` from `../ui/common`; `COSTS`, `RESOURCES`, `Buyable`, `Resource`, `Commodity`, `ResourceBag` from `@kervan/shared`.
- Produces:
  ```ts
  export type Good = Resource | Commodity;
  export type TradeTab = 'players' | 'bank';
  export interface Draft { tab: TradeTab; want: Goods; give: Goods; fromBuild: Buyable | null }
  export type CountOf = (g: Good) => number;          // hand count, or bank rate
  export function newDraft(want?: Partial<Goods>, fromBuild?: Buyable | null): Draft; // tab 'players'
  export function addWant(d: Draft, g: Good): Draft | 'inGive';
  export function removeWant(d: Draft, g: Good): Draft;           // never below 0
  export function addGive(d: Draft, g: Good, have: CountOf, rate: CountOf): Draft | 'inWant' | 'none';
  export function removeGive(d: Draft, g: Good, rate: CountOf): Draft; // removes one step, never below 0
  export function setTab(d: Draft, tab: TradeTab): Draft;        // clears give
  export function credits(d: Draft, rate: CountOf): number;      // Σ floor(give[g] / rate(g))
  export function isReady(d: Draft, rate: CountOf): boolean;
  export function bankActions(d: Draft, rate: CountOf): { give: Good; want: Good }[];
  export function offerAction(d: Draft, knights: boolean): Action;  // Wardens: goods bags; otherwise resources only (engine rejects commodity keys)
  export function missingFor(bag: ResourceBag, item: Buyable): Partial<ResourceBag>; // COSTS[item][r] - bag[r] where > 0
  ```
  The "step" for `addGive`/`removeGive` is `rate(g)` on the bank tab and `1` on the players tab. `addGive` returns `'none'` when `give[g] + step > have(g)`.
  `isReady` has two cases:
  - Players: total want > 0 and total give > 0.
  - Bank: total want > 0, every `give[g] % rate(g) === 0`, and `credits === goodsTotal(want)`.

  `bankActions` lists one `{give, want}` per wanted card. It walks the goods order (`RESOURCES` then `COMMODITIES`), expanding give into rate-sized chunks and want into single cards, and pairs them in order. It returns `[]` when not ready.

- [ ] **Step 1: Write the failing tests** in `tradeDraft.test.ts` (vitest, same style as `apps/client/src/pending.test.ts`):

```ts
const rate = (g: Good) => (g === 'fiber' ? 2 : 4);
const have = (g: Good) => ({ timber: 2, stone: 3, grain: 1, fiber: 4, ore: 5 } as Record<string, number>)[g] ?? 0;

it('tapping the hand adds one want each time', () => {
  let d = newDraft({ timber: 1 });
  d = addWant(d, 'timber') as Draft;
  expect(d.want.timber).toBe(2);
  expect(removeWant(d, 'timber').want.timber).toBe(1);
});
it('a good cannot be on both sides', () => {
  const d = newDraft({ timber: 1 });
  expect(addGive(d, 'timber', have, rate)).toBe('inWant');
  const d2 = addGive(newDraft(), 'stone', have, rate) as Draft;
  expect(addWant(d2, 'stone')).toBe('inGive');
});
it('players give one at a time, capped by the hand', () => {
  let d = newDraft({ timber: 1 });
  d = addGive(d, 'grain', have, rate) as Draft;
  expect(d.give.grain).toBe(1);
  expect(addGive(d, 'grain', have, rate)).toBe('none');
  expect(isReady(d, rate)).toBe(true);
});
it('bank gives a whole rate chunk per tap and switching tab clears give', () => {
  let d = setTab(addGive(newDraft({ timber: 1 }), 'stone', have, rate) as Draft, 'bank');
  expect(d.give.stone).toBe(0);
  d = addGive(d, 'fiber', have, rate) as Draft;
  expect(d.give.fiber).toBe(2);
  expect(credits(d, rate)).toBe(1);
  expect(isReady(d, rate)).toBe(true);
  expect(removeGive(d, 'fiber', rate).give.fiber).toBe(0);
});
it('bank is not ready until credits match the wants', () => {
  const d = addGive(setTab(newDraft({ timber: 1, grain: 1 }), 'bank'), 'fiber', have, rate) as Draft;
  expect(isReady(d, rate)).toBe(false);
  expect(bankActions(d, rate)).toEqual([]);
});
it('several bank wants become one bankTrade per card', () => {
  let d = setTab(newDraft({ timber: 1, grain: 1 }), 'bank');
  d = addGive(d, 'fiber', have, rate) as Draft;
  d = addGive(d, 'ore', have, rate) as Draft;
  expect(bankActions(d, rate)).toEqual([
    { give: 'fiber', want: 'timber' },
    { give: 'ore', want: 'grain' },
  ]);
});
it('missingFor lists what a purchase still lacks', () => {
  expect(missingFor({ timber: 1, stone: 0, grain: 0, fiber: 0, ore: 0 }, 'road')).toEqual({ stone: 1 });
});
```

- [ ] **Step 2: Run them and watch them fail**
  Run: `npx vitest run apps/client/src/hud/tradeDraft.test.ts`
  Expected: FAIL (module not found).

- [ ] **Step 3: Implement `tradeDraft.ts`** with the signatures above. Every function returns a new object, never a mutated one.

- [ ] **Step 4: Run the tests again**
  Run: `npx vitest run apps/client/src/hud/tradeDraft.test.ts`
  Expected: all PASS (pure draft tests + an engine check per mode — classic, sea, knights — that the produced `bankTrade`/`offerTrade` actions are accepted).

- [ ] **Step 5: Commit**
  `git add apps/client/src/hud/tradeDraft.* && git commit -m "Trade draft: pure 4-row trade logic with bank rate chunks"`

---

### Task 2: Trade panel and tappable hand

**Files:**
- Create: `apps/client/src/hud/TradeStrip.tsx`
- Modify: `apps/client/src/hud/Dock.tsx` (`ResCard` at line 359, `Hand` at line 380, `Dock` at line 431)
- Modify: `apps/client/src/hud/Knights.tsx` (`CommodityRow`/`ComCard`: optional tap and badges, the same as `ResCard`)
- Modify: `apps/client/src/i18n.ts`, `apps/client/src/styles.css`

**Interfaces:**
- Consumes: everything Task 1 produces; `eng.bankRate`; `act` and `pushToast` from `useStore`.
- Produces:
  - `TradeStrip({ view, me, draft, setDraft }: { view: PlayerView; me: PublicPlayer; draft: Draft; setDraft: (d: Draft | null) => void })`.
  - In `Dock`, `const [draft, setDraft] = useState<Draft | null>(null)`, plus `tapHand(g: Good)`, which Task 4 also calls.
  - A `submitDraft()` helper inside `TradeStrip`. It is exported as `submitDraft(view, me, draft, act): boolean` so that Task 4's Enter key can reuse it.

Steps:

- [ ] **Step 1: Add the i18n keys** to both `tr` and `en`. Turkish values:
  - `'ts.players': 'Oyuncular'`
  - `'ts.bank': 'Banka'`
  - `'ts.rowPick': 'Vereceğini seç'`
  - `'ts.rowGive': 'Veriyorum'`
  - `'ts.rowWant': 'İstiyorum'`
  - `'ts.send': 'Herkese teklif et'`
  - `'ts.bankDo': 'Bankayla takas et'`
  - `'ts.credits': '{n} kart hakkı daha seç'`
  - `'ts.rateOk': 'Oran tamam'`
  - `'ts.overGive': 'Fazla verdin'`
  - `'ts.close': 'Takası kapat'`
  - `'ts.inGive': 'Bu kartı veriyorsun'`
  - `'ts.inWant': 'Bu kartı istiyorsun'`

  English values:
  - `'Players'`
  - `'Bank'`
  - `'Pick what you give'`
  - `'You give'`
  - `'You want'`
  - `'Offer to everyone'`
  - `'Trade with the bank'`
  - `'pick {n} more'`
  - `'Rate matched'`
  - `'Giving too much'`
  - `'Close trade'`
  - `'You are giving this card'`
  - `'You want this card'`

  Toast keys must be accepted by `pushToast({ kind: 'info', key })`; check its type in `store.ts`.

- [ ] **Step 2: Make the hand tappable.**
  - `ResCard` gets optional `onTap?: () => void`, `want?: number` and `give?: number`.
  - With `onTap` it renders as a `<button>` instead of the `div`, and keeps the same classes plus `tap`.
  - It shows a turquoise `+n` badge (`.rc-want`) for want and a coral `−n` badge (`.rc-give`) for give.
  - `Hand` takes `onTap?: (g: Good) => void` and `draft?: Draft | null`, and passes them through. `CommodityRow` does the same for the Wardens commodities.

- [ ] **Step 3: Wire the draft into `Dock`.**
  - `tapHand(g)` has three cases:
    - with no draft, it calls `setDraft(newDraft({ [g]: 1 }))`;
    - otherwise it calls `addWant`;
    - on `'inGive'`, it shows the toast `ts.inGive`.
  - Pass `onTap` only when `myActions && !mode`.
  - Add `useEffect(() => { if (!myActions) setDraft(null); }, [myActions])`.
  - Render `<TradeStrip>` while `draft && me && myActions`.
  - Mobile: the strip sits inside a wrapper with `position: relative` around `.hand`, absolutely positioned at `bottom: calc(100% + 8px)`.

- [ ] **Step 4: Build `TradeStrip`.** It has these rows, top to bottom:
  1. **Header:** the segmented tabs (reuse the `.seg` class from `Dock.tsx:599`), and a ✕ button with `aria-label={t('ts.close')}` that calls `setDraft(null)`.
  2. **Pick row (`ts.rowPick`):** every good with `have(g) > 0`. Each shows its remaining count (`have − give`), and the rate as `n:1` on the bank tab. A tap calls `addGive`; `'inWant'` shows the toast `ts.inWant`.
  3. **Give row:** goods with `give > 0`. A tap calls `removeGive`.
  4. **Want row:** goods with `want > 0`. A tap calls `removeWant`.
  5. **Footer:** a note and the primary button.
     - On the bank tab the note shows `ts.credits` with `n = goodsTotal(want) − credits`, or `ts.rateOk`, or `ts.overGive` when credits exceed the wants.
     - The button reads `ts.send` or `ts.bankDo` and is disabled unless `isReady`.

  `submitDraft` has two cases:
  - **Players:** call `act(offerAction(draft, !!view.knights))` (Task 1; it mirrors today's `TradeDialog` bag shaping).
  - **Bank:** call `act({ type: 'bankTrade', ...a })` for each entry of `bankActions`.

  After either one, call `setDraft(null)`.
  Use `GoodIcon` for the card faces. `have` is the resource or commodity count; `rate = (g) => eng.bankRate(view, me.seat, g)`.

- [ ] **Step 5: Add the CSS.**
  - `.trade-strip`: panel background `var(--panel)`, gold hairline, radius 14px, shadow.
  - Rows are flex with small cards of about 44px on mobile.
  - At ≥900px: `.dock { position: relative }` and `.trade-strip { position: absolute; left: 16px; bottom: calc(100% + 8px); width: 540px }`.

  Match the prototype's look.

- [ ] **Step 6: Run the checks.**
  Run: `npm run typecheck && npm test`
  Expected: PASS.

- [ ] **Step 7: Check it in the browser.**
  Start the `client-dev` preview and open `http://localhost:5173/?demo=1&variant=sea`, a real-engine demo.
  1. Roll until it is your action step.
  2. Tap Kereste twice: the want row shows 2.
  3. Tap it in the want row: it shows 1.
  4. Tap Taş in the pick row and send: the offer box appears and the panel closes.
  5. On the Bank tab, give one rate chunk for one want and press "Bankayla takas et": the hand updates.

  Check the console for errors. Check both the `mobile` preset and desktop.

- [ ] **Step 8: Commit**
  `git commit -am "Dock: 4-row trade panel opened from the hand cards"` (add `TradeStrip.tsx` first).

---

### Task 3: Build tiles, "Diğer", and the old dialogs removed

**Files:**
- Create: `apps/client/src/hud/BuildTiles.tsx`
- Modify: `apps/client/src/hud/Dock.tsx`. Remove the Build, Bank and Trade buttons (lines 552–570) and the `locked` block's disabled copies of them (lines 580–588). Render the tiles.
- Modify: `apps/client/src/hud/Dialogs.tsx`.
  - Delete `BankDialog` and `TradeDialog` (lines 330–442).
  - In `BuildDialog`, keep only the Wardens wall row and the sea move-ship row; delete the `rows` loop. Rename the sheet title to `t('bt.more')`.
  - Drop the imports that become unused.
- Modify: `apps/client/src/screens/Game.tsx:335-336`. Remove both dialog lines and their imports. Remove `'bank' | 'trade'` from `DialogName` in `Dock.tsx:12`.
- Modify: `apps/client/src/i18n.ts`, `apps/client/src/styles.css`

**Interfaces:**
- Consumes: `Draft`, `newDraft` and `missingFor` from Task 1; `addBag` from `./HandBar`; `eng.canAfford`, `eng.roadEdges`, `eng.shipEdges`, `eng.outpostVertices`, `eng.upgradeVertices`, `eng.shipsLeft`; `freeRoadsOf`.
- Produces:
  ```ts
  export type TileState = 'ready' | 'missing' | 'noPieces' | 'noSpot' | 'noDeck';
  export interface Tile { kind: Buyable; state: TileState; missing: Partial<ResourceBag>; free: boolean }
  export function buildTiles(view: PlayerView, me: PublicPlayer): Tile[];
  export function BuildTiles(props: { view: PlayerView; me: PublicPlayer; tiles: Tile[]; draft: Draft | null; onTap: (t: Tile) => void; onMore?: () => void }): JSX.Element;
  ```
  In `Dock`, `tapTile(tile)` is also used by Task 4.

Steps:

- [ ] **Step 1: Add the i18n keys** (tr / en):
  - `'bt.ready': 'Kurulabilir' / 'Ready'`
  - `'bt.buyable': 'Alınabilir' / 'Can buy'`
  - `'bt.withTrade': 'Takasla ✓' / 'With trade ✓'`
  - `'bt.more': 'Diğer' / 'More'`

  Reuse `build.noPieces`, `build.noSpot`, `build.free` and `need.missing` (`'eksik: {list}'` with `bagText(missing, names)` from `./logText`).

- [ ] **Step 2: Implement `buildTiles`.**
  - Order the tiles road, (ship when `view.sea`), outpost, keep, card. Leave the card tile out when `view.knights`.
  - Compute each tile's state with the same checks and the same order as today's `BuildDialog` (`Dialogs.tsx:84-87`):
    1. no pieces left → `noPieces`;
    2. `!(free || eng.canAfford(...))` → `missing`, with `missingFor(me.resources, kind)`;
    3. no spot → `noSpot`.
  - For the card tile, the checks are: `view.deckCount === 0` → `noDeck`, else afford → `ready`, else `missing`.
  - Free roads apply to road and ship (`freeRoadsOf(view, me.seat) > 0`).

- [ ] **Step 3: Implement `BuildTiles` and `tapTile` in `Dock`.** `tapTile` does one of five things:
  - `ready` + card → `act({ type: 'buyCard' })`;
  - `ready` + piece → `setDraft(null); setMode(kind)`;
  - `missing` with `draft?.fromBuild === kind` → `setDraft(null)`;
  - `missing` otherwise → `setDraft(newDraft(tile.missing, kind))`;
  - other states → nothing (the tile is `disabled`).

  Each tile shows the piece name (`names.piece(kind)`, or `names.decree` for the card), `CostView`, and its status line.
  While a draft is open, a `missing` tile whose cost is covered by `addBag(addBag(bag, draft.give, -1), draft.want)` shows `bt.withTrade`.
  Render the "Diğer" tile (`onMore`) only when `view.knights || view.sea`; it calls `open('build')`.
  Render the tiles only while `myActions && !mode`. `kn` keeps its Knight and Improve buttons in `.actions`.

- [ ] **Step 4: Lay out the dock.**
  - Mobile order: status, offers, tiles row, hand (with the strip over the tiles), commodities, actions.
  - At ≥900px, use the grid areas `"status status" "trade trade" "tiles act" "hand act"`. Update both media blocks, `styles.css:527` and `:545`.

- [ ] **Step 5: Run the checks.**
  Run: `npm run typecheck && npm test`
  Expected: PASS, with no reference left to `BankDialog` or `TradeDialog` (`grep -rn "BankDialog\|TradeDialog" apps/client/src` is empty).

- [ ] **Step 6: Check it in the browser.**
  - Classic demo `?demo=1`:
    1. The tiles show cost and status.
    2. An unaffordable Oba opens the panel with its missing cards in the want row.
    3. Tapping Oba again closes it.
    4. An affordable Yol highlights its spots on the board.
  - `?demo=1&variant=knights`: there is no Ferman tile, "Diğer" opens the wall sheet, and the commodity cards can be tapped.

  Test on the mobile preset and on desktop.

- [ ] **Step 7: Commit**
  `git commit -am "Dock: build tiles with missing cards; Bank/Trade dialogs removed"` (add `BuildTiles.tsx` first).

---

### Task 4: Keyboard shortcuts

**Files:**
- Modify: `apps/client/src/hud/Dock.tsx` (the `Dock` props and one `useEffect`)
- Modify: `apps/client/src/screens/Game.tsx:328` (pass `busy={dialog !== null || myDiscard > 0 || myGold > 0}`)

**Interfaces:**
- Consumes: `tapHand`, `tapTile`, `draft`, `setDraft` and `submitDraft` from Tasks 2–3.
- Produces: the new `Dock` prop `busy?: boolean`.

Steps:

- [ ] **Step 1: Add a `keydown` listener** on `window` in `Dock`. It is removed on cleanup.
  - It ignores the event when `busy`, when `e.target` is an `input`, `textarea` or `[contenteditable]`, or when `e.ctrlKey`, `e.metaKey` or `e.altKey` is held.
  - It uses `e.code`, so the keys work on any keyboard layout:

  | Key | Condition | Action |
  |---|---|---|
  | `Digit1`–`Digit5` | `myActions` | `tapHand(RESOURCES[i])` |
  | Shift + digit | a draft is open | `addGive` on that resource |
  | `KeyB` | a draft is open | toggle the tab |
  | `Enter` | the draft `isReady` | `submitDraft` |
  | `Escape` | — | `setDraft(null)`, or `setMode(null)` when a placement mode is active |
  | `KeyQ` / `KeyW` / `KeyE` / `KeyR` | the tile exists | `tapTile` for road / outpost / keep / card |
  | `Space` | `myRoll` | `act({ type: 'roll' })` |
  | `Space` | `myActions && !mode && !rush && !draft` | `endTurn()` |

  Call `e.preventDefault()` only when a shortcut fires.

- [ ] **Step 2: Run the checks.**
  Run: `npm run typecheck && npm test`
  Expected: PASS.

- [ ] **Step 3: Check it in the browser** with the desktop demo.
  1. Press `5` `5`, then `Shift+2`: want shows ore 2 and give shows stone 1.
  2. Press `Esc`: the panel closes.
  3. Focus the chat input and type "55 b": nothing happens in the dock.

- [ ] **Step 4: Commit**
  `git commit -am "Dock: keyboard shortcuts for trade and build"`

---

### Task 5: Whole-branch check

- [ ] **Step 1:** Run `npm run typecheck && npm test && npm run build`. Expected: all PASS.
- [ ] **Step 2: Run the browser pass.** Use the mobile preset (375×812) and desktop, on `?demo=1`, `?demo=1&variant=sea`, `?demo=1&variant=knights` and `?demo=1&variant=rush`. In each:
  - the panel opens from the hand;
  - the bank chunk is right;
  - the panel closes after sending;
  - the panel closes when the turn passes (end the turn with an open draft);
  - nothing overlaps on 375px;
  - there are no console errors.

  Take one screenshot of each layout as proof.
- [ ] **Step 3: Update docs and commit.** In `README.md`, replace any mention of the Build/Bank/Trade buttons with the new flow, then commit.
