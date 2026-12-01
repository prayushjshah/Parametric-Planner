# Parametric Planner

A standalone web app, separate from PIVOT. It turns drawn floor plates into a rule-based parametric model. Two plates ship with it; pick one from the selector in the top bar:

<!-- demo-gif:start -->
<p align="center">
  <img src="docs/demo.gif" alt="Parametric Planner: dragging demising walls updates unit areas, the core re-plans for 8, 4 and 6 flats, then the plate selector switches to Plate 2" width="100%">
</p>
<!-- demo-gif:end -->

- **Plate 1** (`para_planner1.dxf`): an orthogonal plate with six flats round a central core.
- **Plate 3** (`para_planner3.dxf`): four apartments to a core, one per quadrant, each a ~240 m² 5BHK. The core has two stairs, three lifts and a lift lobby. It re-plans from 2 to 8 apartments (see *Shared lobbies*).
- **Plate 2** (`para_planner2.dxf`): a three-wing plate. There are six 3BHK flats, two per wing, round a central lift lobby with two angled stairs. Two of the wings are rotated about ±121° (see *Angled wings* below).

Each plate keeps its own autosave, and a plan or DXF made on one plate reopens on that plate. Nothing is generated from scratch: every room is the drawn room, and every edit moves real walls under constraints.

## Run

Open `index.html` directly in a browser (it uses no modules and has no build step), or serve the folder:

```
python tools/serve.py 8767        # or: npm start, or double-click START.bat on Windows
```

then open http://localhost:8767/.

**Deploy:** pushing to `main` publishes the app to GitHub Pages (`.github/workflows/pages.yml`; turn it on once under *Settings → Pages → Source: GitHub Actions*). Any other static host works too: copy the folder. It needs no server code. The only external request is Google Fonts, and the app falls back to system fonts without it. When you change a JS or CSS file, bump the `?v=` stamps in `index.html` so browsers fetch the new code.

**Test:** run `node tests/engine.test.js` (or `npm test`; CI runs it on every push). It needs Node 16 or later and has no dependencies, and it exits non-zero on failure. It checks:
- every free wall at both ends of its range
- exact area scaling for every unit, with the core untouched and wet rooms unchanged
- area conservation across a demising wall
- the BHK conversions (including the one that must fail)
- the file round-trip and rejection of malformed files
- number of flats: plate ranges (4–8, 3–6), re-plans to 4 / 8 / 3 flats with chosen BHK and area, and refusal of an impossible spec
- plate 2: the wings sit on the DXF linework; scaling, 2/4BHK and merge / split work in every wing; walls stop at other wings and the core; plan and DXF files keep the wings

## Using it

- **Inspector tabs:**
  - **Plan:** plate KPIs, unit mix, a drawn-vs-now table, global scaling and checks.
  - **Unit:** BHK, scaling, isolate, and a room table that marks new and merged rooms.
  - **Room:** name, type, and the walls with their ranges and offsets.
  - **Solver:** constraints, the type rules, the activity log, and import / export.
- **Canvas:**
  - Click a room to select it. Click a wall or a handle to select that wall.
  - Drag a free wall to move it. While dragging you see the clear dimension of every room it bounds (amber at the minimum) and live area deltas.
  - Double-click a unit to isolate it.
  - **Layers:** Ghost shows the drawn plan dashed, DXF shows the source linework, Graph shows adjacency.
- **Keyboard:**
  - <kbd>←→↑↓</kbd> nudge the selected wall. <kbd>Shift</kbd> moves ×10 and <kbd>Alt</kbd> moves 0.01 m. A burst of presses is one undo step.
  - <kbd>Tab</kbd> steps through the room's walls and <kbd>Esc</kbd> clears the selection one level at a time.
  - <kbd>Ctrl Z / Y</kbd> undo / redo, and <kbd>F I D H X G</kbd> toggle the views.
  - <kbd>?</kbd> lists everything.
- **Touch:** drag to pan, pinch to zoom.
- **Persistence:** edits autosave to this browser's localStorage, and the next visit offers "Start from drawing". *Export → Plan file* writes `*.plan.json` (format `parametric-planner` v1). It holds the cells, the as-drawn envelope references and the drawn areas, plus a unit and room summary for other tools. *Import* (or dropping the file on the plan) validates the file before loading, and the import can be undone. *Export → Image* saves a PNG of the current view.
- **Split a unit** (Unit tab → Split unit): pick 2–4 new units and set each one's bedrooms and area. A blank area takes an equal share of what is left. *Preview* draws the result over the dimmed plan, and *Split* applies it (undoable).
- **Merge units:** tick units in the Plan tab, Shift-click them on the plan, or use *Merge with a neighbour* in the Unit tab. Then set the bedrooms, the final area and a name. The units must share a demising wall.
- **DXF export** (*Export → Drawing (.dxf)*) writes ASCII R12, which AutoCAD, Rhino and ezdxf all read. It uses metres and the **same coordinates as the source drawing**, so it overlays `para_planner1.dxf` exactly. Layers:
  - `PP-WALL`: walls as double lines at their real thickness (exterior 230, demising 200, partition 115, core 300 mm, balcony parapet 150 mm), joined at corners and tees, with the door and window openings cut out
  - `PP-WALL-HATCH`: solid poche filling the walls and columns
  - `PP-WINDOW`: windows in the outside walls of living rooms, bedrooms, kitchens and toilets (wall faces and glass)
  - turned off by default, kept for re-import: `PP-WALL-AXIS` (wall centre-lines), `PP-ROOM` (one closed polyline per room cell) and `PP-ROOM-ID` (a tiny machine tag per cell, `PPROOM|unit|unit name|room|type|room name|fixed`)
  - `PP-LABEL`: room names and areas
  - `PP-DOOR` / `PP-ENTRANCE`: inferred door leaves and swings
  - `PP-COLUMN`, `PP-UNIT`: columns, and the unit name, type and area

  The full plan file is also embedded as `999 PPJSON:` comments.
- **DXF import** (*Import*, or drop the file on the plan) reads, in order:
  1. the embedded plan, giving an exact round-trip;
  2. if a CAD program dropped the comments on re-save, the `PP-ROOM` + `PP-ROOM-ID` layers, giving the plan rebuilt with the same units, rooms and areas;
  3. any other drawing, which loads as **reference linework** on the DXF layer. It is converted from millimetres if needed, kept in the plan's coordinates when it overlaps, or centred otherwise.

  Rooms are not recognised from raw linework, so a foreign drawing doesn't replace the editable plan; trace it in `js/seed.js`. The reader handles LINE, LWPOLYLINE, R12 POLYLINE, TEXT and MTEXT. Blocks (INSERT) must be exploded first, and binary DXF is refused.
- Every failed or rejected operation leaves the plan untouched and explains why in a toast and the activity log.

## Function (`js/function.js`)

Every flat is checked as a working home, live on every frame:

- **Doors** are inferred from shared walls of at least 0.9 m between rooms whose roles may connect. Public rooms (living, dining, foyer, passage) open to anything. Private chains stay private: bedroom → dress → toilet, and kitchen → utility → balcony.
- **Circulation** starts from the entrance: a foyer, passage or living room facing the corridor. Every room must be reachable, and a bedroom never only through another bedroom or the kitchen.
- **Programme:** exactly one entrance, living room and kitchen, plus at least one toilet.
- **Light:** living rooms and bedrooms need a window, on open air or a balcony.
- **Sizes:** each role has hard and soft limits. A bedroom is at least 2.4 m and 7.5 m² hard, and 2.7 m and 9 m² soft.

Errors make a flat "not working"; warnings are notes. The Flow layer (key <kbd>O</kbd>) draws the inferred doors with their swings, the entrance arrow and problem markers, and each flat's Function panel lists the issues.

**Organiser.** A search over room roles: re-type, swap, relocate the kitchen or living (with a role for the room it leaves), and fuse adjacent open rooms. It is scored by functional cost plus the bedroom target. At top level it also explores the six best opening moves, so it isn't stuck with a greedy first step. *Fix layout* runs it.

**Guarantees.**
- Scale, global scale, BHK change, split and merge never leave any flat worse. They are trimmed (each wall's travel is capped where it would close a door, block a window or shrink a room below its role) or refused, with the reason given.
- Manual edits (drag, nudge, re-type) may break a flat; a toast says so at once and offers *Fix layout*.

**Bedrooms** are carved as `[rest | bedroom]`, `[rest | passage | bedroom]` or with a 1 m side passage that both rooms open off. Each candidate is simulated and re-zoned, and is kept only if no flat gets worse. If no room is big enough, the solver first grows a room that could actually give a lit bedroom and a lit remainder.

**Growth.** The envelope tolerance is 3 m by default, adjustable to 6 m in the Solver tab. A façade line is pinned only by a column standing *in* it, not one in a balcony beside it. Where a whole wall can't move, its open stretch grows as a **bay** (≥ 0.9 m deep). A bay never sits against another flat and never costs a flat a check.

## Number of flats per floor (`js/units.js`)

*Plan → Number of flats* re-plans the whole floor for a different number of flats on the same core, for example 4 or 8 instead of 6 on plate 1.

- **Fewer flats.** The flats are grouped so that each group shares demising walls, and each group becomes one flat. Groupings that keep flats an even size, and mostly pairs, come first. The others are offered in a *Which flats merge* list.
- **More flats.** Flats that can be cut in two are split. A flat can be cut only if each part keeps its own corridor door and toilet; this is checked by simulating the cut.
- **Per flat:** set the bedrooms and area of every resulting flat, or leave them blank to keep the suggestion. A blank area on a cut flat takes what its twin leaves.
- **All or nothing.** If any flat would stop working, or can't reach its BHK, nothing is applied, and the reason is shown. Example: merged B + C on plate 1 can't take a 4th bedroom.
- **Limits per plate** (`limits` in the seed; kept in plan files):
  - `min`: below this the floor is inefficient. Plate 1 is 4, because fewer flats pushes merged flats past about 230 m² / 5BHK. Plate 2 is 3, one flat per wing. Plate 3 is 2, one apartment per side of the core.
  - `max`: the most flats the plate is planned for. Plate 1 is 8, plate 2 is 6 and plate 3 is 8.

**Shared lobbies.** On a plate where each flat has its own lobby off the core:
- **Cutting a flat in two** can hand that lobby to the core, so both halves open off it. This is how plate 3 goes from 4 to 8 apartments.
- **Merging flats** can take in a dead-end core lobby that only they use, as their private lobby. This is how plate 3 goes to 2 apartments: each side's lobby passage joins its two apartments.
- **Merging the halves again** gives a shared lobby back. Shared lobbies remember their flat in plan files.
  - The engine also caps the maximum at what can really be cut: on plate 1 only W and E can take a second corridor door, and on plate 2 each wing lobby meets only two flat entrances.
  - Counts outside the range appear struck through, with the reason.

## Unit split / merge (`js/units.js`)

**Split.** The engine searches straight cut lines along both axes. Candidates are every existing wall position inside the unit, plus the line that gives the exact area share.
- A room the line crosses is split only if it is dry and both pieces keep the type's minimum side. Otherwise it goes whole to one side, so the cut steps around it. Wet rooms are never cut.
- Each side must stay in one piece, touch the corridor (an entrance) and keep a toilet.
- Candidates are scored on the area error, the number of rooms cut, and missing kitchens.
- More than two units are made by cutting repeatedly: the first unit, then the rest, and so on.
- A unit without a kitchen gets one by re-typing its best dry room next to a wet room.
- Each unit is then brought to its BHK (bedroom split / merge) and to its area (façade and demising offsets).

The cut is chosen by simulating and re-zoning the best 12 candidates, and the result must pass the functional check.

**Merge.** The units must be connected through demising walls. The largest unit keeps its id, entrance and kitchen, and other kitchens become utilities. The organiser then makes it one flat: extra living rooms become dining or bedrooms, and extra foyers become passages or dining. The merged unit is then brought to the requested BHK and area. New units get their own colour, and both colour and origin are saved in the plan file.

## Film (`film/`)

A 1:55 walkthrough film, recorded from the real app, with captions burned in plus an `.srt`. The finished film is too large for the repo; it ships as a release asset (`Parametric_Planner.mp4`), and the scripts below rebuild it into `film/out/`. To rebuild it (with the planner served on :8767, and Python packages `edge-tts`, `imageio-ffmpeg` and `playwright`):

```
python -P film/tts.py        # narration (Microsoft neural voice en-US-AvaNeural) + word timings
python -P film/render.py     # frame-exact recording of film/stage.html in Edge (virtual clock, 2x supersampled)
python -P film/mix.py        # synthesised score, voice, sound design, captions -> film/out/
```

Edit the words in `film/script.json`, the choreography in the `direct()` section of `film/stage.html`, and review shots with `render.py --stills 12,40,…`.

## Files

| file | role |
|---|---|
| `tools/extract_dxf.py` | DXF → `data/underlay*.js`: reference linework (blocks exploded) plus RCC columns (small closed polylines on `WALL-03`). Plate 2: `python -P tools/extract_dxf.py para_planner2.dxf --origin 6544,-1250 --var PP_UNDERLAY2 --out data/underlay2.js --no-columns` |
| `js/seed.js` | Plate 1 traced on wall centre-lines in the same metre frame (origin = DXF 5967, −582). It has 6 units, 1 core, 80 cells and 78 rooms. A room is one or more rectangles ("cells"). |
| `js/seed3.js` | Plate 3 (origin = DXF 5986, −1208). The south-west apartment is traced on wall centrelines and mirrored to the other three; the north lobby rooms and the core are traced as drawn. It has 4 apartments, 1 core and 158 cells. |
| `js/seed2.js` | Plate 2 (origin = DXF 6544, −1250). One wing is traced in the block's own frame and placed three times through frames. It also holds the drawn central core (lobby, lifts, stairs). It has 6 units, 1 core and 105 cells. |
| `js/model.js` | Room-type rules (min / max side, min area, `grow`, `wet`, `fixed`), plan state, plan-file serialize / validate |
| `js/graph.js` | Spatial graph: walls, wall segments, room adjacency, column pins |
| `js/solver.js` | Wall ranges, area scaling, BHK split / merge, validation |
| `js/function.js` | Functional model (doors, circulation, light, programme, sizes) and the room-role organiser |
| `js/units.js` | Unit split (cut search) and merge, unit colours |
| `js/dxf.js` | DXF writer (R12) and reader (embedded plan → room layer → reference linework) |
| `js/viewport.js` | Canvas: level-of-detail labels, handles, dimension strings, wall drag, isolate, ghost, transitions, pan / zoom / pinch |
| `js/inspector.js` | Tabbed inspector (Plan / Unit / Room / Solver) |
| `js/app.js` | Operations, history, autosave, import / export, toasts, shortcuts |
| `tests/engine.test.js` | Engine regression suite |

## Solver

**Topology.** Each cell has four half-edges. Collinear half-edges that overlap are welded into one *wall* (union-find, 15 mm tolerance). A wall knows the cells on its negative side (their R/T edges) and its positive side (their L/B edges). Moving a wall rewrites that coordinate on every attached cell, so shared walls stay shared: no gap or overlap can open along them. Each wall is split into segments, and each segment is classed by what lies on its two sides:

- **exterior:** open air on one side
- **demising:** a different unit on each side
- **partition:** the same unit on both sides
- **core:** touches the core or the corridor
- **open:** the same room on both sides

The segments give the room adjacency graph (Graph toggle). The topology is rebuilt (re-welded) after every committed operation.

**Wall range.** Each wall gets an interval `[lo, hi]` from these constraints:

- Locked outright if it touches the core or corridor.
- Locked by a structural column embedded in the wall line. A column at the wall's end is a corner column and does not pin.
- Each attached cell must keep its type's minimum side, and its maximum side for toilets. The minimum is never stricter than the room as drawn.
- An open-air face may move at most the *envelope tolerance* past the drawn plate (default 1.5 m).
- A sweep test against every unattached cell, so nothing can be overrun.

The handles, the drag clamp, the numeric offsets and the solver all use this same interval.

**Area scaling (±m², ft² or %).**

- Eligible walls are offset by one common distance `d`, with `Σ rateᵢ·dᵢ = |ΔA|`. This is a rectilinear polygon offset.
- When a wall hits its range, it is clamped and the remaining area is spread over the others (water-filling).
- Tier 1 walls are the unit's open-air faces of living, bedroom, dining and study rooms. A balcony in front of such a face is carried out with it.
- Tier 2 walls are demising walls. Here the shift propagates into the neighbouring unit's dry rooms.
- Wet rooms, the core and column lines never move.
- A corner cell offset on two axes adds a `d²` term. A signed correction pass removes it, so the target is met to 0.001 m².

**Typology (BHK).**

- *Adding a bedroom* splits a living, dining, study or large bedroom cell. The new room is 10.5 m² with a side of at least 2.7 m. The new bedroom needs a window (open air or a balcony), and so does the habitable room that remains.
- Split candidates are scored on light, host preference, distance from the entry and closeness to the target area.
- If no cell fits, the solver first stretches the best host along its split axis. It pushes the facade or demising wall that can give the most room. Failing that, it offsets the whole unit, then retries.
- *Removing a bedroom* merges the smallest bedroom into its best-connected living, dining, study or bedroom neighbour. The wall goes and the room becomes open plan. If there is no such neighbour, the bedroom is re-tagged as a study.
- If an operation fails or would create an overlap, it is rolled back and the reason is logged.

## Angled wings (frames)

The editing engine works on axis-aligned rectangles. A plate with angled wings is handled with **frames**. Each wing is edited straight, in its own band of "layout" coordinates, and drawn in place with `world = to + R(rot) · (layout − at)` (`PP.toWorld` / `PP.toLayout` in `js/model.js`).

- Walls of different wings never weld, because the bands are far apart.
- What layout space can't see is checked in the world:
  - A wall's range stops where any attached room would run into another wing or the drawn core. The reason shown is "clash …".
  - Validation reports such overlaps like any other.
- The canvas draws each wing with its own transform. Labels stay upright, clicks and drags are mapped into the wing's axes, and the Room tab names walls by true compass direction (NE, SW, …).
- DXF export writes every wing in the source drawing's coordinates. The frames and the core go along as `PPFRAME` / `PPDECOR` tags, so the room-layer fallback rebuilds rotated wings too.
- Plate 2's three drawn columns sit only in the model-space wing, not in the block copies. They are kept as reference linework, not as wall pins, so all three wings behave alike.
- On plate 2 a single flat can't be split: each flat has one door to its wing lobby. A merged pair splits back fine. Merging works within a wing; flats in different wings share no wall.

## Reading of the drawing

The DXF has one wall layer and no text. The unit split and room names are therefore my reading of the plan. To change them, edit `js/seed.js`; each entry is `[type, name, [[x0, y0, x1, y1], …]]` in metres.

Several rooms were re-read on 2026-10-28, using functional evidence (doors, light):
- the W bedroom lobby and two 1.3–1.7 m strips are passages
- NW enters through a foyer at the lobby, with the kitchen behind it; its small pocket by the shaft is a duct
- NE's windowless "Bedroom 2" is its kitchen, so NE is a 1BHK

With these changes every drawn flat passes the functional check.

**Plate 2** has no text either. It is read as three identical wings, each with two mirrored 3BHKs (right flat = left flat mirrored, except the top of the living room). Each flat has:
- a foyer with a shoe niche at the lobby
- a kitchen with a duct and a common toilet off the bedroom lobby
- a dining area and a living room with a balcony
- Bedroom 1 with a toilet and dress, a smaller Bedroom 2, and a corner Bedroom 3 bay

Edit the `LEFT` / `DIFF` / `CORE` lists in `js/seed2.js` to change this reading.

**Plate 3** has no text either. It is read as four apartments to a core, one per quadrant (confirmed by the user).
- **The core:** two stairs and three lifts, with a lift lobby and a short lobby passage on each side.
- **Behind the shear walls, where no flat opens:** the band between the stairs is a fire passage, and the enclosed space north of the lifts is services.
- **Each apartment** is entered from its side's lobby passage through its own entrance lobby (the strip at x 15–18). Off that lobby are a store, a powder room and the kitchen block in the side recess: kitchen, utility, WC and dry balcony.
- **Day rooms:** a living room and a family / dining room, joined by a hall, with a bar / pantry.
- **Bedrooms:** a wing of three bedrooms with their own toilets (one also has a dress), plus two more bedrooms with their own toilets in the inner wing.
- The north apartments mirror the south ones, except the store and powder room by the lobby.

Edit `APT` / `NORTH` and the core list in `js/seed3.js` to change this.

Known limit: Unit B (S1) cannot take a second bedroom. Its only open façade is already used by the living room, a toilet and the bedroom.
