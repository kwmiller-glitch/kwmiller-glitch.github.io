// Shared bits for the THAC0 Helper extension.
export const ID = "thac0-helper";               // our own keys in Owlbear's storage
export const KEY = ID + "/settings";             // room setting: { on, thac0: {name: 18}, weapons: {name: [{n:"Long sword +1", b:1, s:true}]}, active: {name: index}, bless: {name: round cast, or true}, curse: {same as bless}, round: 0, turn: "" | "party" | "monsters" | "over", first: "party" | "monsters", hist: [undo copies] }
export const DICE = "rodeo.owlbear.dice/";       // where Owlbear's own Dice extension shares each player's roll

export function readSettings(meta) {
  const s = (meta && meta[KEY]) || {};
  const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
  return { on: !!s.on, thac0: obj(s.thac0), weapons: obj(s.weapons), active: obj(s.active), bless: obj(s.bless), curse: obj(s.curse),
           round: Number.isInteger(s.round) && s.round > 0 ? s.round : 0, turn: ["party", "monsters", "over"].includes(s.turn) ? s.turn : "",
           first: s.first === "party" || s.first === "monsters" ? s.first : "", hist: Array.isArray(s.hist) ? s.hist.slice(-10) : [], ids: obj(s.ids), sheet: obj(s.sheet) };
}

// The d20 result of a finished, visible roll made only of d20s (one d20, or two at advantage/disadvantage).
// Anything else (other dice mixed in, hidden rolls, rolls still tumbling) gives null.
export function d20Result(roll, values) {
  if (!roll || !values || roll.hidden) return null;
  const dies = []; let bonus = typeof roll.bonus === "number" ? roll.bonus : 0; let comb = roll.combination;
  const walk = (d) => {
    for (const x of d.dice || []) {
      if (x && typeof x.id === "string") dies.push(x);
      else if (x && Array.isArray(x.dice)) { if (typeof x.bonus === "number") bonus += x.bonus; if (x.combination && !comb) comb = x.combination; walk(x); }
    }
  };
  walk(roll);
  if (!dies.length || dies.some((d) => d.type !== "D20")) return null;
  const faces = dies.map((d) => values[d.id]);
  if (faces.some((v) => typeof v !== "number")) return null;
  let used;
  if (faces.length === 1) used = faces[0];
  else if (comb === "HIGHEST") used = Math.max(...faces);
  else if (comb === "LOWEST") used = Math.min(...faces);
  else return null; // several d20s added together is not an attack roll
  return { faces, used, bonus, total: used + bonus, comb: faces.length > 1 ? comb : null };
}

// One key per physical roll, so the same roll is never announced twice.
export function rollKey(playerId, roll) {
  const ids = []; const walk = (d) => (d.dice || []).forEach((x) => (x && typeof x.id === "string" ? ids.push(x.id) : x && walk(x)));
  walk(roll); return playerId + ":" + ids.join(",");
}

// AD&D 2nd Edition: the Armor Class hit is THAC0 minus the attack roll (die plus bonuses).
// The weapon the DM has picked for this player, if any.
export function activeWeapon(settings, name) {
  const list = settings.weapons[name] || [], i = settings.active[name];
  return Number.isInteger(i) && list[i] ? list[i] : null;
}
// Bless (PHB): +1 to attack rolls while it lasts. Its reverse, curse, cast by an enemy priest: −1 to attack rolls.
// The DM switches each on and off for each player; both at once cancel out.
// Dexterity's missile attack adjustment (PHB Table 2), added to weapons ticked Ranged on the sheet.
export const DEX_MISSILE = { 1: -6, 2: -4, 3: -3, 4: -2, 5: -1, 16: 1, 17: 2, 18: 2, 19: 3, 20: 3, 21: 4, 22: 4, 23: 4, 24: 5, 25: 5 };
export function describe(name, r, thac0, weapon, blessed, cursed) {
  // Weapon specialization (PHB): +1 to hit with that one weapon, ticked by the DM when adding it.
  const wb = weapon ? +weapon.b || 0 : 0, dx = weapon ? +weapon.d || 0 : 0, spec = weapon && weapon.s ? 1 : 0, bless = blessed ? 1 : 0, curse = cursed ? -1 : 0, total = r.total + wb + dx + spec + bless + curse;
  return { name, bless, curse, spec, dx, die: r.used, faces: r.faces, comb: r.comb, bonus: r.bonus, weapon: weapon ? weapon.n : "", wb, total, thac0, ac: thac0 - total,
           nat: r.used === 20 ? 20 : r.used === 1 ? 1 : 0, t: Date.now() };
}

const minus = (n) => (n < 0 ? "−" + Math.abs(n) : String(n));
// Just the Armor Class the roll reaches, not a verdict: the DM knows what was attacked and calls hit or miss.
// (Above AC 10 it still shows the number: AC 12 means it hits nothing unarmored.) A natural 1 misses outright;
// a natural 20 is a critical, and always hits (this table's rule).
export function acText(e) {
  if (e.nat === 1) return "misses";
  if (e.nat === 20) return "critical hit";
  return "AC " + minus(e.ac);
}
const sgn = (n) => (n > 0 ? " + " + n : " − " + Math.abs(n));
const advText = (e) => (e.comb === "HIGHEST" ? " (best of " + e.faces.join(", ") + ")" : e.comb === "LOWEST" ? " (worst of " + e.faces.join(", ") + ")" : "");
// Full breakdown, for the panel's list: "15 + 1 (sling) + 1 (specialized) + 1 (blessed)".
export function rollText(e) {
  const b = e.bonus ? sgn(e.bonus) : "";
  const w = e.weapon ? (e.wb ? sgn(e.wb) : "") + " (" + e.weapon + ")" : "";
  return e.die + advText(e) + b + w + (e.dx ? sgn(e.dx) + " (Dexterity)" : "") + (e.spec ? " + 1 (specialized)" : "") + (e.bless ? " + 1 (blessed)" : "") + (e.curse ? " − 1 (cursed)" : "");
}
// Short form, for the banner: one total bonus with the reasons after it: "15 + 3 (sling, spec, blessed)".
export function rollTextShort(e) {
  const add = (e.bonus || 0) + (e.wb || 0) + (e.dx || 0) + (e.spec || 0) + (e.bless || 0) + (e.curse || 0);
  const why = [e.weapon, e.dx ? "Dex" : "", e.spec ? "spec" : "", e.bless ? "blessed" : "", e.curse ? "cursed" : "", e.bonus ? "dice" + sgn(e.bonus).replace(/ /g, "") : ""].filter(Boolean);
  return e.die + advText(e) + (add ? sgn(add) : "") + (why.length ? " (" + why.join(", ") + ")" : "");
}
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const LOG_KEY = (roomId) => ID + "/log/" + roomId;

// Bless lasts 6 rounds (PHB). Cast during a round, it runs out when the 7th round starts.
export const BLESS_ROUNDS = 6;
export const blessLeft = (settings, name, k = "bless") => { const c = (settings[k] || {})[name]; return Number.isInteger(c) && settings.round ? c + BLESS_ROUNDS - settings.round : null; };
const SIDE = { party: "Party acts", monsters: "Monsters act" };
export const turnWords = (s) => SIDE[s.turn] || (s.turn === "over" ? "Round over" : "Roll initiative");
export const turnText = (s) => "Round " + s.round + " · " + turnWords(s);
export const other = (side) => (side === "party" ? "monsters" : "party");

// The round runs in one direction: roll initiative → winners act → the other side acts → round over → next round.
// Every step keeps a copy of how things were (the last 10), so ◀ can take back a slip exactly, Bless and Curse included.
const snap = (s) => { s.hist = [...(s.hist || []), { round: s.round, turn: s.turn, first: s.first, bless: Object.assign({}, s.bless), curse: Object.assign({}, s.curse) }].slice(-10); };
export function setFirst(s, side) { snap(s); s.first = side; s.turn = side; }
export function stepTurn(s) {                // the side acting now is done
  if (!s.turn || s.turn === "over") return;
  snap(s); s.turn = s.turn === s.first ? other(s.first) : "over";
}
export function nextRound(s) {
  snap(s); s.round += 1; s.turn = ""; s.first = "";
  for (const k of ["bless", "curse"]) { s[k] = s[k] || {};                 // curse lasts 6 rounds too (it's Bless reversed)
    for (const n in s[k]) { const c = s[k][n]; if (Number.isInteger(c) && s.round >= c + BLESS_ROUNDS) delete s[k][n]; } }
}
export function undo(s) {
  const h = s.hist && s.hist.pop();
  if (h) { s.round = h.round; s.turn = h.turn || ""; s.first = h.first || ""; s.bless = Object.assign({}, h.bless || {}); s.curse = Object.assign({}, h.curse || {}); }
  else if (s.round > 1) { s.round -= 1; s.turn = ""; s.first = ""; }
}
export const canUndo = (s) => (s.hist && s.hist.length > 0) || s.round > 1;

// Players are first recognised by their Owlbear name; after that the helper remembers their Owlbear player ID,
// so renaming themselves in Owlbear doesn't lose their THAC0, weapons or Bless. Returns the saved name.
export function canon(settings, player) {
  const n = settings.ids[player.id];
  return n && settings.thac0[n] !== undefined ? n : player.name;
}
// Link anyone present who matches a saved name and isn't linked yet. Returns true if anything changed.
export function linkPlayers(settings, players) {
  let changed = false;
  for (const p of players) {
    if (!p || !p.id || p.role === "GM") continue;
    const cur = settings.ids[p.id];
    if (cur && settings.thac0[cur] !== undefined) continue;
    if (settings.thac0[p.name] !== undefined) { settings.ids[p.id] = p.name; changed = true; }
  }
  return changed;
}

// ---------- Saving throws called from the Party Sheets panel ----------
// The DM clicks a save on a character's sheet; that character's next d20 is read as the save:
// it succeeds if the roll (plus any Dice +/- bonus) is at least the number on the sheet (PHB: "equal to or greater").
export const SAVE_KEY = "party-sheets/save";
export const SAVE_TTL = 3 * 60 * 1000;   // a called save waits up to 3 minutes for its roll
export function describeSave(name, r, sv) {
  return { kind: "save", t: Date.now(), name, die: r.used, faces: r.faces, comb: r.comb, bonus: r.bonus, total: r.total, need: sv.need, label: sv.label, ok: r.total >= sv.need };
}
export function saveText(e) {
  const b = e.bonus ? (e.bonus > 0 ? " + " + e.bonus : " − " + Math.abs(e.bonus)) : "";
  const adv = e.comb === "HIGHEST" ? " (best of " + e.faces.join(", ") + ")" : e.comb === "LOWEST" ? " (worst of " + e.faces.join(", ") + ")" : "";
  return "saves vs. " + e.label + ": rolled " + e.die + adv + b + " (needs " + e.need + ")";
}
// Does this Owlbear name belong to that character? Same name, or the same first word ("Aldric" / "Brother Aldric" also tried word by word).
export function sameCharacter(owlbearName, charName) {
  const a = String(owlbearName || "").trim().toLowerCase(), b = String(charName || "").trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  const wa = a.split(/\s+/), wb = b.split(/\s+/);
  return wa.some((w) => w.length > 2 && wb.includes(w));
}
