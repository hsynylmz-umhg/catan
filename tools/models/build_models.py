"""Low-poly themed piece models for Kervan Yolu, built with plain bpy + bmesh.

Run the whole file inside Blender (Text Editor > Run Script, the Blender MCP
`exec` tool, or `blender -b --python tools/models/build_models.py`). It is safe
to run again: it replaces the objects it made before. It builds 21 objects
in the "KervanModels" collection, all standing on Z = 0 at the origin with the
front (door, bow) facing -Y, which the glTF exporter turns into +Y up / +Z front:

    anatolia-outpost     Oba: round felt tent, domed roof, tunduk ring on top
    anatolia-keep        Kale: one crenellated tower and a piece of curtain wall
    archipelago-outpost  Bungalow: hut on stilts under a steep thatch roof
    archipelago-keep     Harbour city: lighthouse and two houses on a quay
    space-outpost        Habitat: frosted glass dome on a metal-ringed base
    space-keep           Metropolis: three slim towers with glass tops
    space-dock           Space-station trade point: ring, hub and docking arm
    anatolia-ship        Small galley: one square sail, oars, curled stern post
    archipelago-ship     Outrigger canoe with a triangular sail
    space-ship           Shuttle: delta wings, tail fin, glass canopy, three nozzles
    pirate-ship          Dark-hulled raider: black sails with a bone-white emblem
    gold-deco            A cluster of gold nuggets and two dark stones
    anatolia-knight      Sipahi warden: kaftan, pointed helmet, round shield, spear
    archipelago-knight   Island guardian: wrap skirt, tall oval shield, leaf-bladed spear
    space-knight         Sentinel mech: glass visor, hexagonal shield, energy lance
    wall                 Hexagonal crenellated ring wall with corner towers (a city stands inside)
    metropolis-crown     Crown with five points and gold knobs, set on top of a city
    merchant             Neutral robed trader with a turban, a pack and a staff
    anatolia-barbarian   Raider galley: horned prow, rail shields, crimson sail with a dark eye
    archipelago-barbarian  Storm war canoe: twin hulls, deck house, crimson crab-claw sail
    space-barbarian      Meteor raider swarm: crystal-spiked rock craft and two escort rocks

Each knight has two child objects, "<name>.level2" and "<name>.level3": the level
marks the client toggles (strong shows level2, mighty level2 + level3). They are
exported with the plain names "level2" / "level3" (see activate_theme()).

Material names are a contract with the client: `player` (repainted with the
owner's colour at runtime), `accent` (the theme's light trim), `dark` and, on
space pieces, `glass`. The pirate ship (shared by every theme) has `hull`,
`accent` and `dark` but no `player`; the gold deco has `gold` and `dark`. The wall and
the crown are shared by every theme and use `player`, `accent`, `dark`; the merchant has
`cloth`, `accent`, `dark` and the barbarians `hull`, `raider`, `accent`, `dark` (no
`player`). Each theme has its own accent/dark colours, stored as
"accent.<theme>" / "dark.<theme>"; activate_theme() gives one theme's pair the
plain names just before that theme's pieces are exported.

Nothing here touches the disk; export_all() (normal Blender only) or the MCP
`file` export writes the .glb files. See tools/models/README.md.
"""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

COLLECTION = 'KervanModels'
MODELS = (
    'anatolia-outpost',
    'anatolia-keep',
    'archipelago-outpost',
    'archipelago-keep',
    'space-outpost',
    'space-keep',
    'space-dock',
    'anatolia-ship',
    'archipelago-ship',
    'space-ship',
    'pirate-ship',
    'gold-deco',
    'anatolia-knight',
    'archipelago-knight',
    'space-knight',
    'wall',
    'metropolis-crown',
    'merchant',
    'anatolia-barbarian',
    'archipelago-barbarian',
    'space-barbarian',
)
ROLE_ORDER = ('player', 'accent', 'dark', 'glass', 'hull', 'gold', 'cloth', 'raider')
FIXED_ROLES = ('player', 'glass', 'hull', 'gold', 'cloth', 'raider')  # one material for every theme
LEVELS = ('level2', 'level3')  # a knight's level marks: child objects the client shows or hides
SEG = 12  # segments of round parts
SMOOTH_ANGLE = 35.0  # edges flatter than this are shaded smooth

# key: (sRGB hex, metallic, roughness, alpha)
MATERIALS = {
    'player': ('#c8412f', 0.05, 0.55, 1.0),  # placeholder, the client paints the owner's colour
    'glass': ('#f2f6ff', 0.0, 0.12, 0.6),  # frosted white glass
    # Trims stay nearly non-metallic: the board has no environment map, so metals would turn dark,
    # and the light gold must stay apart from the mustard player colour (#d4a017).
    'accent.anatolia': ('#f0d27e', 0.15, 0.45, 1.0),  # pale gold
    'dark.anatolia': ('#1b1612', 0.0, 0.9, 1.0),
    'accent.archipelago': ('#f5e8c8', 0.0, 0.65, 1.0),  # straw white
    'dark.archipelago': ('#2a1c13', 0.0, 0.9, 1.0),
    'accent.space': ('#e4ecff', 0.1, 0.35, 1.0),  # white metal
    'dark.space': ('#1c2136', 0.2, 0.6, 1.0),
    # The pirate is one file for every theme: tarred hull, black sails, bone-white trim.
    'hull': ('#3a2a22', 0.0, 0.85, 1.0),
    'accent.pirate': ('#e6dcc2', 0.0, 0.6, 1.0),
    'dark.pirate': ('#151517', 0.0, 0.9, 1.0),
    # Gold deco: warm gold nuggets (kept mostly non-metallic, see above) on dark stones.
    'gold': ('#f2c232', 0.25, 0.35, 1.0),
    'dark.gold': ('#3b332c', 0.0, 0.9, 1.0),
    # Wardens pieces shared by every theme: the wall (owner colour, ivory stone trim), the metropolis
    # crown (owner colour, gold points), the neutral merchant and the barbarians' crimson.
    'accent.wall': ('#ece2c6', 0.0, 0.7, 1.0),
    'dark.wall': ('#1d1a18', 0.0, 0.9, 1.0),
    'accent.metropolis': ('#f0d27e', 0.15, 0.45, 1.0),
    'dark.metropolis': ('#1b1612', 0.0, 0.9, 1.0),
    'cloth': ('#c4a57c', 0.0, 0.8, 1.0),  # sand robe: no player colour
    'accent.merchant': ('#f3ead6', 0.0, 0.7, 1.0),
    'dark.merchant': ('#33251c', 0.0, 0.9, 1.0),
    'raider': ('#8c1c2c', 0.0, 0.7, 1.0),  # barbarian sails and glow, darker than the red player
}

# glTF exporter settings shared by export_all() and the README's MCP steps.
GLTF_OPTIONS = dict(
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_texcoords=False,
    export_normals=True,
    export_tangents=False,
    export_materials='EXPORT',
    export_vertex_color='NONE',
    export_all_vertex_colors=False,
    export_image_format='NONE',
    export_draco_mesh_compression_enable=False,
    export_animations=False,
    export_cameras=False,
    export_lights=False,
    export_extras=False,
)


# ---------------------------------------------------------------- materials
def _linear(hex_colour):
    out = []
    for i in (1, 3, 5):
        c = int(hex_colour[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


def _principled(m):
    if m.node_tree is None:
        m.use_nodes = True
    nt = m.node_tree
    p = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if p is None:
        nt.nodes.clear()
        p = nt.nodes.new('ShaderNodeBsdfPrincipled')
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        nt.links.new(p.outputs['BSDF'], out.inputs['Surface'])
    return p


def material(key):
    """The material stored under `key` (see MATERIALS), created or updated."""
    m = next((x for x in bpy.data.materials if x.get('kv_key') == key), None)
    if m is None:
        m = bpy.data.materials.new(key)
        m['kv_key'] = key
    colour, metallic, roughness, alpha = MATERIALS[key]
    rgb = _linear(colour)
    p = _principled(m)
    p.inputs['Base Color'].default_value = (*rgb, 1.0)
    p.inputs['Metallic'].default_value = metallic
    p.inputs['Roughness'].default_value = roughness
    p.inputs['Alpha'].default_value = alpha
    m.diffuse_color = (*rgb, alpha)
    m.metallic = metallic
    m.roughness = roughness
    m.use_backface_culling = True  # exported as doubleSided: false
    if alpha < 1.0:
        if hasattr(m, 'surface_render_method'):
            m.surface_render_method = 'BLENDED'
        if hasattr(m, 'blend_method'):
            m.blend_method = 'BLEND'
    return m


def activate_theme(theme=None):
    """Name `theme`'s materials plainly ('accent', 'dark') for export; None restores every key.

    The theme's knight level marks ("anatolia-knight.level2", ...) likewise become plain
    "level2" / "level3", the node names the client looks for.
    """
    for m in list(bpy.data.materials):
        key = m.get('kv_key')
        if key and m.name != key:
            m.name = key
    parts = [ob for ob in bpy.data.objects if ob.get('kv_part')]
    for ob in parts:
        full = f"{ob['kv_owner']}.{ob['kv_part']}"
        if ob.name != full:
            ob.name = full
    if theme:
        for role in ('accent', 'dark'):
            m = bpy.data.materials.get(f'{role}.{theme}')
            if m is not None:
                m.name = role
        for ob in parts:
            if ob['kv_owner'] == f'{theme}-knight':
                ob.name = ob['kv_part']


# ---------------------------------------------------------------- mesh builder
class Builder:
    """Collects the parts of one piece in a bmesh; faces carry their role as material index."""

    def __init__(self, theme):
        self.theme = theme
        self.bm = bmesh.new()

    def key(self, role):
        return role if role in FIXED_ROLES else f'{role}.{self.theme}'

    def v(self, x, y, z):
        return self.bm.verts.new((x, y, z))

    def face(self, verts, role):
        f = self.bm.faces.new(verts)
        f.material_index = ROLE_ORDER.index(role)
        return f

    def lathe(self, profile, roles, segs=SEG, at=(0.0, 0.0), cap_bottom=None, cap_top=None, phase=None):
        """Surface of revolution around a vertical axis at `at`.

        `profile` is a list of (radius, z) traced along the outer surface from bottom to
        top (radius 0 makes a pole); `roles` is one role, or one per band between points.
        cap_bottom / cap_top close the first / last ring with a face of that role. By
        default a face (not an edge) is centred on -Y, the front.
        """
        if isinstance(roles, str):
            roles = [roles] * (len(profile) - 1)
        if phase is None:
            phase = -math.pi / 2 - math.pi / segs
        cx, cy = at
        rings = []
        for r, z in profile:
            if r <= 1e-9:
                rings.append([self.v(cx, cy, z)])
            else:
                rings.append([
                    self.v(cx + r * math.cos(phase + 2 * math.pi * k / segs), cy + r * math.sin(phase + 2 * math.pi * k / segs), z)
                    for k in range(segs)
                ])
        for lo, hi, role in zip(rings, rings[1:], roles):
            for j in range(segs):
                k = (j + 1) % segs
                if len(lo) == 1 and len(hi) == 1:
                    continue
                if len(lo) == 1:
                    self.face([lo[0], hi[k], hi[j]], role)
                elif len(hi) == 1:
                    self.face([lo[j], lo[k], hi[0]], role)
                else:
                    self.face([lo[j], lo[k], hi[k], hi[j]], role)
        if cap_bottom and len(rings[0]) > 1:
            self.face(list(reversed(rings[0])), cap_bottom)
        if cap_top and len(rings[-1]) > 1:
            self.face(rings[-1], cap_top)

    def box(self, x0, x1, y0, y1, z0, z1, role, bottom=False):
        p = [self.v(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]

        def c(xi, yi, zi):
            return p[zi * 4 + yi * 2 + xi]

        self.face([c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)], role)  # top
        self.face([c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1)], role)  # front (-Y)
        self.face([c(1, 1, 0), c(0, 1, 0), c(0, 1, 1), c(1, 1, 1)], role)  # back
        self.face([c(0, 1, 0), c(0, 0, 0), c(0, 0, 1), c(0, 1, 1)], role)  # left (-X)
        self.face([c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1)], role)  # right
        if bottom:
            self.face([c(0, 0, 0), c(0, 1, 0), c(1, 1, 0), c(1, 0, 0)], role)

    def hip_roof(self, cx, cy, z, w, d, h, ridge, role='player', fascia=0.0, fascia_role='accent'):
        """Hip roof over a w x d eave at height z, ridge (along X) at z + h; optional fascia band below the eave."""
        x0, x1, y0, y1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2
        top = [self.v(x0, y0, z), self.v(x1, y0, z), self.v(x1, y1, z), self.v(x0, y1, z)]
        low = top
        if fascia > 0:
            low = [self.v(x0, y0, z - fascia), self.v(x1, y0, z - fascia), self.v(x1, y1, z - fascia), self.v(x0, y1, z - fascia)]
            for i in range(4):
                j = (i + 1) % 4
                self.face([low[i], low[j], top[j], top[i]], fascia_role)
        self.face(list(reversed(low)), role)  # soffit
        r0 = self.v(cx - ridge / 2, cy, z + h)
        r1 = self.v(cx + ridge / 2, cy, z + h) if ridge > 0 else r0
        self.face([top[0], top[1], r1, r0] if ridge > 0 else [top[0], top[1], r0], role)
        self.face([top[1], top[2], r1], role)
        self.face([top[2], top[3], r0, r1] if ridge > 0 else [top[2], top[3], r0], role)
        self.face([top[3], top[0], r0], role)

    def torus(self, at, z, radius, tube, role, segs=16, minor=6):
        cx, cy = at
        rows = []
        for i in range(segs):
            a = 2 * math.pi * i / segs
            rows.append([
                self.v(cx + (radius + tube * math.cos(2 * math.pi * j / minor)) * math.cos(a),
                       cy + (radius + tube * math.cos(2 * math.pi * j / minor)) * math.sin(a),
                       z + tube * math.sin(2 * math.pi * j / minor))
                for j in range(minor)
            ])
        for i in range(segs):
            n = (i + 1) % segs
            for j in range(minor):
                k = (j + 1) % minor
                self.face([rows[i][j], rows[n][j], rows[n][k], rows[i][k]], role)

    def face_out(self, verts, role, out):
        """A face whose normal points along `out` (flipped if needed); repeated vertices are dropped."""
        uniq = []
        for v in verts:
            if v not in uniq:
                uniq.append(v)
        if len(uniq) < 3:
            return None
        f = self.face(uniq, role)
        f.normal_update()
        if f.normal.dot(out) < 0:
            f.normal_flip()
        return f

    def convex(self, coords, faces, role):
        """A small convex solid from corner coordinates and index faces, every face turned away from its centre."""
        vs = [self.v(*c) for c in coords]
        mid = sum((v.co for v in vs), vs[0].co * 0) / len(vs)
        for idx in faces:
            fc = sum((vs[i].co for i in idx), vs[0].co * 0) / len(idx)
            self.face_out([vs[i] for i in idx], role, fc - mid)

    def beam(self, p0, p1, w, h, role):
        """Box of width w and height h from p0 to p1 (spars, oars, booms)."""
        a, c = Vector(p0), Vector(p1)
        d = (c - a).normalized()
        side = d.cross(Vector((0, 0, 1)))
        if side.length < 1e-6:
            side = Vector((1, 0, 0))
        side.normalize()
        up = side.cross(d).normalized()
        coords = [tuple(e + side * sx * w / 2 + up * sz * h / 2) for e in (a, c) for sx in (-1, 1) for sz in (-1, 1)]
        self.convex(coords, [(0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)], role)

    def prism(self, poly, t0, t1, role, axis='z'):
        """Polygon (counter-clockwise, may be concave) extruded from t0 to t1: axis 'z' takes poly in (x, y), 'x' in (y, z)."""
        def p(u, w, t):
            return self.v(u, w, t) if axis == 'z' else self.v(t, u, w)
        lo = [p(u, w, t0) for u, w in poly]
        hi = [p(u, w, t1) for u, w in poly]
        self.face(hi, role)
        self.face(list(reversed(lo)), role)
        for i in range(len(poly)):
            j = (i + 1) % len(poly)
            self.face([lo[i], lo[j], hi[j], hi[i]], role)

    def lathe_y(self, profile, roles, segs=8, cx=0.0, cz=0.0, cap_start=None, cap_end=None):
        """Surface of revolution lying along Y: profile is (radius, y) from one end to the other."""
        if isinstance(roles, str):
            roles = [roles] * (len(profile) - 1)
        rings = []
        for r, y in profile:
            if r <= 1e-9:
                rings.append([self.v(cx, y, cz)] * segs)
            else:
                rings.append([self.v(cx + r * math.sin(2 * math.pi * k / segs), y, cz - r * math.cos(2 * math.pi * k / segs)) for k in range(segs)])
        for lo, hi, role in zip(rings, rings[1:], roles):
            for j in range(segs):
                k = (j + 1) % segs
                quad = [lo[j], lo[k], hi[k], hi[j]]
                mid = sum((v.co for v in quad), Vector()) / 4
                self.face_out(quad, role, Vector((mid.x - cx, 0.0, mid.z - cz)))
        sign = 1 if profile[-1][1] > profile[0][1] else -1
        if cap_start and profile[0][0] > 1e-9:
            self.face_out(rings[0], cap_start, Vector((0, -sign, 0)))
        if cap_end and profile[-1][0] > 1e-9:
            self.face_out(rings[-1], cap_end, Vector((0, sign, 0)))

    def sheet(self, grid, role, front, gap=0.003):
        """A sail: a grid of rows of points, built twice back to back so both sides show (materials are single-sided)."""
        f = Vector(front).normalized()
        for side in (1, -1):
            made = {}

            def at(c):
                key = tuple(round(x, 6) for x in c)
                if key not in made:
                    made[key] = self.v(*(Vector(c) + f * (gap / 2) * side))
                return made[key]

            rows = [[at(c) for c in row] for row in grid]
            for r0, r1 in zip(rows, rows[1:]):
                for i in range(len(r0) - 1):
                    self.face_out([r0[i], r0[i + 1], r1[i + 1], r1[i]], role, f * side)

    def shift(self, dx=0.0, dy=0.0, dz=0.0):
        bmesh.ops.translate(self.bm, vec=(dx, dy, dz), verts=self.bm.verts)

    def settle(self):
        """Centre the part on X / Y and stand its lowest point on Z = 0."""
        xs = [v.co.x for v in self.bm.verts]
        ys = [v.co.y for v in self.bm.verts]
        self.shift(-(min(xs) + max(xs)) / 2, -(min(ys) + max(ys)) / 2, -min(v.co.z for v in self.bm.verts))

    def finish(self, name):
        bm = self.bm
        bm.normal_update()  # face normals are needed for the angle test below
        for f in bm.faces:
            f.smooth = True
        for e in bm.edges:
            e.smooth = len(e.link_faces) == 2 and e.calc_face_angle(math.pi) < math.radians(SMOOTH_ANGLE)
        used = sorted({f.material_index for f in bm.faces})
        remap = {old: new for new, old in enumerate(used)}
        for f in bm.faces:
            f.material_index = remap[f.material_index]
        old = bpy.data.objects.get(name)
        if old is not None:
            bpy.data.objects.remove(old)
        old_mesh = bpy.data.meshes.get(name)
        if old_mesh is not None:
            bpy.data.meshes.remove(old_mesh)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for i in used:
            me.materials.append(material(self.key(ROLE_ORDER[i])))
        ob = bpy.data.objects.new(name, me)
        _collection().objects.link(ob)
        return ob


def _collection():
    col = bpy.data.collections.get(COLLECTION)
    if col is None:
        col = bpy.data.collections.new(COLLECTION)
    if col.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(col)
    return col


# ---------------------------------------------------------------- Anatolia
def anatolia_outpost():
    """Oba: round felt tent (~0.27 x 0.26): patterned top band, dome roof, gold tunduk ring."""
    b = Builder('anatolia')
    b.lathe([(0.118, 0.0), (0.118, 0.066), (0.118, 0.1)], ['player', 'accent'])  # felt wall + band
    b.lathe(  # dome roof with a small eave
        [(0.118, 0.098), (0.137, 0.093), (0.135, 0.11), (0.122, 0.152), (0.1, 0.194), (0.07, 0.227), (0.046, 0.243)],
        'player',
    )
    b.lathe([(0.054, 0.236), (0.054, 0.258), (0.034, 0.258), (0.034, 0.25)], 'accent')  # tunduk ring
    b.lathe([(0.035, 0.25), (0.0, 0.25)], 'dark')  # smoke hole
    b.box(-0.036, 0.036, -0.005, 0.005, 0.249, 0.257, 'accent')  # tunduk cross bars
    b.box(-0.005, 0.005, -0.036, 0.036, 0.249, 0.257, 'accent')
    b.box(-0.036, 0.036, -0.12, -0.108, 0.0, 0.078, 'accent')  # door frame
    b.box(-0.027, 0.027, -0.125, -0.112, 0.0, 0.068, 'dark')  # door
    return b.finish('anatolia-outpost')


def _merlon_ring(b, x0, x1, y0, y1, z0, h, size, depth):
    """Merlons on the corners and side middles of a rectangular parapet top."""
    xm, ym = (x0 + x1) / 2, (y0 + y1) / 2
    s = size / 2
    for x in (x0, xm, x1):
        for y in (y0, ym, y1):
            if x == xm and y == ym:
                continue
            bx0 = x0 if x == x0 else (x1 - size if x == x1 else xm - s)
            by0 = y0 if y == y0 else (y1 - size if y == y1 else ym - s)
            bx1, by1 = bx0 + size, by0 + size
            if x == xm:  # middle of a front/back side: shallow merlon
                by0, by1 = (y0, y0 + depth) if y == y0 else (y1 - depth, y1)
            if y == ym:  # middle of a left/right side
                bx0, bx1 = (x0, x0 + depth) if x == x0 else (x1 - depth, x1)
            b.box(bx0, bx1, by0, by1, z0, z0 + h, 'player')


def anatolia_keep():
    """Kale (~0.39 x 0.42): one tapered crenellated tower with a stretch of crenellated wall."""
    b = Builder('anatolia')
    tx = 0.1
    b.lathe([(0.08 * math.sqrt(2), 0.0), (0.072 * math.sqrt(2), 0.32)], 'player', segs=4, at=(tx, 0.0))  # tower
    b.box(tx - 0.083, tx + 0.083, -0.083, 0.083, 0.3, 0.325, 'accent', bottom=True)  # gold band
    b.box(tx - 0.09, tx + 0.09, -0.09, 0.09, 0.325, 0.37, 'player', bottom=True)  # parapet
    _merlon_ring(b, tx - 0.09, tx + 0.09, -0.09, 0.09, 0.37, 0.045, 0.042, 0.036)
    b.box(tx - 0.012, tx + 0.012, -0.08, -0.07, 0.19, 0.25, 'dark')  # arrow slit
    # curtain wall to the left of the tower
    b.box(-0.19, tx - 0.06, -0.036, 0.036, 0.0, 0.165, 'player')
    b.box(-0.196, tx - 0.06, -0.042, 0.042, 0.14, 0.162, 'accent', bottom=True)  # gold band, just below the wall top
    for x in (-0.196, -0.13, -0.064):
        b.box(x, x + 0.042, -0.042, 0.042, 0.165, 0.205, 'player')  # merlons
    b.box(-0.122, -0.058, -0.043, -0.03, 0.0, 0.095, 'dark')  # gate
    return b.finish('anatolia-keep')


# ---------------------------------------------------------------- Archipelago
def archipelago_outpost():
    """Bungalow (~0.25 x 0.27): hut on four stilts with a steep thatch roof."""
    b = Builder('archipelago')
    for x in (-0.068, 0.068):
        for y in (-0.055, 0.05):
            b.lathe([(0.012, 0.0), (0.012, 0.066)], 'dark', segs=6, at=(x, y))  # stilts
    b.box(-0.098, 0.098, -0.088, 0.066, 0.06, 0.077, 'dark', bottom=True)  # deck with a front porch
    b.box(-0.074, 0.074, -0.046, 0.062, 0.077, 0.152, 'player')  # walls
    b.box(-0.019, 0.019, -0.052, -0.044, 0.077, 0.132, 'dark')  # door
    b.hip_roof(0.0, 0.008, 0.152, 0.25, 0.2, 0.12, 0.07, fascia=0.016)  # thatch with straw fascia
    return b.finish('archipelago-outpost')


def _house(b, cx, cy, z0, w, d, wall, roof, ridge):
    b.box(cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2, z0, z0 + wall, 'player')
    b.hip_roof(cx, cy, z0 + wall, w + 0.03, d + 0.03, roof, ridge, fascia=0.013)
    b.box(cx - 0.016, cx + 0.016, cy - d / 2 - 0.007, cy - d / 2 + 0.002, z0, z0 + wall * 0.7, 'dark')


def archipelago_keep():
    """Harbour city (~0.38 x 0.42): a lighthouse and two houses on a quay."""
    b = Builder('archipelago')
    b.box(-0.19, 0.19, -0.13, 0.13, 0.0, 0.03, 'player')  # quay
    lx, ly = 0.112, 0.05
    b.lathe(  # lighthouse: tapered tower with a light band
        [(0.058, 0.03), (0.052, 0.13), (0.05, 0.172), (0.042, 0.3)], ['player', 'accent', 'player'], segs=8, at=(lx, ly)
    )
    b.lathe([(0.056, 0.296), (0.056, 0.312)], 'dark', segs=8, at=(lx, ly), cap_bottom='dark', cap_top='dark')  # gallery
    b.lathe([(0.03, 0.312), (0.03, 0.36)], 'accent', segs=8, at=(lx, ly))  # lantern
    b.lathe([(0.046, 0.36), (0.0, 0.42)], 'player', segs=8, at=(lx, ly), cap_bottom='player')  # cap
    _house(b, -0.095, 0.01, 0.03, 0.12, 0.1, 0.075, 0.075, 0.04)
    _house(b, 0.03, -0.07, 0.03, 0.1, 0.082, 0.06, 0.065, 0.03)
    return b.finish('archipelago-keep')


# ---------------------------------------------------------------- Space
def space_outpost():
    """Habitat (~0.26 x 0.27): frosted glass dome over a lit core on a metal-ringed base."""
    b = Builder('space')
    b.lathe([(0.132, 0.0), (0.132, 0.022), (0.124, 0.022)], 'dark')  # metal foot ring
    b.lathe([(0.124, 0.022), (0.124, 0.062), (0.124, 0.08)], ['player', 'accent'], cap_top='player')  # base
    b.lathe([(0.045, 0.08), (0.045, 0.13), (0.03, 0.155), (0.0, 0.16)], 'player', segs=8)  # core
    b.lathe([(0.09, 0.08), (0.086, 0.12), (0.072, 0.16), (0.046, 0.19), (0.0, 0.2)], 'glass')  # dome
    b.lathe([(0.006, 0.195), (0.006, 0.25)], 'dark', segs=6)  # mast
    b.lathe([(0.0, 0.244), (0.016, 0.258), (0.0, 0.272)], 'accent', segs=6)  # beacon
    b.box(-0.024, 0.024, -0.128, -0.116, 0.022, 0.062, 'dark')  # airlock
    return b.finish('space-outpost')


def _tower(b, cx, cy, r, h):
    """Slim tapered tower with a light ring and a pointed glass crown."""
    t = r * 0.8
    b.lathe(
        [(r, 0.058), (t, h - 0.1), (t * 1.12, h - 0.1), (t * 1.12, h - 0.086), (t, h - 0.086), (t * 0.9, h - 0.03), (0.0, h)],
        ['player', 'accent', 'accent', 'accent', 'glass', 'glass'],
        segs=8,
        at=(cx, cy),
    )


def space_keep():
    """Metropolis (~0.38 x 0.42): three slim towers with glass tops on a round platform."""
    b = Builder('space')
    b.lathe([(0.19, 0.0), (0.19, 0.02), (0.18, 0.02)], 'dark')  # metal foot ring
    b.lathe([(0.18, 0.02), (0.18, 0.044), (0.18, 0.058)], ['player', 'accent'], cap_top='player')  # platform
    _tower(b, 0.0, 0.06, 0.05, 0.42)
    _tower(b, -0.082, -0.048, 0.044, 0.32)
    _tower(b, 0.084, -0.042, 0.044, 0.26)
    b.box(-0.1, -0.064, -0.096, -0.083, 0.058, 0.11, 'dark')  # door
    return b.finish('space-keep')


def space_dock():
    """Station trade point (~0.46 x 0.9): flat ring with a glass hub; the docking arm runs to +Y (the shore)."""
    b = Builder('space')
    rc = (0.0, -0.22)  # ring centre; its outer edge is at y = -0.45
    b.torus(rc, 0.07, 0.2, 0.03, 'accent', segs=16, minor=6)
    b.lathe([(0.062, 0.0), (0.062, 0.09)], 'dark', at=rc, cap_bottom='dark', cap_top='dark')  # hub
    b.lathe([(0.056, 0.09), (0.05, 0.118), (0.03, 0.14), (0.0, 0.148)], 'glass', at=rc)  # hub dome
    b.box(-0.2, -0.055, rc[1] - 0.016, rc[1] + 0.016, 0.055, 0.085, 'accent')  # spokes
    b.box(0.055, 0.2, rc[1] - 0.016, rc[1] + 0.016, 0.055, 0.085, 'accent')
    b.box(-0.016, 0.016, -0.42, rc[1] - 0.055, 0.055, 0.085, 'accent')
    b.box(-0.03, 0.03, rc[1] + 0.05, 0.4, 0.05, 0.09, 'accent', bottom=True)  # docking arm
    b.box(-0.036, 0.036, -0.02, 0.38, 0.04, 0.05, 'dark', bottom=True)  # arm keel
    _y_cylinder(b, 0.0, 0.07, [(0.05, 0.38), (0.05, 0.45)], 'dark')  # docking collar at the shore end
    for px, py in ((-0.2, rc[1]), (0.2, rc[1]), (0.0, rc[1] - 0.2)):  # modules on the ring
        b.lathe([(0.042, 0.035), (0.042, 0.1), (0.026, 0.118), (0.0, 0.122)], ['dark', 'glass', 'glass'], segs=8, at=(px, py), cap_bottom='dark')
    return b.finish('space-dock')


def _y_cylinder(b, cx, cz, span, role, segs=SEG):
    """Closed cylinder lying along Y: span = [(radius, y0), (radius, y1)]."""
    (r, y0), (_, y1) = span
    rings = []
    for y in (y0, y1):
        rings.append([b.v(cx + r * math.cos(2 * math.pi * k / segs), y, cz + r * math.sin(2 * math.pi * k / segs)) for k in range(segs)])
    lo, hi = rings
    for j in range(segs):
        k = (j + 1) % segs
        b.face([lo[k], lo[j], hi[j], hi[k]], role)
    b.face(lo, role)
    b.face(list(reversed(hi)), role)


# ---------------------------------------------------------------- Ships
def _hull(b, stations, side='player', rail='accent', deck='dark', rail_h=0.016, rail_t=0.008, transom=None):
    """Boat hull lofted through cross-sections, bow (-Y) to stern (+Y).

    Each station is (y, deck half-width, bilge half-width, keel z, bilge z, deck z); a width of 0
    gives a pointed stem. Every section is a closed loop: deck, inner rail, rail top, outer rail,
    side, keel and back; the rail band is `rail`, the sides `side` and the deck `deck`. A stern
    that is not pointed is closed with a flat `transom` face.
    """
    loops = []
    for y, wd, wb, zk, zb, zd in stations:
        t = min(rail_t, wd * 0.5)
        half = [(wd - t, zd), (wd - t, zd + rail_h), (wd, zd + rail_h), (wd, zd), (wb, zb)]
        pts = [(-x, z) for x, z in half] + [(0.0, zk)] + [(x, z) for x, z in reversed(half)]
        verts, ring = {}, []
        for x, z in pts:
            key = (round(x, 6), round(z, 6))
            if key not in verts:
                verts[key] = b.v(x, y, z)
            ring.append(verts[key])
        loops.append((pts, ring))
    n = len(loops[0][0])
    roles = [rail, rail, rail, side, side, side, side, rail, rail, rail, deck]  # segment i: point i -> i + 1
    for (pa, ra), (pb, rb) in zip(loops, loops[1:]):
        ref = pa if abs(pa[3][0]) >= abs(pb[3][0]) else pb  # the wider section gives the outward normals
        area = sum(ref[i][0] * ref[(i + 1) % n][1] - ref[(i + 1) % n][0] * ref[i][1] for i in range(n))
        for i in range(n):
            j = (i + 1) % n
            dx, dz = ref[j][0] - ref[i][0], ref[j][1] - ref[i][1]
            out = Vector((dz, 0.0, -dx)) if area > 0 else Vector((-dz, 0.0, dx))
            if out.length < 1e-9:
                continue
            b.face_out([ra[i], ra[j], rb[j], rb[i]], roles[i], out)
    if transom:
        b.face_out(loops[-1][1], transom, Vector((0, 1, 0)))


def _square_sail(b, x, z0, z1, y, belly, role):
    """Square sail across the ship (plane X-Z), bellied forward (-Y) by `belly`."""
    grid = []
    for z in (z1, (z0 + z1) / 2, z0):
        row = []
        for u in (-x, 0.0, x):
            bulge = belly * (1.0 if u == 0.0 else 0.45) * (1.0 if z not in (z0, z1) else 0.4)
            row.append((u, y - bulge, z))
        grid.append(row)
    b.sheet(grid, role, (0, -1, 0))


def anatolia_ship():
    """Small galley (~0.27 x 0.33 x 0.44 long): one square sail, four oars a side, curled stern post."""
    b = Builder('anatolia')
    _hull(b, [
        (-0.215, 0.0, 0.0, 0.03, 0.05, 0.085),
        (-0.16, 0.05, 0.03, 0.006, 0.026, 0.07),
        (-0.07, 0.07, 0.045, 0.0, 0.02, 0.064),
        (0.04, 0.07, 0.045, 0.0, 0.02, 0.064),
        (0.13, 0.054, 0.034, 0.006, 0.026, 0.072),
        (0.19, 0.0, 0.0, 0.03, 0.05, 0.092),
    ], deck='player')
    # stern post curling forward over the stern, and a low bronze ram at the bow
    b.prism([(0.16, 0.08), (0.19, 0.084), (0.214, 0.11), (0.222, 0.15), (0.21, 0.178), (0.19, 0.182),
             (0.198, 0.162), (0.202, 0.14), (0.196, 0.116), (0.17, 0.098)], -0.009, 0.009, 'accent', axis='x')
    b.prism([(-0.25, 0.018), (-0.2, 0.012), (-0.2, 0.04), (-0.236, 0.03)], -0.012, 0.012, 'accent', axis='x')
    for y in (-0.09, -0.035, 0.02, 0.075):  # oars, each with a rowing bench across the deck
        b.box(-0.064, 0.064, y - 0.008, y + 0.008, 0.064, 0.072, 'dark')
        for sx in (-1, 1):
            b.beam((sx * 0.06, y, 0.062), (sx * 0.135, y + 0.018, 0.004), 0.012, 0.006, 'dark')
    b.lathe([(0.007, 0.05), (0.006, 0.33)], 'dark', segs=6, at=(0.0, -0.02))  # mast
    b.beam((-0.11, -0.03, 0.305), (0.11, -0.03, 0.305), 0.01, 0.01, 'dark')  # yard
    _square_sail(b, 0.1, 0.13, 0.3, -0.036, 0.03, 'player')
    return _ship_finish(b, 'anatolia-ship')


def archipelago_ship():
    """Outrigger canoe (~0.28 x 0.36 x 0.44 long): slim double-ended hull, float on two booms, triangular sail."""
    b = Builder('archipelago')
    _hull(b, [
        (-0.22, 0.0, 0.0, 0.028, 0.045, 0.078),
        (-0.15, 0.032, 0.018, 0.004, 0.018, 0.058),
        (-0.05, 0.044, 0.026, 0.0, 0.016, 0.052),
        (0.05, 0.044, 0.026, 0.0, 0.016, 0.052),
        (0.15, 0.032, 0.018, 0.004, 0.018, 0.058),
        (0.22, 0.0, 0.0, 0.028, 0.045, 0.078),
    ], deck='dark', rail_h=0.012, rail_t=0.007)
    fx = 0.19  # outrigger float on the right (+X)
    b.lathe_y([(0.0, -0.17), (0.014, -0.13), (0.018, -0.06), (0.018, 0.06), (0.014, 0.13), (0.0, 0.17)], 'accent', segs=6, cx=fx, cz=0.018)
    for y in (-0.08, 0.08):  # booms and the struts down to the float
        b.beam((-0.02, y, 0.07), (fx, y, 0.07), 0.012, 0.01, 'dark')
        b.beam((fx, y, 0.074), (fx, y, 0.028), 0.01, 0.01, 'dark')
    b.lathe([(0.006, 0.05), (0.005, 0.3)], 'dark', segs=6, at=(0.0, -0.04))  # mast
    tack, head, clew = (0.0, -0.17, 0.075), (0.0, -0.05, 0.36), (0.0, 0.16, 0.14)
    b.beam(tack, head, 0.009, 0.009, 'dark')  # spars along the two long edges
    b.beam(tack, clew, 0.009, 0.009, 'dark')

    def mix(p, q, t, bulge=0.0):
        return (p[0] + (q[0] - p[0]) * t - bulge, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t)

    # triangular sail between the spars, bellied to the left (away from the float)
    centre = mix(mix(head, clew, 0.5), tack, 0.35, 0.03)
    b.sheet([
        [tack, tack, tack],
        [mix(tack, head, 0.5, 0.008), centre, mix(tack, clew, 0.5, 0.008)],
        [head, mix(head, clew, 0.5, 0.012), clew],
    ], 'player', (-1, 0, 0))
    return _ship_finish(b, 'archipelago-ship')


def space_ship():
    """Shuttle (~0.28 x 0.2 x 0.44 long): round fuselage, delta wings, tail fin, glass canopy, three nozzles."""
    b = Builder('space')
    cz = 0.055
    b.lathe_y(
        [(0.0, -0.22), (0.024, -0.2), (0.04, -0.165), (0.05, -0.11), (0.052, -0.08), (0.052, -0.05), (0.052, 0.15), (0.046, 0.175)],
        ['player', 'player', 'player', 'player', 'accent', 'player', 'player'],
        segs=8, cz=cz, cap_end='dark',
    )
    for sx in (1, -1):  # delta wings, with light tip fins
        wing = [(0.04, -0.07), (0.14, 0.12), (0.14, 0.16), (0.04, 0.16)]
        wing = [(sx * x, y) for x, y in wing]
        if sx < 0:
            wing.reverse()
        b.prism(wing, 0.03, 0.044, 'player')
        b.prism([(0.1, 0.044), (0.16, 0.044), (0.165, 0.09), (0.15, 0.09)], sx * 0.14 - 0.005, sx * 0.14 + 0.005, 'accent', axis='x')
    b.prism([(0.06, 0.1), (0.17, 0.1), (0.178, 0.21), (0.15, 0.21)], -0.007, 0.007, 'accent', axis='x')  # tail fin
    b.prism([(-0.175, 0.085), (-0.07, 0.104), (-0.085, 0.12), (-0.135, 0.118)], -0.026, 0.026, 'glass', axis='x')  # canopy
    for x, z in ((0.0, cz + 0.012), (-0.026, cz - 0.02), (0.026, cz - 0.02)):  # nozzles
        b.lathe_y([(0.014, 0.165), (0.022, 0.205)], 'dark', segs=6, cx=x, cz=z, cap_end='dark')
    return _ship_finish(b, 'space-ship')


def pirate_ship():
    """Pirate raider (~0.3 x 0.4 x 0.5 long): tarred hull with a raised stern, two black sails, bone-white emblem."""
    b = Builder('pirate')
    _hull(b, [
        (-0.24, 0.0, 0.0, 0.04, 0.06, 0.1),
        (-0.18, 0.058, 0.036, 0.008, 0.03, 0.08),
        (-0.08, 0.08, 0.05, 0.0, 0.024, 0.072),
        (0.06, 0.08, 0.05, 0.0, 0.024, 0.074),
        (0.17, 0.068, 0.042, 0.004, 0.03, 0.09),
        (0.22, 0.05, 0.03, 0.02, 0.045, 0.11),
    ], side='hull', deck='hull', rail_h=0.018, rail_t=0.008, transom='hull')
    b.box(-0.06, 0.06, 0.115, 0.224, 0.118, 0.13, 'accent', bottom=True)  # bone-white band under the castle top
    b.box(-0.056, 0.056, 0.12, 0.218, 0.09, 0.142, 'hull')  # stern castle
    b.beam((0.0, -0.2, 0.09), (0.0, -0.3, 0.14), 0.01, 0.01, 'hull')  # bowsprit
    b.lathe([(0.008, 0.06), (0.006, 0.4)], 'hull', segs=6, at=(0.0, -0.01))  # mast
    for z, w in ((0.33, 0.1), (0.2, 0.13)):  # yards
        b.beam((-w - 0.01, -0.02, z), (w + 0.01, -0.02, z), 0.01, 0.01, 'hull')
    _square_sail(b, 0.085, 0.24, 0.33, -0.026, 0.02, 'dark')  # topsail
    _square_sail(b, 0.12, 0.1, 0.2, -0.026, 0.03, 'dark')  # main sail
    # emblem on the front of the main sail: a disc over two crossed bars
    y = -0.026 - 0.03 - 0.004
    b.beam((-0.048, y, 0.108), (0.048, y, 0.152), 0.011, 0.004, 'accent')
    b.beam((0.048, y, 0.108), (-0.048, y, 0.152), 0.011, 0.004, 'accent')
    b.lathe_y([(0.022, y - 0.004), (0.022, y - 0.001)], 'accent', segs=8, cz=0.166, cap_start='accent')
    b.prism([(-0.01, 0.36), (0.07, 0.375), (0.07, 0.385), (-0.01, 0.4)], -0.002, 0.002, 'dark', axis='x')  # pennant
    return _ship_finish(b, 'pirate-ship')


def gold_deco():
    """Gold deco (~0.22 x 0.2 x 0.12): a heap of faceted gold nuggets on two dark stones, for gold fields."""
    b = Builder('gold')
    seed = [12345]

    def rnd():  # small deterministic LCG, so the file is byte-identical every run
        seed[0] = (seed[0] * 1103515245 + 12345) % 2 ** 31
        return seed[0] / 2 ** 31

    def nugget(cx, cy, cz, r, squash, role, n=11):
        _nugget(b, rnd, cx, cy, cz, r, squash, role, n)

    nugget(-0.05, 0.03, 0.02, 0.06, 0.4, 'dark')  # stones under the heap
    nugget(0.055, -0.02, 0.016, 0.05, 0.4, 'dark')
    nugget(0.0, 0.0, 0.065, 0.062, 0.95, 'gold')
    nugget(0.07, 0.03, 0.04, 0.038, 0.9, 'gold')
    nugget(-0.06, 0.05, 0.045, 0.036, 0.9, 'gold')
    nugget(-0.02, -0.065, 0.03, 0.034, 0.85, 'gold')
    nugget(0.06, -0.06, 0.03, 0.028, 0.85, 'gold')
    nugget(-0.085, -0.03, 0.024, 0.026, 0.85, 'gold')
    b.settle()
    return b.finish('gold-deco')


def _nugget(b, rnd, cx, cy, cz, r, squash, role, n=11):
    """A faceted lump (nugget, stone, asteroid): convex hull of n jittered points on a squashed sphere."""
    pts = []
    for i in range(n):
        zf = 1 - 2 * (i + 0.5) / n
        a = i * 2.399963 + rnd() * 0.6
        rr = r * (0.78 + 0.35 * rnd())
        ring = math.sqrt(max(0.0, 1 - zf * zf))
        pts.append(b.v(cx + rr * ring * math.cos(a), cy + rr * ring * math.sin(a), cz + rr * zf * squash))
    hull = bmesh.ops.convex_hull(b.bm, input=pts)
    loose = [g for g in hull['geom_interior'] + hull['geom_unused'] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.delete(b.bm, geom=loose, context='VERTS')
    centre = Vector((cx, cy, cz))
    for f in [g for g in hull['geom'] if isinstance(g, bmesh.types.BMFace)]:
        f.material_index = ROLE_ORDER.index(role)
        f.normal_update()
        if f.normal.dot(f.calc_center_median() - centre) < 0:
            f.normal_flip()


def _ship_finish(b, name):
    b.settle()
    return b.finish(name)

# ---------------------------------------------------------------- Wardens (knights mode)
def _plinth(b, r=0.078, h=0.024, rim='accent'):
    """Round token base a knight stands on: a `rim` band under a player-coloured top; returns its height."""
    b.lathe([(r, 0.0), (r, h * 0.45), (r, h), (r - 0.008, h + 0.004)], [rim, 'player', 'player'], cap_top='player')
    return h + 0.004


def _flag(b, x0, x1, z0, z1, y, role, droop=0.012, t=0.004):
    """Triangular pennant in the X-Z plane: its edge on a pole at x0 from z0 to z1, its tip out at x1."""
    zt = (z0 + z1) / 2 - droop
    coords = [(x0, y - t, z0), (x0, y - t, z1), (x1, y - t, zt), (x0, y + t, z0), (x0, y + t, z1), (x1, y + t, zt)]
    b.convex(coords, [(0, 1, 2), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)], role)


def _plate(b, poly, y0, y1, role):
    """Convex polygon given in (x, z), extruded along Y from y0 to y1 (shields facing the front)."""
    n = len(poly)
    coords = [(x, y, z) for y in (y0, y1) for x, z in poly]
    faces = [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    b.convex(coords, faces, role)


def _ring_xz(cx, cz, rx, rz, n, phase=0.0):
    return [(cx + rx * math.cos(phase + 2 * math.pi * k / n), cz + rz * math.sin(phase + 2 * math.pi * k / n)) for k in range(n)]


def _knight_finish(b, levels, name):
    """The knight object plus its level marks as child objects "<name>.level2" / "<name>.level3"."""
    root = b.finish(name)
    for part, lb in zip(LEVELS, levels):
        ob = lb.finish(f'{name}.{part}')
        ob.parent = root
        ob['kv_owner'] = name
        ob['kv_part'] = part
    return root


def anatolia_knight():
    """Sipahi warden (~0.21 x 0.31, pennant included): kaftan with a gold sash, pointed helmet, round shield, spear.

    level2: a pennant on the spear; level3: a gold knob and plume (tug) on the helmet.
    """
    b = Builder('anatolia')
    z = _plinth(b)
    b.lathe([(0.05, z), (0.044, 0.085), (0.043, 0.098), (0.034, 0.14), (0.028, 0.152)],
            ['player', 'accent', 'player', 'player'], segs=10, cap_top='player')  # kaftan
    b.lathe([(0.02, 0.15), (0.024, 0.162), (0.023, 0.175)], 'dark', segs=8)  # face under the mail
    b.lathe([(0.031, 0.172), (0.031, 0.18), (0.022, 0.2), (0.008, 0.222), (0.0, 0.232)], 'accent', segs=8, cap_bottom='accent')  # helmet
    b.lathe_y([(0.0, -0.08), (0.014, -0.077), (0.036, -0.07), (0.044, -0.066), (0.044, -0.056)],
              ['accent', 'player', 'accent', 'accent'], segs=10, cx=-0.018, cz=0.1, cap_end='dark')  # round shield
    px, py = 0.06, -0.012  # spear in the right hand
    b.lathe([(0.0055, z), (0.0055, 0.27)], 'dark', segs=6, at=(px, py))
    b.lathe([(0.0, 0.262), (0.012, 0.276), (0.0, 0.31)], 'accent', segs=4, at=(px, py))
    b.beam((0.026, -0.004, 0.138), (px, py, 0.118), 0.018, 0.018, 'player')  # arm
    l2 = Builder('anatolia')
    _flag(l2, px + 0.004, px + 0.075, 0.2, 0.256, py, 'player')
    l3 = Builder('anatolia')
    l3.lathe([(0.0, 0.226), (0.011, 0.236), (0.009, 0.246), (0.0, 0.25)], 'accent', segs=6)  # gold knob
    l3.lathe([(0.0, 0.246), (0.016, 0.262), (0.014, 0.29), (0.0, 0.312)], 'player', segs=6)  # plume
    return _knight_finish(b, (l2, l3), 'anatolia-knight')


def archipelago_knight():
    """Island guardian (~0.15 x 0.31): wrap skirt, straw necklace, tall oval shield, leaf-bladed spear.

    level2: a fan of straw-white feathers on the head; level3: taller feathers behind them.
    """
    b = Builder('archipelago')
    z = _plinth(b)
    b.lathe([(0.05, z), (0.04, 0.1)], 'player', segs=10, cap_top='player')  # skirt
    b.lathe([(0.03, 0.1), (0.036, 0.132), (0.035, 0.143), (0.028, 0.152)], ['dark', 'accent', 'dark'], segs=10, cap_top='dark')  # torso
    b.lathe([(0.0, 0.15), (0.022, 0.158), (0.024, 0.174), (0.018, 0.19), (0.0, 0.196)], 'dark', segs=8)  # head
    _plate(b, _ring_xz(-0.02, 0.105, 0.034, 0.07, 10), -0.07, -0.058, 'player')  # tall oval shield
    _plate(b, [(-0.026, 0.05), (-0.014, 0.05), (-0.014, 0.16), (-0.026, 0.16)], -0.074, -0.069, 'accent')  # its stripe
    px, py = 0.06, -0.012
    b.lathe([(0.0055, z), (0.0055, 0.262)], 'dark', segs=6, at=(px, py))
    b.lathe([(0.0, 0.252), (0.014, 0.274), (0.0, 0.31)], 'accent', segs=4, at=(px, py))  # leaf blade
    b.beam((0.026, -0.004, 0.138), (px, py, 0.118), 0.016, 0.016, 'dark')  # arm
    l2 = Builder('archipelago')
    for a in (-50, -25, 0, 25, 50):
        r = math.radians(a)
        l2.beam((0.0, 0.004, 0.186), (0.038 * math.sin(r), 0.004, 0.186 + 0.046 * math.cos(r)), 0.009, 0.009, 'accent')
    l3 = Builder('archipelago')
    for a in (-34, -12, 12, 34):
        r = math.radians(a)
        l3.beam((0.0, 0.016, 0.182), (0.06 * math.sin(r), 0.016, 0.182 + 0.085 * math.cos(r)), 0.01, 0.01, 'player')
    return _knight_finish(b, (l2, l3), 'archipelago-knight')


def space_knight():
    """Sentinel mech (~0.17 x 0.3): armoured body, glass visor, shoulder shield, energy lance.

    level2: an antenna with a beacon; level3: a halo ring above the head.
    """
    b = Builder('space')
    b.lathe([(0.082, 0.0), (0.082, 0.014), (0.076, 0.014)], 'dark')  # metal foot ring
    b.lathe([(0.076, 0.014), (0.076, 0.026), (0.07, 0.03)], 'player', cap_top='player')
    for x in (-0.022, 0.022):
        b.box(x - 0.013, x + 0.013, -0.016, 0.016, 0.03, 0.088, 'dark')  # legs
    b.box(-0.042, 0.042, -0.028, 0.028, 0.085, 0.15, 'player')  # torso
    b.box(-0.03, 0.03, -0.032, -0.026, 0.108, 0.124, 'accent')  # chest light
    b.box(-0.022, 0.022, -0.022, 0.022, 0.15, 0.192, 'dark')  # head
    b.box(-0.019, 0.019, -0.028, -0.02, 0.162, 0.18, 'glass')  # visor
    for sx in (-1, 1):
        x0, x1 = sorted((sx * 0.04, sx * 0.064))
        b.box(x0, x1, -0.03, 0.03, 0.128, 0.16, 'player')  # shoulder pads
        x0, x1 = sorted((sx * 0.044, sx * 0.06))
        b.box(x0, x1, -0.012, 0.012, 0.075, 0.128, 'dark')  # arms
    _plate(b, _ring_xz(-0.058, 0.098, 0.036, 0.04, 6, math.pi / 2), -0.05, -0.04, 'player')  # hexagonal shield
    _plate(b, _ring_xz(-0.058, 0.098, 0.016, 0.018, 6, math.pi / 2), -0.054, -0.049, 'accent')
    px, py = 0.07, -0.016  # lance
    b.lathe([(0.0055, 0.03), (0.0055, 0.25)], 'dark', segs=6, at=(px, py))
    b.lathe([(0.012, 0.244), (0.012, 0.256), (0.0, 0.3)], 'accent', segs=4, at=(px, py), cap_bottom='accent')
    l2 = Builder('space')
    l2.lathe([(0.004, 0.19), (0.004, 0.25)], 'dark', segs=6, at=(0.012, 0.0))
    l2.lathe([(0.0, 0.244), (0.016, 0.258), (0.0, 0.272)], 'accent', segs=6, at=(0.012, 0.0))
    l3 = Builder('space')
    l3.torus((0.0, 0.0), 0.218, 0.036, 0.006, 'accent', segs=12, minor=4)
    return _knight_finish(b, (l2, l3), 'space-knight')


def _wall_box(b, cx, cy, ang, length, depth, z0, z1, role):
    """Box centred on (cx, cy), `length` along the direction `ang` (radians), `depth` across it."""
    ux, uy = math.cos(ang), math.sin(ang)
    vx, vy = -uy, ux
    coords = [(cx + su * ux * length / 2 + sv * vx * depth / 2, cy + su * uy * length / 2 + sv * vy * depth / 2, zz)
              for zz in (z0, z1) for su in (-1, 1) for sv in (-1, 1)]
    b.convex(coords, [(0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)], role)


def wall():
    """Sur (~0.55 x 0.11): hexagonal crenellated ring wall with corner towers and a gate at the front; the city stands inside."""
    b = Builder('wall')
    R, t, h = 0.25, 0.03, 0.07
    b.lathe([(R, 0.0), (R, h - 0.014), (R, h), (R - t, h), (R - t, 0.0)], ['player', 'accent', 'accent', 'player'], segs=6, phase=0.0)
    corners = [(R * math.cos(math.pi / 3 * k), R * math.sin(math.pi / 3 * k)) for k in range(6)]
    for k, (x0, y0) in enumerate(corners):
        x1, y1 = corners[(k + 1) % 6]
        ang = math.atan2(y1 - y0, x1 - x0)
        inset = (t / 2) / math.cos(math.pi / 6)  # from the corner line to the middle of the wall
        mx, my = (x0 + x1) / 2, (y0 + y1) / 2
        nl = math.hypot(mx, my)
        mx, my = mx - mx / nl * t / 2, my - my / nl * t / 2
        for f in (-1, 1):
            _wall_box(b, mx + f * 0.042 * math.cos(ang), my + f * 0.042 * math.sin(ang), ang, 0.036, t, h, h + 0.024, 'player')
        b.lathe([(0.038, 0.0), (0.038, 0.09), (0.045, 0.09), (0.045, 0.112)], ['player', 'accent', 'accent'], segs=8,
                at=(x0 * (1 - inset / R), y0 * (1 - inset / R)), cap_top='player')
    front = -R * math.cos(math.pi / 6)
    b.box(-0.032, 0.032, front - 0.005, front + 0.004, 0.0, 0.052, 'dark')  # gate
    return b.finish('wall')


def metropolis_crown():
    """Metropolis crown (~0.13 x 0.11): owner-coloured band and five points with gold knobs, dark inside."""
    b = Builder('metropolis')
    r, w, h = 0.062, 0.009, 0.045
    b.lathe([(r - w, h), (r - w, 0.004), (r - 0.004, 0.0), (r + 0.004, 0.0), (r + 0.004, 0.012), (r, 0.015), (r, h), (r - w, h)],
            ['dark', 'dark', 'accent', 'accent', 'accent', 'player', 'player'], segs=10)
    for k in range(5):
        a = -math.pi / 2 + 2 * math.pi * k / 5
        pts = []
        for rr in (r, r - w):
            pts += [(rr * math.cos(a - 0.36), rr * math.sin(a - 0.36), h - 0.002),
                    (rr * math.cos(a + 0.36), rr * math.sin(a + 0.36), h - 0.002),
                    ((rr - 0.004) * math.cos(a), (rr - 0.004) * math.sin(a), 0.092)]
        b.convex(pts, [(0, 1, 2), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)], 'player')
        tip = ((r - w / 2 - 0.004) * math.cos(a), (r - w / 2 - 0.004) * math.sin(a))
        b.lathe([(0.0, 0.088), (0.01, 0.096), (0.008, 0.104), (0.0, 0.11)], 'accent', segs=6, at=tip)
    return b.finish('metropolis-crown')


def merchant():
    """Merchant (~0.14 x 0.26): robed trader with a turban, a pack on the back and a staff; fixed neutral colours."""
    b = Builder('merchant')
    b.lathe([(0.072, 0.0), (0.072, 0.016), (0.066, 0.022)], 'dark', cap_top='dark')  # base
    b.lathe([(0.05, 0.022), (0.046, 0.08), (0.045, 0.092), (0.036, 0.135), (0.028, 0.148)],
            ['cloth', 'accent', 'cloth', 'cloth'], segs=10, cap_top='cloth')  # robe with a sash
    b.lathe([(0.02, 0.146), (0.022, 0.158), (0.021, 0.168)], 'dark', segs=8)  # face
    b.lathe([(0.026, 0.164), (0.034, 0.178), (0.031, 0.198), (0.016, 0.21), (0.0, 0.213)], 'accent', segs=8, cap_bottom='accent')  # turban
    b.box(-0.038, 0.038, 0.026, 0.072, 0.07, 0.17, 'dark')  # pack
    b.beam((-0.044, 0.05, 0.184), (0.044, 0.05, 0.184), 0.028, 0.028, 'cloth')  # bedroll on top
    b.box(-0.028, 0.028, 0.072, 0.076, 0.1, 0.14, 'accent')  # pack flap
    px, py = 0.056, -0.016
    b.lathe([(0.005, 0.022), (0.005, 0.24)], 'dark', segs=6, at=(px, py))  # staff
    b.lathe([(0.0, 0.236), (0.011, 0.246), (0.0, 0.256)], 'accent', segs=6, at=(px, py))
    b.beam((0.024, -0.004, 0.13), (px, py, 0.112), 0.016, 0.016, 'cloth')  # arm
    return b.finish('merchant')


def _moved(b, build, dx=0.0, dy=0.0, dz=0.0, turn=0.0):
    """Run build() and move only what it added: turned `turn` degrees about the Z axis, then shifted."""
    before = set(b.bm.verts)
    build()
    added = [v for v in b.bm.verts if v not in before]
    if turn:
        bmesh.ops.rotate(b.bm, cent=(0.0, 0.0, 0.0), matrix=Matrix.Rotation(math.radians(turn), 3, 'Z'), verts=added)
    bmesh.ops.translate(b.bm, vec=(dx, dy, dz), verts=added)


def anatolia_barbarian():
    """Raider galley (~0.34 x 0.46 x 0.65 long): horned beast prow, round shields along the rails, crimson sail with a dark eye."""
    b = Builder('pirate')
    _hull(b, [
        (-0.27, 0.0, 0.0, 0.05, 0.07, 0.11),
        (-0.2, 0.06, 0.036, 0.01, 0.032, 0.085),
        (-0.08, 0.085, 0.05, 0.0, 0.024, 0.075),
        (0.08, 0.085, 0.05, 0.0, 0.024, 0.075),
        (0.2, 0.06, 0.036, 0.01, 0.032, 0.085),
        (0.27, 0.0, 0.0, 0.05, 0.07, 0.11),
    ], side='hull', rail='dark', deck='hull', rail_h=0.018)
    b.prism([(-0.25, 0.09), (-0.27, 0.1), (-0.3, 0.16), (-0.33, 0.2), (-0.34, 0.185), (-0.315, 0.15), (-0.285, 0.088)], -0.012, 0.012, 'hull', axis='x')  # neck
    for sx in (-1, 1):
        b.beam((sx * 0.006, -0.325, 0.192), (sx * 0.045, -0.3, 0.245), 0.012, 0.012, 'accent')  # horns
    b.prism([(0.25, 0.09), (0.285, 0.088), (0.31, 0.13), (0.3, 0.17), (0.285, 0.165), (0.29, 0.13)], -0.009, 0.009, 'dark', axis='x')  # stern post
    for y in (-0.12, -0.04, 0.04, 0.12):  # shields hung on the rails
        wd = 0.085 if abs(y) <= 0.08 else 0.085 - (abs(y) - 0.08) / 0.12 * 0.025
        hexa = _ring_xz(y, 0.09, 0.026, 0.026, 6)
        role = 'raider' if y in (-0.12, 0.04) else 'accent'
        b.prism(hexa, wd - 0.001, wd + 0.007, role, axis='x')
        b.prism(list(reversed(hexa)), -wd - 0.007, -wd + 0.001, 'raider' if role == 'accent' else 'accent', axis='x')
    b.lathe([(0.008, 0.07), (0.006, 0.46)], 'dark', segs=6, at=(0.0, 0.0))  # mast
    b.beam((-0.17, -0.01, 0.42), (0.17, -0.01, 0.42), 0.012, 0.012, 'dark')  # yard
    _square_sail(b, 0.155, 0.15, 0.415, -0.016, 0.04, 'raider')
    y = -0.016 - 0.04 - 0.004
    b.lathe_y([(0.04, y - 0.004), (0.04, y - 0.001)], 'dark', segs=10, cz=0.29, cap_start='dark')  # the eye
    b.lathe_y([(0.016, y - 0.008), (0.016, y - 0.005)], 'accent', segs=8, cz=0.29, cap_start='accent')
    return _ship_finish(b, 'anatolia-barbarian')


def archipelago_barbarian():
    """Storm war canoe (~0.32 x 0.47 x 0.63 long): twin hulls with raised carved ends, a deck, crimson crab-claw sail."""
    b = Builder('pirate')
    stations = [
        (-0.28, 0.0, 0.0, 0.05, 0.07, 0.115),
        (-0.2, 0.03, 0.018, 0.006, 0.02, 0.07),
        (-0.06, 0.04, 0.026, 0.0, 0.016, 0.06),
        (0.06, 0.04, 0.026, 0.0, 0.016, 0.06),
        (0.2, 0.03, 0.018, 0.006, 0.02, 0.07),
        (0.28, 0.0, 0.0, 0.05, 0.07, 0.115),
    ]
    for sx in (-1, 1):
        _moved(b, lambda: _hull(b, stations, side='hull', rail='accent', deck='dark', rail_h=0.012, rail_t=0.007), dx=sx * 0.12)
        for y, d in ((-0.28, -1), (0.28, 1)):  # carved posts on the ends
            b.beam((sx * 0.12, y, 0.1), (sx * 0.12, y + d * 0.03, 0.165), 0.012, 0.012, 'accent')
    b.box(-0.13, 0.13, -0.12, 0.1, 0.066, 0.078, 'dark', bottom=True)  # deck across the hulls
    b.box(-0.05, 0.05, -0.02, 0.06, 0.078, 0.12, 'hull')  # deck house
    b.hip_roof(0.0, 0.02, 0.12, 0.12, 0.1, 0.04, 0.05, role='dark')

    def rig():  # crab-claw sail: two spars rising from one foot, the sail between them
        tack, a, c = (0.0, -0.1, 0.08), (0.0, -0.24, 0.47), (0.0, 0.16, 0.44)
        b.beam(tack, a, 0.011, 0.011, 'dark')
        b.beam(tack, c, 0.011, 0.011, 'dark')

        def mix(p, q, t, bulge=0.0):
            return (p[0] + (q[0] - p[0]) * t - bulge, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t)

        notch = (0.0, -0.04, 0.34)  # the hollow between the claw's tips
        b.sheet([
            [tack, tack, tack],
            [mix(tack, a, 0.5, 0.01), mix(tack, notch, 0.55, 0.03), mix(tack, c, 0.5, 0.01)],
            [a, notch, c],
        ], 'raider', (-1, 0, 0))
        for p in (a, c):  # dark streamers on the tips
            b.prism([(p[1], p[2] - 0.03), (p[1] + 0.07, p[2] - 0.022), (p[1], p[2])], -0.003, 0.003, 'dark', axis='x')

    _moved(b, rig, turn=-35.0)  # trimmed across the hulls, so the sail shows from the front too
    return _ship_finish(b, 'archipelago-barbarian')


def _spike(b, base, tip, r, role):
    """Four-sided pyramid from a base point to a tip (crystal shards)."""
    a, c = Vector(base), Vector(tip)
    d = (c - a).normalized()
    side = d.cross(Vector((0, 0, 1)))
    if side.length < 1e-6:
        side = Vector((1, 0, 0))
    side.normalize()
    up = side.cross(d).normalized()
    coords = [tuple(a + side * r), tuple(a + up * r), tuple(a - side * r), tuple(a - up * r), tuple(c)]
    b.convex(coords, [(0, 1, 2, 3), (0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)], role)


def space_barbarian():
    """Meteor raider swarm (~0.38 x 0.29 x 0.24 high): a faceted rock craft bristling with crimson crystals, an engine, two escort rocks."""
    b = Builder('pirate')
    seed = [777]

    def rnd():
        seed[0] = (seed[0] * 1103515245 + 12345) % 2 ** 31
        return seed[0] / 2 ** 31

    _nugget(b, rnd, 0.0, 0.0, 0.085, 0.11, 0.75, 'hull', n=16)
    for base, tip, r in (
        ((0.0, -0.02, 0.15), (0.01, -0.05, 0.25), 0.026),
        ((-0.05, 0.0, 0.13), (-0.11, -0.02, 0.2), 0.02),
        ((0.05, 0.02, 0.13), (0.1, 0.04, 0.21), 0.02),
        ((0.0, -0.08, 0.1), (0.0, -0.16, 0.12), 0.018),
        ((-0.02, 0.06, 0.14), (-0.03, 0.08, 0.2), 0.016),
    ):
        _spike(b, base, tip, r, 'raider')
    b.lathe_y([(0.036, 0.07), (0.044, 0.13)], 'dark', segs=8, cz=0.08, cap_end='raider')  # engine with its glow
    _nugget(b, rnd, -0.15, -0.11, 0.04, 0.04, 0.85, 'dark', n=10)  # escorts
    _spike(b, (-0.15, -0.11, 0.06), (-0.16, -0.13, 0.11), 0.012, 'raider')
    _nugget(b, rnd, 0.16, 0.06, 0.035, 0.034, 0.85, 'dark', n=10)
    _spike(b, (0.16, 0.06, 0.055), (0.18, 0.05, 0.095), 0.011, 'raider')
    b.settle()
    return b.finish('space-barbarian')


# ---------------------------------------------------------------- driver
BUILDERS = {
    'anatolia-outpost': anatolia_outpost,
    'anatolia-keep': anatolia_keep,
    'archipelago-outpost': archipelago_outpost,
    'archipelago-keep': archipelago_keep,
    'space-outpost': space_outpost,
    'space-keep': space_keep,
    'space-dock': space_dock,
    'anatolia-ship': anatolia_ship,
    'archipelago-ship': archipelago_ship,
    'space-ship': space_ship,
    'pirate-ship': pirate_ship,
    'gold-deco': gold_deco,
    'anatolia-knight': anatolia_knight,
    'archipelago-knight': archipelago_knight,
    'space-knight': space_knight,
    'wall': wall,
    'metropolis-crown': metropolis_crown,
    'merchant': merchant,
    'anatolia-barbarian': anatolia_barbarian,
    'archipelago-barbarian': archipelago_barbarian,
    'space-barbarian': space_barbarian,
}


def triangles(ob):
    """Triangles of a model, its level marks included."""
    return sum(len(p.vertices) - 2 for o in (ob, *ob.children) for p in o.data.polygons)


def export_theme(name):
    """The theme whose accent/dark a model is exported with: barbarians share the pirate's bone and black."""
    return 'pirate' if name.endswith('-barbarian') else name.split('-')[0]


def build_all():
    """Build (or rebuild) every model at the origin; returns {name: triangles}."""
    activate_theme(None)
    return {name: triangles(BUILDERS[name]()) for name in MODELS}


def layout(preview):
    """Spread the models in a row for a preview render, or put them all back at the origin."""
    for i, name in enumerate(MODELS):
        bpy.data.objects[name].location = ((i - (len(MODELS) - 1) / 2) * 0.55, 0.0, 0.0) if preview else (0.0, 0.0, 0.0)


def export_all(out_dir):
    """Write every model to out_dir/<name>.glb (normal Blender only; the MCP guarded exec cannot write files)."""
    layout(False)
    for name in MODELS:
        activate_theme(export_theme(name))
        root = bpy.data.objects[name]
        for ob in bpy.context.view_layer.objects:
            ob.select_set(ob == root or ob.parent == root)
        bpy.context.view_layer.objects.active = bpy.data.objects[name]
        bpy.ops.export_scene.gltf(filepath=f'{out_dir}/{name}.glb', use_selection=True, **GLTF_OPTIONS)
    activate_theme(None)


build_all()
