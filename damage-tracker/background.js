import OBR, { buildText } from "./obr-sdk.js?v=28";
import { ID, DMG, PC, LABEL, MAX, FX, FXL, AC, TH, STATS, NOTE } from "./shared.js?v=28";

// ▼ ▲ and Clear on the token menu, for the GM only, on tokens (the CHARACTER layer) not marked as PCs.
const notPC = { key: ["metadata", PC], value: true, operator: "!=" };
const onToken = { key: "layer", value: "CHARACTER" };
const damaged = { key: ["metadata", DMG], value: undefined, operator: "!=" };

function change(items, fn) {
  // PCs' tokens take the damage off their hit points on the sheet instead (see "PCs" below); monsters get the counter.
  const pcs = items.filter((t) => charFor(t)), rest = items.filter((t) => !charFor(t));
  const d = fn(0);                                          // +1 damage, −1 take back, 0 clear (clearing does nothing to PCs)
  if (d) pcs.forEach((t) => bumpHP(charFor(t), d, t.id));
  if (!rest.length) return Promise.resolve();
  return OBR.scene.items.updateItems(rest, (drafts) => {
    for (const d of drafts) { const n = fn(+d.metadata[DMG] || 0); if (n > 0) d.metadata[DMG] = n; else delete d.metadata[DMG]; }
  });
}

// The right-click menu: just the card now. (The damage tool, its Effects mode and the damage/HP menu items are retired:
// the card does all of it for the token it shows. Their code is kept below, unused, in case any of it is wanted back.)
function addMenu() {
  OBR.contextMenu.create({
    id: ID + "/card",
    icons: [{ icon: "/damage-tracker/card.svg", label: "Card (open or close)", filter: { roles: ["GM"], max: 1, every: [onToken] } }],
    // Opens the card, or closes it if it's open: this works even when the card's own page failed to load and has no ✕.
    onClick: (ctx) => { const t = ctx.items[0]; if (cardOpen) { OBR.popover.close(CARD); cardOpen = false; cardId = null; return; } if (t) showCard(t, true); },
  });  // Wipes one token's card clean (hit points, damage, AC, THAC0, every line, the note, spells cast, statuses), for reusing
  // a token as something else. Other tokens of its kind keep theirs. Owlbear's undo (Ctrl+Z) brings it back.
  OBR.contextMenu.create({
    id: ID + "/clear",
    icons: [{ icon: "/damage-tracker/card.svg", label: "Clear card", filter: { roles: ["GM"], max: 1, every: [onToken] } }],
    onClick: (ctx) => OBR.scene.items.updateItems(ctx.items.map((i) => i.id), (ds) => { for (const d of ds) {
      for (const k of [DMG, MAX, AC, TH, NOTE, FX, ID + "/cast"]) delete d.metadata[k];
      d.metadata[STATS] = {}; } }),            // an empty set of lines, so the kind's remembered lines don't come straight back
  });
}

// The damage tool (GM only). Pick it, then click a token: 1 damage per click; Shift + click takes one back.
// "Clear all damage" sits in the tool's own bar at the top while it's picked. Pick the hand tool to go back.
const TOOL = ID + "/tool", MODE = ID + "/hit", MODE_FX = ID + "/effects";
async function tokenOf(item) {
  if (!item) return null;
  if (item.layer === "CHARACTER") return item;
  if (item.attachedTo) { const [p] = await OBR.scene.items.getItems([item.attachedTo]); return p && p.layer === "CHARACTER" ? p : null; }
  return null;
}
function addTool() {
  // A ("attack") picks the tool from the keyboard, beside Owlbear's W for move and our E for effects.
  OBR.tool.create({ id: TOOL, icons: [{ icon: "/damage-tracker/icon.svg", label: "Damage (click a monster)", filter: { roles: ["GM"] } }], defaultMode: MODE, shortcut: "X" });
  OBR.tool.createMode({
    id: MODE,
    icons: [{ icon: "/damage-tracker/down.svg", label: "Damage (X) · Click: 1 damage · Shift + click: take one back · Alt + click: type a monster’s hit points", filter: { activeTools: [TOOL] } }],
    cursors: [{ cursor: "pointer", filter: { target: [onToken] } }, { cursor: "default" }],
    preventDrag: { target: [onToken] },
    // Counted on each press (not each click), so rapid clicking is never mistaken for a double-click and lost.
    onToolDown: async (context, event) => {
      const t = await tokenOf(event.target);
      if (!t) return;
      const c = charFor(t);
      // A monster with no hit points yet: the first click asks for them (a small box by the token), instead of counting
      // damage. Alt + click asks again any time. Press Esc in the box to skip, and later clicks just count damage.
      if (!c && (event.altKey || (!(+t.metadata[MAX] > 0) && !asked.has(t.id)))) { asked.add(t.id); openSetHP([t], null, event.pointerPosition); return; }
      if (!c) showCard(t);                                   // the card follows the monster being hit
      if (c) bumpHP(c, event.shiftKey ? -1 : 1, t.id);      // a PC: straight off their hit points on the sheet
      else bump(t.id, event.shiftKey ? -1 : 1);
      if (!event.shiftKey) wake(t);                         // a sleeper who takes damage wakes up
    },
    // A click on empty map (not a token) means you're done hitting things: switch back to the move tool.
    // The damage numbers stay on the tokens.
    onKeyDown: (context, event) => { if (/^[eE]$/.test(event.key)) OBR.tool.activateMode(TOOL, MODE_FX); },   // E: Effects mode
    onToolClick: async (context, event) => {
      if (!(await tokenOf(event.target))) await OBR.tool.activateTool("rodeo.owlbear.tool/move");
      return false;                       // don't select or move the token
    },
    onToolDoubleClick: () => false,
  });
  // Second mode: effects (Held, Asleep, Webbed, …) with a number of rounds, shown under the token to everyone.
  OBR.tool.createMode({
    id: MODE_FX,
    icons: [{ icon: "/damage-tracker/fx.svg", label: "Effects (E) · Click: add or end an effect · Shift + click: the same effect again · Alt + click: end all its effects", filter: { activeTools: [TOOL] } }],
    cursors: [{ cursor: "pointer", filter: { target: [onToken] } }, { cursor: "default" }],
    preventDrag: { target: [onToken] },
    onToolDown: async (context, event) => {
      const t = await tokenOf(event.target); if (!t) return;
      let last = null; try { last = JSON.parse(localStorage.getItem("dt-lastfx") || "null"); } catch (e) {}
      if (event.altKey) { endAllFx(t); return; }            // Alt + click: end every effect on this token
      if (event.shiftKey && last && last.n) addFx([t], last); else openFx(t, event.pointerPosition);
    },
    onToolClick: async (context, event) => { if (!(await tokenOf(event.target))) await OBR.tool.activateTool("rodeo.owlbear.tool/move"); return false; },
    onToolDoubleClick: () => false,
    shortcut: "E",                                          // E: Effects mode (while the damage tool is picked)
    onKeyDown: (context, event) => { if (/^[xX]$/.test(event.key)) OBR.tool.activateMode(TOOL, MODE); },   // X: back to Damage
  });
  OBR.tool.createAction({
    id: ID + "/clearall",
    icons: [{ icon: "/damage-tracker/clear.svg", label: "Clear all damage", filter: { activeTools: [TOOL] } }],
    onClick: async () => {
      pend.clear(); clearTimeout(flushT);
      const hurt = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" && +i.metadata[DMG] > 0);
      if (hurt.length) await change(hurt, () => 0);
    },
  });
}

// Rapid clicks: the number on screen changes at once, and the total is saved to the token a moment after
// the clicking stops (one save instead of one per click, which is what made it feel slow).
let pend = new Map(), inflight = new Map(), flushT = null;
const delta = (id) => (pend.get(id) || 0) + (inflight.get(id) || 0);
function bump(id, d) {
  pend.set(id, (pend.get(id) || 0) + d);
  sync();
  clearTimeout(flushT); flushT = setTimeout(flush, 350);
}
async function flush() {
  if (!pend.size) return;
  inflight = pend; pend = new Map();
  try {
    const items = await OBR.scene.items.getItems([...inflight.keys()]);
    await OBR.scene.items.updateItems(items, (ds) => {
      for (const d of ds) { const n = (+d.metadata[DMG] || 0) + (inflight.get(d.id) || 0); if (n > 0) d.metadata[DMG] = n; else delete d.metadata[DMG]; }
    });
  } catch (e) { console.warn("Damage Tracker:", e); }
  inflight = new Map(); sync();
}

// The "−7" labels under damaged tokens are local items: they exist on the GM's screen only.
let busy = false, again = false;
const SHOW_LABELS = false;
async function sync() {
  if (busy) { again = true; return; } busy = true;
  try {
    const dmgOf = (i) => Math.max(0, (+i.metadata[DMG] || 0) + delta(i.id));
    const maxOf = (i) => (Number.isInteger(i.metadata[MAX]) && i.metadata[MAX] > 0 ? i.metadata[MAX] : 0);
    const acOf = (i) => (Number.isInteger(i.metadata[AC]) ? i.metadata[AC] : null);
    // The labels over monsters are switched off now that the monster card shows all of this; any left on the map are removed.
    // (Set SHOW_LABELS to true to bring them back.)
    const tokens = !SHOW_LABELS ? [] : (await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" && (dmgOf(i) > 0 || maxOf(i) > 0 || acOf(i) !== null)));
    // With hit points rolled: "8/11", green above half, amber at half or below, red at 0 or less. Without: "−3" in red.
    // With an AC typed in, it goes first: "AC 5 · 8/11" (or just "AC 5" before any damage or hit points).
    const look = (t) => { const d = dmgOf(t), m = maxOf(t), ac = acOf(t), pre = ac === null ? "" : "AC " + ac;
      const w = !m ? (d ? { text: "−" + d, color: "#ff4a4a" } : { text: "", color: "#e8ecf4" })
        : { text: (m - d) + "/" + m, color: m - d <= 0 ? "#ff5a5a" : (m - d) * 2 <= m ? "#ffc94d" : "#8ff09a" };
      return { text: [pre, w.text].filter(Boolean).join(" · "), color: w.color }; };
    const labels = await OBR.scene.local.getItems((i) => i.metadata[LABEL] !== undefined);
    const want = new Map(tokens.map((t) => [t.id, look(t)]));
    const have = new Map(labels.map((l) => [l.metadata[LABEL], l]));
    // Labels from before AC was added are too narrow for "AC 5 · 8/11": replace them.
    const gone = labels.filter((l) => !want.has(l.metadata[LABEL]) || l.metadata[LABEL + "w"] !== 2).map((l) => l.id);
    for (const l of labels) if (gone.includes(l.id)) have.delete(l.metadata[LABEL]);
    if (gone.length) await OBR.scene.local.deleteItems(gone);
    const stale = labels.filter((l) => { const w = !gone.includes(l.id) && want.get(l.metadata[LABEL]); return w && (l.text.plainText !== w.text || (l.text.style || {}).fillColor !== w.color); });
    if (stale.length) await OBR.scene.local.updateItems(stale, (ds) => { for (const d of ds) { const w = want.get(d.metadata[LABEL]); d.text.plainText = w.text; if (d.text.style) d.text.style.fillColor = w.color; } });
    const add = []; let dpi = 150; try { dpi = await OBR.scene.grid.getDpi(); } catch (e) {}
    for (const t of tokens) {
      if (have.has(t.id)) continue;
      // Centred just above the token's grid square, like the PCs' hit points, drawn as part of the map
      // (so it keeps its size relative to the token at every zoom). Only on the GM's screen.
      const cell = dpi * Math.abs((t.scale && t.scale.y) || 1), fs = Math.max(8, Math.round(cell * 0.15)), w5 = Math.round(fs * 8), w = want.get(t.id);
      add.push(buildText().textType("PLAIN").plainText(w.text).width(w5).height(Math.round(fs * 1.4))
        .position({ x: t.position.x - w5 / 2, y: t.position.y - cell / 2 - fs * 0.85 }).textAlign("CENTER").textAlignVertical("TOP")
        .fontSize(fs).fontWeight(800).fillColor(w.color).strokeColor("#0b0d12").strokeWidth(Math.max(2, Math.round(fs * 0.16)))
        .attachedTo(t.id).layer("ATTACHMENT").locked(true).disableHit(true).visible(true)
        .metadata({ [LABEL]: t.id, [LABEL + "w"]: 2 }).build());
    }
    if (add.length) await OBR.scene.local.addItems(add);
  } catch (e) { console.warn("Damage Tracker:", e); }
  busy = false;
  if (again) { again = false; sync(); }
}

// A point on the map → where it is on screen. Owlbear's transformPoint goes map → screen (as its own
// initiative tracker uses it); the earlier versions had it the wrong way round.
async function toScreen(pt) {
  const p = await OBR.viewport.transformPoint(pt);
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

// ---------- effects on tokens (everyone sees them) ----------
// Stored on the token, so every screen draws the same tag under it: "Held 4 · Webbed". The GM's copy counts the
// rounds down each time the round pill moves on (and back up on ◀ undo), and removes an effect when it runs out.
const fxOf = (t) => (Array.isArray(t.metadata[FX]) ? t.metadata[FX] : []);
async function addFx(tokens, f) {
  await OBR.scene.items.updateItems(tokens, (ds) => { for (const d of ds) {
    const list = (Array.isArray(d.metadata[FX]) ? d.metadata[FX] : []).filter((x) => x.n.toLowerCase() !== f.n.toLowerCase());
    list.push({ n: f.n, left: Number.isInteger(f.left) && f.left > 0 ? f.left : null }); d.metadata[FX] = list; } });
}
// The box opens just to the right of where you clicked, its top a little above the click, so your eyes don't travel.
// Sleep (PHB): slapping or wounding a sleeper wakes them, so damage on a token removes "Asleep".
async function wake(t) {
  if (!fxOf(t).some((f) => /^asleep$/i.test(f.n))) return;
  await OBR.scene.items.updateItems([t], (ds) => { for (const d of ds) { const l = (d.metadata[FX] || []).filter((f) => !/^asleep$/i.test(f.n)); if (l.length) d.metadata[FX] = l; else delete d.metadata[FX]; } });
}
async function endAllFx(t) {
  if (!fxOf(t).length) return;
  await OBR.scene.items.updateItems([t], (ds) => { for (const d of ds) delete d.metadata[FX]; });
}
async function openFx(t, at) {
  let left = 600, top = 300;
  try { const p = await toScreen(at || t.position); left = p.x; top = p.y; } catch (e) {}
  OBR.popover.open({ id: ID + "/fx", url: "/damage-tracker/fx.html?v=28&id=" + t.id, width: 330, height: 190, anchorReference: "POSITION",
    anchorPosition: { left: left + 28, top: top - 30 }, anchorOrigin: { horizontal: "LEFT", vertical: "TOP" }, transformOrigin: { horizontal: "LEFT", vertical: "TOP" } });
}
let lastRound = null;
async function onRound(round) {
  if (lastRound === null || !round || !lastRound) { lastRound = round; return; }
  const step = round - lastRound; lastRound = round; if (!step) return;
  const tokens = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" && fxOf(i).some((f) => f.left !== null));
  if (!tokens.length) return;
  const ended = [];
  await OBR.scene.items.updateItems(tokens, (ds) => { for (const d of ds) {
    const keep = [];
    for (const f of d.metadata[FX]) { if (f.left === null) { keep.push(f); continue; } const left = f.left - step;
      if (left <= 0) ended.push(((d.text && d.text.plainText) || d.name || "Token") + ": " + f.n); else keep.push({ ...f, left }); }
    if (keep.length) d.metadata[FX] = keep; else delete d.metadata[FX]; } });
  if (ended.length) OBR.notification.show(ended.join(", ") + (ended.length > 1 ? " have" : " has") + " ended");
}
let fxBusy = false, fxAgain = false;
async function syncFx() {
  if (fxBusy) { fxAgain = true; return; } fxBusy = true;
  try {
    const tokens = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" && fxOf(i).length);
    const look = (t) => { const fx = fxOf(t); return { text: fx.map((f) => f.left === null ? f.n : f.left === 1 ? f.n + " (last round)" : f.n + " " + f.left).join(" · "),
      color: fx.some((f) => f.left === 1) ? "#ff8a80" : "#d9b8ff" }; };
    const want = new Map(tokens.map((t) => [t.id, look(t)]));
    const labels = await OBR.scene.local.getItems((i) => i.metadata[FXL] !== undefined);
    const have = new Map(labels.map((l) => [l.metadata[FXL], l]));
    const gone = labels.filter((l) => !want.has(l.metadata[FXL])).map((l) => l.id); if (gone.length) await OBR.scene.local.deleteItems(gone);
    const stale = labels.filter((l) => { const w = want.get(l.metadata[FXL]); return w && (l.text.plainText !== w.text || (l.text.style || {}).fillColor !== w.color); });
    if (stale.length) await OBR.scene.local.updateItems(stale, (ds) => { for (const d of ds) { const w = want.get(d.metadata[FXL]); d.text.plainText = w.text; if (d.text.style) d.text.style.fillColor = w.color; } });
    const add = []; let dpi = 150; try { dpi = await OBR.scene.grid.getDpi(); } catch (e) {}
    for (const t of tokens) {
      if (have.has(t.id)) continue;
      // Above the token, just over its hit points (Owlbear's name label underneath would cover it, as its size varies).
      const cell = dpi * Math.abs((t.scale && t.scale.y) || 1), fs = Math.max(8, Math.round(cell * 0.14)), hpFs = Math.max(8, Math.round(cell * 0.15));
      const w = want.get(t.id), wd = Math.round(cell * 3);
      add.push(buildText().textType("PLAIN").plainText(w.text).width(wd).height(Math.round(fs * 1.4))
        .position({ x: t.position.x - wd / 2, y: t.position.y - cell / 2 - hpFs * 0.85 - fs * 1.3 }).textAlign("CENTER").textAlignVertical("TOP")
        .fontSize(fs).fontWeight(700).fillColor(w.color).strokeColor("#0b0d12").strokeWidth(Math.max(2, Math.round(fs * 0.16)))
        .attachedTo(t.id).layer("ATTACHMENT").locked(true).disableHit(true).visible(true).metadata({ [FXL]: t.id }).build());
    }
    if (add.length) await OBR.scene.local.addItems(add);
  } catch (e) { console.warn("Damage Tracker effects:", e); }
  fxBusy = false; if (fxAgain) { fxAgain = false; syncFx(); }
}

// ---------- typing a monster's hit points ----------
const asked = new Set();
async function openSetHP(ms, elementId, at) {
  const url = "/damage-tracker/sethp.html?v=32&ids=" + ms.map((t) => t.id).join(",");
  if (elementId) return OBR.popover.open({ id: ID + "/sethp", url, width: 460, height: 56, anchorElementId: elementId,
    anchorOrigin: { horizontal: "CENTER", vertical: "BOTTOM" }, transformOrigin: { horizontal: "CENTER", vertical: "TOP" } });
  let left = 600, top = 300;                                  // next to the token on screen
  try { const p = await toScreen(at || ms[0].position); left = p.x; top = p.y; } catch (e) {}
  return OBR.popover.open({ id: ID + "/sethp", url, width: 460, height: 56, anchorReference: "POSITION", anchorPosition: { left: left + 28, top: top - 28 },
    anchorOrigin: { horizontal: "LEFT", vertical: "TOP" }, transformOrigin: { horizontal: "LEFT", vertical: "TOP" } });
}

// ---------- monsters' hit points from the dice tray ----------
// "Roll hit points" (token menu, GM only) on one or more selected monsters; then roll their hit dice in the dice tray.
// Each finished roll you make (every die added up, plus any +/- bonus) becomes the next selected monster's hit points,
// and any damage already on it is cleared. Waits 3 minutes. Hidden rolls can't be read, so roll them openly.
// ---------- the monster card: everything about one monster, on the GM's screen only ----------
// It opens at the right edge when a monster is selected (or hit with the damage tool), and follows each new one.
const CARD = ID + "/card", cardChan = new BroadcastChannel(ID + "/card");
let cardOpen = false, cardId = null;
cardChan.onmessage = (e) => { if (e.data && e.data.closed) { cardOpen = false; cardId = null; } };
async function showCard(t, force) {
  if (!t || t.layer !== "CHARACTER") return;       // PCs get a short version of their sheet; monsters the full card
  if (cardOpen) { if (cardId !== t.id) { cardId = t.id; cardChan.postMessage({ show: t.id }); } return; }
  cardOpen = true; cardId = t.id;
  let w = 1200; try { w = await OBR.viewport.getWidth(); } catch (e) {}
  await OBR.popover.open({ id: CARD, url: "/damage-tracker/card.html?v=57&id=" + encodeURIComponent(t.id), width: 310, height: 380,
    anchorReference: "POSITION", anchorPosition: { left: w - 70, top: 70 }, anchorOrigin: { horizontal: "RIGHT", vertical: "TOP" },
    transformOrigin: { horizontal: "RIGHT", vertical: "TOP" }, disableClickAway: true });
}
let lastSel = "";
// Clicking a token opens its card, but placing or moving a token (which selects it too) doesn't:
//  - a token just dropped onto the map never opens one;
//  - a click opens the card at once; if the token turns out to have been dragged, the card closes when it's dropped.
const seenIds = new Set(), bornAt = new Map(); let itemsLoaded = false, pendingOpen = null, openedFor = null;
const posKey = (t) => t && t.position ? Math.round(t.position.x) + "," + Math.round(t.position.y) : "";
function watchMoves(items) {
  const now = Date.now();
  for (const i of items) if (!seenIds.has(i.id)) { seenIds.add(i.id); if (itemsLoaded) bornAt.set(i.id, now); }
  itemsLoaded = true;
  if (openedFor && cardOpen && cardId === openedFor.id && now - openedFor.at < 5000) {
    const t = items.find((i) => i.id === openedFor.id);
    if (t && posKey(t) !== openedFor.pos) { openedFor = null; cardOpen = false; cardId = null; OBR.popover.close(CARD); }
  }
}
async function onSelect(sel) {
  const key = (sel || []).join(","); if (key === lastSel) return; lastSel = key;
  // Nothing selected (a click on empty map): the card closes. Several tokens: the card is left alone.
  if (!sel || !sel.length) { pendingOpen = null; if (cardOpen) { cardOpen = false; cardId = null; OBR.popover.close(CARD); } return; }
  if (sel.length !== 1) return;
  const [t] = await OBR.scene.items.getItems(sel); if (!t) return;
  if (cardOpen) { showCard(t); return; }                                   // an open card just follows the click
  // Just dropped onto the map (Owlbear selects it): no card, and it's let go of at once, so the very next click
  // on it is a fresh selection that opens its card (a click on a token that's already selected tells us nothing).
  if (Date.now() - (bornAt.get(t.id) || 0) < 2000) { bornAt.delete(t.id); lastSel = ""; try { await OBR.player.deselect([t.id]); } catch (e) {} return; }
  openedFor = { id: t.id, pos: posKey(t), at: Date.now() }; showCard(t);   // at once; closed again if it turns out to be a drag
}
const DICE = "rodeo.owlbear.dice/";
let rollQueue = [], rollAt = 0, seenRoll = "";
const rollKeyOf = (m) => { const r = m[DICE + "roll"]; if (!r) return ""; const ids = []; const walk = (d) => (d.dice || []).forEach((x) => (x && x.id ? ids.push(x.id) : x && walk(x))); walk(r); return ids.join(","); };
function rollTotal(m) {
  const r = m[DICE + "roll"], v = m[DICE + "rollValues"]; if (!r || !v || r.hidden) return null;
  let sum = typeof r.bonus === "number" ? r.bonus : 0, ok = true, n = 0;
  const walk = (d) => (d.dice || []).forEach((x) => { if (x && x.id) { const val = v[x.id]; if (typeof val !== "number") ok = false; else { sum += val; n++; } } else if (x) { if (typeof x.bonus === "number") sum += x.bonus; walk(x); } });
  walk(r); return ok && n ? sum : null;
}
async function armRoll(items) {
  const ms = items.filter((t) => !charFor(t)); if (!ms.length) return;
  rollQueue = ms.map((t) => t.id); rollAt = Date.now(); seenRoll = rollKeyOf(await OBR.player.getMetadata());
  OBR.notification.show(ms.length === 1 ? "Roll this monster’s hit dice in the dice tray." : `Roll hit dice ${ms.length} times in the dice tray, one roll per monster.`);
}
async function onMyRoll(meta) {
  if (!rollQueue.length || Date.now() - rollAt > 3 * 60 * 1000) { rollQueue = []; return; }
  const key = rollKeyOf(meta), total = rollTotal(meta);
  if (!key || key === seenRoll || total === null) return;   // not a new, finished, visible roll yet
  seenRoll = key; const id = rollQueue.shift();
  const [t] = await OBR.scene.items.getItems([id]); if (!t) return;
  await OBR.scene.items.updateItems([t], (ds) => { for (const d of ds) { d.metadata[MAX] = Math.max(1, total); delete d.metadata[DMG]; } });
  const name = (t.text && t.text.plainText) || t.name || "Monster";
  OBR.notification.show(`${name}: ${Math.max(1, total)} hit points` + (rollQueue.length ? ` · ${rollQueue.length} more to roll` : ""));
}

// ---------- PCs: damage comes off the hit points on their party tracker sheet ----------
// A token is a PC when its name matches a character in the party tracker (same name, or a shared word of 3+ letters),
// as in Party Sheets. Clicks are added up and saved to the sheet a moment after you stop, so rapid clicks all count;
// the HP number above the token (Party Sheets) and the tracker update from that. Shift + click heals 1.
let sheetChars = [];
const norm = (x) => String(x || "").trim().toLowerCase();
const sameName = (a, b) => { a = norm(a); b = norm(b); if (!a || !b) return false; if (a === b) return true; const wb = b.split(/\s+/); return a.split(/\s+/).some((w) => w.length > 2 && wb.includes(w)); };
const numOf = (v) => { const n = parseInt(String(v ?? "").replace(/[^\d-]/g, ""), 10); return isNaN(n) ? null : n; };
// Any character on the party sheets (even one with no hit points filled in yet) is a PC: the monster card never opens for them.
function isPC(t) {
  const name = (t.text && t.text.plainText) || t.name || "", all = sheetChars.filter((c) => !c.binned && c.name);
  return all.some((c) => norm(c.name) === norm(name) || sameName(name, c.name));
}
function charFor(t) {
  const name = (t.text && t.text.plainText) || t.name || "", live = sheetChars.filter((c) => !c.binned && !c.hidden && c.name && numOf(c.hpmax) !== null);
  return live.find((c) => norm(c.name) === norm(name)) || live.find((c) => sameName(name, c.name)) || null;
}
let hpPend = new Map(), hpT = null, sheetUpdate = null;
function bumpHP(c, d, tokenId) {
  hpPend.set(c.id, (hpPend.get(c.id) || 0) + d); clearTimeout(hpT); hpT = setTimeout(flushHP, 350);
  if (tokenId) showHP(c, tokenId);
}
// Change the HP number above the token (drawn by Party Sheets on this screen) at once, before the sheet is saved,
// so clicking feels instant; Party Sheets redraws it from the sheet a moment later with the same number.
async function showHP(c, tokenId) {
  const max = numOf(c.hpmax), hp = (numOf(c.hp) ?? max ?? 0) - (hpPend.get(c.id) || 0);
  const color = hp <= 0 ? "#ff5a5a" : max && hp * 2 <= max ? "#ffc94d" : "#8ff09a";
  try {
    const ls = await OBR.scene.local.getItems((i) => i.metadata["party-sheets/hp"] === tokenId);
    if (ls.length) await OBR.scene.local.updateItems(ls, (ds) => { for (const x of ds) { x.text.plainText = x.text.plainText.replace(/-?\d+\/\S*$/, hp + "/" + max); if (x.text.style) x.text.style.fillColor = color; } });
  } catch (e) {}
}
async function flushHP() {
  const p = hpPend; hpPend = new Map(); if (!sheetUpdate) return;
  for (const [id, dmg] of p) {
    const c = sheetChars.find((x) => x.id === id); if (!c || !dmg) continue;
    const now = numOf(c.hp) ?? numOf(c.hpmax) ?? 0;
    try { await sheetUpdate(id, { hp: String(now - dmg) }); } catch (e) { console.warn("Damage Tracker: couldn't save hit points", e); }
  }
}
let fbOn = false;
async function connectSheets() {
  if (fbOn) return;
  let party = null; try { party = JSON.parse(localStorage.getItem("ps-party") || "null"); } catch (e) {}
  const cfg = window.TRACKER_CONFIG; if (!party || !cfg) return;    // Party Sheets hasn't been given the party link here yet
  fbOn = true;
  try {
    const B = "https://www.gstatic.com/firebasejs/10.12.2/";
    const [{ initializeApp }, F] = await Promise.all([import(B + "firebase-app.js"), import(B + "firebase-firestore.js")]);
    const db = F.getFirestore(initializeApp(cfg.firebase, "damage-tracker"));
    sheetUpdate = (id, p) => F.updateDoc(F.doc(db, "parties", party, "characters", id), p);
    F.onSnapshot(F.collection(db, "parties", party, "characters"), (snap) => { sheetChars = snap.docs.map((d) => ({ id: d.id, ...d.data() })); }, () => { fbOn = false; });
  } catch (e) { fbOn = false; }
}
addEventListener("storage", (e) => { if (e.key === "ps-party") connectSheets(); });

OBR.onReady(async () => {
  addMenu();
  // Effects are drawn on everyone's screen, players included.
  let fxUnsub = null;
  const fxStart = () => { if (fxUnsub) fxUnsub(); fxUnsub = OBR.scene.items.onChange(() => syncFx()); syncFx(); };
  if (await OBR.scene.isReady()) fxStart();
  OBR.scene.onReadyChange((ready) => { if (ready) fxStart(); else if (fxUnsub) { fxUnsub(); fxUnsub = null; } });
  if ((await OBR.player.getRole()) !== "GM") return;      // players: nothing else to do
  // The GM's copy counts effects down as the round pill moves on.
  { const m = await OBR.room.getMetadata(); lastRound = ((m["thac0-helper/settings"] || {}).round) || 0; }
  OBR.room.onMetadataChange((m) => onRound(((m["thac0-helper/settings"] || {}).round) || 0));
  connectSheets();
  // Every time the damage tool is picked, it starts in Damage mode, even if it was left on Effects last time.
  OBR.player.onChange((p) => { onMyRoll(p.metadata || {}); onSelect(p.selection); });
  let unsub = null;
  const start = () => { if (unsub) unsub(); seenIds.clear(); bornAt.clear(); itemsLoaded = false; unsub = OBR.scene.items.onChange((items) => { watchMoves(items); sync(); });
    OBR.scene.items.getItems().then(watchMoves).catch(() => {}); sync(); };
  if (await OBR.scene.isReady()) start();
  OBR.scene.onReadyChange((ready) => { if (ready) start(); else if (unsub) { unsub(); unsub = null; } });
});
