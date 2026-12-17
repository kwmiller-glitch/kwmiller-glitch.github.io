import OBR from "./obr-sdk.js?v=2";

// A book button in the toolbar, for everyone. Clicking it opens the spell dictionary in a tall panel
// on the right-hand side of the screen; clicking it again, ✕ or Esc in the panel, or a click anywhere outside it closes it.
const ID = "spell-book", PANEL = ID + "/panel";
// The panel says "closed" as it goes away (✕, Esc or a click outside). Clicking the book itself counts as a click
// outside, so if the panel closed a moment ago that click was meant to close it: don't open it again.
let closedAt = 0, open = false;
new BroadcastChannel(ID).onmessage = (m) => { if (m.data === "closed") { closedAt = Date.now(); open = false; }
  else if (m.data && m.data.open) { m.target.postMessage({ opening: m.data.open }); openAt(m.data.open); } };          // a monster card asked to look a spell up
async function openAt(spell) { if (open) { await OBR.popover.close(PANEL); open = false; } closedAt = 0; await toggle(spell); }

async function toggle(spell) {
  if (Date.now() - closedAt < 600) return;
  if (open) { open = false; await OBR.popover.close(PANEL); return; }   // in case Owlbear doesn't count the toolbar as "outside"
  let vw = 1400, vh = 900;
  try { vw = await OBR.viewport.getWidth(); vh = await OBR.viewport.getHeight(); } catch (e) {}
  // On a phone-sized screen the panel takes the screen's width (centred), instead of half of it.
  const phone = vw < 700, width = phone ? vw - 16 : Math.round(Math.min(900, Math.max(560, vw * 0.5))), height = Math.max(420, vh - 110);
  await OBR.popover.open({
    id: PANEL, url: `/spell-book/spells.html?obr=1&v=10&mw=${width}&mh=${height}` + (spell ? "&spell=" + encodeURIComponent(spell) : ""), width, height,   // opens full size; the page then shrinks it to fit (if that fails, it stays usable)
    anchorReference: "POSITION", anchorPosition: phone ? { left: Math.round(vw / 2), top: 60 } : { left: vw - 76, top: 66 },
    anchorOrigin: { horizontal: phone ? "CENTER" : "RIGHT", vertical: "TOP" }, transformOrigin: { horizontal: phone ? "CENTER" : "RIGHT", vertical: "TOP" },
  });
  open = true;
}

// Everyone gets the book (GM and players); each person's My spells list is kept in their own browser.
OBR.onReady(async () => {
  OBR.tool.create({
    id: ID + "/button",
    icons: [{ icon: "/spell-book/icon.svg?v=2", label: "Spell Book" }],
    onClick: () => { toggle(); return false; },
  });
});
