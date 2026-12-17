// Damage Tracker: shared names.
export const ID = "damage-tracker";
export const DMG = ID + "/dmg";     // damage taken, stored on the token (a number; absent when none)
export const PC = ID + "/pc";
export const MAX = ID + "/max";    // a monster's hit points, set by rolling its hit dice in the dice tray       // true on tokens the GM marked as PCs: no arrows on those
export const TH = ID + "/thac0";  // a monster's THAC0, typed in the hit points box
export const AC = ID + "/ac";     // a monster's armour class, typed in the hit points box (a whole number, may be negative)
export const STATS = ID + "/stats"; // a monster kind's card lines (attacks, damage, movement, morale, saves, special), copied to every token of that kind
export const NOTE = ID + "/note";   // one token's own note on its card
// A token's kind is its name without a trailing number: "Orc 3" and "Orc" are both "orc".
export const kindName = (t) => String((t && ((t.text && t.text.plainText) || t.name)) || "").replace(/[\s#]*\d+\s*$/, "").trim();
export const kindKey = (t) => kindName(t).toLowerCase();
export const LABEL = ID + "/label"; // on the GM-only labels: which token the label belongs to
export const V = "1";
export const FX = ID + "/fx";      // effects on a token: [{ n: "Held", left: rounds remaining, or null = until removed }]
export const FXL = ID + "/fxlabel";
