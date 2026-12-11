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

Budgets (checked by `apps/client/src/board/models.test.ts`): at most 600 triangles
per piece (dock 1200) and under 60 KB per file.

## Conventions the client relies on

- One root mesh node per file, no transform. glTF +Y is up, the base stands on
  y = 0 and is centred on the origin; the door / front faces **+Z**.
- The dock is centred on the origin too. Its docking arm ends at **-Z** (the
  shore end, a dark collar); the ring lies at **+Z** (out at sea / in space).
- Material names: `player` (the body; the client swaps it for the owner's
  colour), `accent` (the theme's light trim: pale gold, straw white, white
  metal), `dark` (doors, stilts, metal feet) and, on space pieces, `glass`
  (white, alpha 0.6, `alphaMode: BLEND`). The dock has no `player`.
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
2. `exec` with the full contents of `build_models.py`: it builds all seven
   objects at the origin and returns their triangle counts. Use `look`,
   `measure` action=check to inspect them. (`layout(True)` in the script
   spreads them in a row for viewing; put them back with `layout(False)`
   before exporting.)
3. For each theme (`anatolia`, `archipelago`, `space`): `exec` the script's
   `activate_theme` definition followed by `activate_theme('<theme>')` (each
   `exec` starts with an empty namespace; this gives that theme's
   `accent.<theme>` / `dark.<theme>` materials the plain export names), then
   `file` action=export for each of its objects, `objects: ["<name>"]`,
   `path: apps/client/public/models/<name>.glb`, and the `GLTF_OPTIONS` from
   the script as `options`.
4. Close the session.

## Editing a model

Each piece is one function (`anatolia_outpost()`, `space_dock()`, ...) built
from a few helpers on `Builder`: `lathe` (round parts from a radius/height
profile), `box`, `hip_roof` and `torus`. Coordinates are Blender's: Z up,
front -Y, metres. Keep the `player` parts dominant from above so the owner
stays recognisable at board size, and keep the light `accent` stripe near the
top.
