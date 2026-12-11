"""Low-poly themed piece models for Kervan Yolu, built with plain bpy + bmesh.

Run the whole file inside Blender (Text Editor > Run Script, the Blender MCP
`exec` tool, or `blender -b --python tools/models/build_models.py`). It is safe
to run again: it replaces the objects it made before. It builds seven objects
in the "KervanModels" collection, all standing on Z = 0 at the origin with the
front (door) facing -Y, which the glTF exporter turns into +Y up / +Z front:

    anatolia-outpost     Oba: round felt tent, domed roof, tunduk ring on top
    anatolia-keep        Kale: one crenellated tower and a piece of curtain wall
    archipelago-outpost  Bungalow: hut on stilts under a steep thatch roof
    archipelago-keep     Harbour city: lighthouse and two houses on a quay
    space-outpost        Habitat: frosted glass dome on a metal-ringed base
    space-keep           Metropolis: three slim towers with glass tops
    space-dock           Space-station trade point: ring, hub and docking arm

Material names are a contract with the client: `player` (repainted with the
owner's colour at runtime), `accent` (the theme's light trim), `dark` and, on
space pieces, `glass`. Each theme has its own accent/dark colours, stored as
"accent.<theme>" / "dark.<theme>"; activate_theme() gives one theme's pair the
plain names just before that theme's pieces are exported.

Nothing here touches the disk; export_all() (normal Blender only) or the MCP
`file` export writes the .glb files. See tools/models/README.md.
"""

import math

import bmesh
import bpy

COLLECTION = 'KervanModels'
MODELS = (
    'anatolia-outpost',
    'anatolia-keep',
    'archipelago-outpost',
    'archipelago-keep',
    'space-outpost',
    'space-keep',
    'space-dock',
)
ROLE_ORDER = ('player', 'accent', 'dark', 'glass')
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
    """Name `theme`'s materials plainly ('accent', 'dark') for export; None restores every key."""
    for m in list(bpy.data.materials):
        key = m.get('kv_key')
        if key and m.name != key:
            m.name = key
    if theme:
        for role in ('accent', 'dark'):
            bpy.data.materials[f'{role}.{theme}'].name = role


# ---------------------------------------------------------------- mesh builder
class Builder:
    """Collects the parts of one piece in a bmesh; faces carry their role as material index."""

    def __init__(self, theme):
        self.theme = theme
        self.bm = bmesh.new()

    def key(self, role):
        return role if role in ('player', 'glass') else f'{role}.{self.theme}'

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


# ---------------------------------------------------------------- driver
BUILDERS = {
    'anatolia-outpost': anatolia_outpost,
    'anatolia-keep': anatolia_keep,
    'archipelago-outpost': archipelago_outpost,
    'archipelago-keep': archipelago_keep,
    'space-outpost': space_outpost,
    'space-keep': space_keep,
    'space-dock': space_dock,
}


def triangles(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def build_all():
    """Build (or rebuild) every model at the origin; returns {name: triangles}."""
    activate_theme(None)
    return {name: triangles(BUILDERS[name]()) for name in MODELS}


def layout(preview):
    """Spread the models in a row for a preview render, or put them all back at the origin."""
    for i, name in enumerate(MODELS):
        bpy.data.objects[name].location = ((i - 3) * 0.55, 0.0, 0.0) if preview else (0.0, 0.0, 0.0)


def export_all(out_dir):
    """Write every model to out_dir/<name>.glb (normal Blender only; the MCP guarded exec cannot write files)."""
    layout(False)
    for name in MODELS:
        activate_theme(name.split('-')[0])
        for ob in bpy.context.view_layer.objects:
            ob.select_set(ob.name == name)
        bpy.context.view_layer.objects.active = bpy.data.objects[name]
        bpy.ops.export_scene.gltf(filepath=f'{out_dir}/{name}.glb', use_selection=True, **GLTF_OPTIONS)
    activate_theme(None)


build_all()
