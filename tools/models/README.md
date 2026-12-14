# Piece models (Blender)

`build_models.py` builds the low-poly 3D pieces in `apps/client/public/models/`
with plain `bpy` + `bmesh`: one function per model, flat colours, no textures.

| File | Piece | Size (w x h, scene units) | Triangles |
|---|---|---|---|
| `anatolia-outpost.glb` | Oba: round felt tent, dome roof, tunduk ring | 0.26 x 0.26 | 316 |
| `anatolia-keep.glb` | Kale: crenellated tower + curtain wall | 0.39 x 0.42 | 184 |
| `archipelago-outpost.glb` | Bungalow: hut on stilts, thatch roof | 0.25 x 0.27 | 96 |
| `archipelago-keep.glb` | Harbour city: lighthouse + two houses | 0.38 x 0.42 | 188 |
| `space-outpost.glb` | Habitat: glass dome on a metal-ringed base | 0.26 x 0.27 | 264 |
| `space-keep.glb` | Metropolis: three towers with glass tops | 0.37 x 0.42 | 380 |
| `space-dock.glb` | Space-station trade point: ring + docking arm | 0.48 x 0.91 long | 532 |
| `anatolia-ship.glb` | Galley: one square sail, four oars a side, curled stern post | 0.28 x 0.33, 0.47 long | 328 |
| `archipelago-ship.glb` | Outrigger canoe: float on two booms, triangular sail | 0.25 x 0.36, 0.44 long | 248 |
| `space-ship.glb` | Shuttle: delta wings, tail fin, glass canopy, three nozzles | 0.29 x 0.21, 0.43 long | 230 |
| `pirate-ship.glb` | Pirate (every theme): tarred hull, black sails, bone emblem | 0.28 x 0.40, 0.53 long | 276 |
| `gold-deco.glb` | Gold nuggets on two dark stones, for gold fields | 0.21 x 0.11 x 0.18 | 144 |
| `anatolia-knight.glb` | Sipahi warden: kaftan, pointed helmet, round shield, spear; level2 pennant, level3 helmet plume | 0.21 x 0.31 | 430 |
| `archipelago-knight.glb` | Island guardian: oval shield, leaf spear; level2 straw feathers, level3 tall feathers | 0.15 x 0.31 | 414 |
| `space-knight.glb` | Sentinel mech: glass visor, hex shield, lance; level2 antenna beacon, level3 halo | 0.17 x 0.30 | 392 |
| `wall.glb` | Sur: hexagonal ring wall, corner towers, gate at the front; the city stands inside | 0.55 x 0.11 | 526 |
| `metropolis-crown.glb` | Crown with five points and gold knobs, put on top of a city | 0.13 x 0.11 | 300 |
| `merchant.glb` | Neutral trader: sand robe, turban, pack, staff | 0.14 x 0.26 | 308 |
| `anatolia-barbarian.glb` | Raider galley: horned prow, rail shields, crimson sail with a dark eye | 0.34 x 0.46, 0.65 long | 422 |
| `archipelago-barbarian.glb` | Storm war canoe: twin hulls, deck house, crimson crab-claw sail | 0.32 x 0.47, 0.63 long | 338 |
| `space-barbarian.glb` | Meteor raider swarm: crystal-spiked rock craft, engine, two escort rocks | 0.38 x 0.24 x 0.29 | 124 |

Budgets (checked by `apps/client/src/board/models.test.ts`): at most 600 triangles
per piece (dock 1200, ships 500) and under 60 KB per file.

## Conventions the client relies on

- One root mesh node per file, no transform. Knights alone have two child mesh
  nodes, `level2` and `level3`, also untransformed: the level marks. Show neither
  for a basic knight, `level2` for a strong one, both for a mighty one. glTF +Y is up, the base stands on
  y = 0 and is centred on the origin; the door / front faces **+Z**.
- Ships (and the pirate) are centred on the origin, hull bottom on y = 0 (the
  waterline is the client's choice); the bow points **+Z**, the hull runs along Z.
  The canoe's bounds are centred, so its hull sits a little to -X of its float.
- The dock is centred on the origin too. Its docking arm ends at **-Z** (the
  shore end, a dark collar); the ring lies at **+Z** (out at sea / in space).
- Material names: `player` (the body; the client swaps it for the owner's
  colour), `accent` (the theme's light trim: pale gold, straw white, white
  metal), `dark` (doors, stilts, metal feet) and, on space pieces, `glass`
  (white, alpha 0.6, `alphaMode: BLEND`). The dock has no `player`.
- The pirate ship is one file for every theme with fixed colours: `hull`
  (tarred brown), `dark` (black sails, pennant) and `accent` (bone-white rail
  and sail emblem); no `player`. The gold deco has `gold` (nuggets) and `dark`
  (stones); the client may recolour `gold` (e.g. crystals in space).
- Wardens pieces: knights use `player`, `accent`, `dark` (+ `glass` in space). The
  wall and the metropolis crown are one file for every theme with `player`,
  `accent` (ivory stone / gold) and `dark`. The merchant is neutral: `cloth` (sand
  robe), `accent`, `dark`, no `player`. The barbarians (one per theme) have
  `hull`, `raider` (crimson), `accent` (bone) and `dark`, no `player`; like ships
  they are centred on the origin with the bow at **+Z**.
- Scale: a knight is about an outpost's height on a 0.16 base; the wall's inner
  edge (radius ~0.19) fits a keep standing at its centre; the crown is ~0.13 wide
  and is meant to sit on top of a keep (scale it to the keep's top).
- Materials are single-sided; undersides that sit on the ground are left open.

## Regenerating

From the repository root, with Blender 5.3 (older versions may need the
exporter option names in `GLTF_OPTIONS` adjusted):

```sh
blender -b --factory-startup --python-expr "exec(open('tools/models/build_models.py').read()); export_all('apps/client/public/models')"
```

The output is deterministic: running it again gives byte-identical files.
Then run `npm test`.

### With the Blender MCP tools

The MCP `exec` tool (guarded policy) cannot write files, so build there and
export with the `file` tool:

1. `session` action=launch (headless is fine).
2. `exec` with the full contents of `build_models.py`: it builds all 21
   objects at the origin and returns their triangle counts. Use `look`,
   `measure` action=check to inspect them. (`layout(True)` in the script
   spreads them in a row for viewing; put them back with `layout(False)`
   before exporting.)
3. For each theme (`anatolia`, `archipelago`, `space`, plus `pirate` for the
   pirate and the three barbarians, `gold`, `wall`, `metropolis` and `merchant`
   for those files; see `export_theme()`): `exec` the script's
   `activate_theme` definition followed by `activate_theme('<theme>')` (each
   `exec` starts with an empty namespace; this gives that theme's
   `accent.<theme>` / `dark.<theme>` materials the plain export names, and its
   knight's level marks the names `level2` / `level3`), then
   `file` action=export for each of its objects, `objects: ["<name>"]` (a knight:
   `["<theme>-knight", "level2", "level3"]`),
   `path: apps/client/public/models/<name>.glb`, and the `GLTF_OPTIONS` from
   the script as `options`.
4. Close the session.

## Editing a model

Each piece is one function (`anatolia_outpost()`, `space_dock()`, ...) built
from a few helpers on `Builder`: `lathe` (round parts from a radius/height
profile), `box`, `hip_roof` and `torus`; ships add `_hull` (a hull lofted
through cross-sections), `lathe_y` (round parts lying along Y), `prism`,
`beam`, `sheet` (double-sided sails) and `settle` (centre and ground a part). Coordinates are Blender's: Z up,
front -Y, metres. Keep the `player` parts dominant from above so the owner
stays recognisable at board size, and keep the light `accent` stripe near the
top.
