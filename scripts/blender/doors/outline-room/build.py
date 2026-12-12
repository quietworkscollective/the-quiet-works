"""Build the Outline Room's corridor door. Usage: blender -b --python build.py -- <door.glb>.

A broad pair of sliding leaves, built as joinery like the corridor's other doors: stained oak
stiles and rails, a recessed lower panel behind a stepped moulding, reeded glazing seated in a real
rebate with mitred beads, and recessed brass finger cups. The leaves run behind fixed panelled
cheeks on a blackened track with hangers and rollers; the enamel plaque and the maker's credit sit
on the right cheek, so both stay in view when the leaves are open.

The model carries no textures. Every mesh names its material by role (`role:oak`, `role:brass`,
`role:iron`, `role:reeded`, `role:paint`), is mapped at one texture unit a metre, and carries a
vertex tint (bone for the enamel plaque, white elsewhere); the corridor binds its own shared materials to those roles,
so the door wears the corridor's scans and takes the corridor's light.

Points are door-local (x across, depth toward the corridor, height above the floor).
"""
import bmesh
import bpy
import math
import os
import sys
from mathutils import Matrix, Vector


WIDTH = 2.2
HEIGHT = 2.1
LEAF = WIDTH / 2
LEAF_CENTRE = WIDTH / 4
LEAF_THICK = 0.05
LEAF_DEPTH = -0.012
CHEEK_DEPTH = 0.05
TRIANGLE_LIMIT = 15_000

ROLES = ('oak', 'brass', 'iron', 'reeded', 'paint')
# The corridor's materials take their colour from a vertex tint: white leaves a role its own colour.
TINT = {'paint': (0.716, 0.665, 0.578, 1.0)}


def xyz(x, depth, height):
    """Door-local (x across, depth toward the corridor, height) to Blender Z-up."""
    return Vector((x, -depth, height))


class Mould:
    """Collects the pieces of one node, one mesh for each material role."""

    def __init__(self):
        self.meshes = {role: bmesh.new() for role in ROLES}

    def box(self, role, size, centre, bevel=0.0, turn=False):
        """A box `size` = (across, deep, tall) centred at a door-local point. `turn` lays the grain
        along x, for a rail; a stile's grain runs up it."""
        piece = bmesh.new()
        bmesh.ops.create_cube(piece, size=1.0)
        for vert in piece.verts:
            vert.co.x *= size[0]
            vert.co.y *= size[1]
            vert.co.z *= size[2]
        # One chamfer on the broad members only: small beads and mouldings stay crisp, and the model stays light.
        if bevel > 0 and min(size) >= 0.025:
            bmesh.ops.bevel(piece, geom=list(piece.edges), offset=min(bevel, min(size) * 0.3), segments=1, profile=0.5, affect='EDGES')
        bmesh.ops.translate(piece, vec=xyz(*centre), verts=piece.verts)
        self.take(role, piece, turn)

    def rod(self, role, radius, start, end, sides=12):
        a, b = xyz(*start), xyz(*end)
        piece = bmesh.new()
        bmesh.ops.create_cone(piece, cap_ends=True, segments=sides, radius1=radius, radius2=radius, depth=(b - a).length)
        turn = Vector((0.0, 0.0, 1.0)).rotation_difference((b - a).normalized()).to_matrix().to_4x4()
        bmesh.ops.transform(piece, matrix=Matrix.Translation((a + b) / 2) @ turn, verts=piece.verts)
        for face in piece.faces:
            face.smooth = len(face.verts) == 4
        self.take(role, piece, False)

    def take(self, role, piece, turn):
        uv = piece.loops.layers.uv.new('UVMap')
        for face in piece.faces:
            normal = face.normal
            dominant = max(range(3), key=lambda index: abs(normal[index]))
            for loop in face.loops:
                p = loop.vert.co
                u, v = ((p.y, p.z) if dominant == 0 else (p.x, p.z) if dominant == 1 else (p.x, p.y))
                loop[uv].uv = (v, u) if turn else (u, v)
        mesh = bpy.data.meshes.new('piece')
        piece.to_mesh(mesh)
        piece.free()
        self.meshes[role].from_mesh(mesh)
        bpy.data.meshes.remove(mesh)

    def text(self, value, x, depth, height, size):
        """Engraved lettering: flat glyphs just proud of their plaque, read from the corridor."""
        curve = bpy.data.curves.new('lettering', 'FONT')
        curve.body = value
        curve.size = size
        curve.resolution_u = 4
        curve.align_x = 'CENTER'
        curve.align_y = 'CENTER'
        shape = bpy.data.objects.new('lettering', curve)
        bpy.context.scene.collection.objects.link(shape)
        shape.location = xyz(x, depth, height)
        shape.rotation_euler = (math.pi / 2, 0, 0)
        bpy.context.view_layer.update()
        mesh = shape.to_mesh()
        mesh.transform(shape.matrix_world)
        if not mesh.uv_layers:
            mesh.uv_layers.new(name='UVMap')
        self.meshes['iron'].from_mesh(mesh)
        shape.to_mesh_clear()
        bpy.data.objects.remove(shape)
        bpy.data.curves.remove(curve)

    def finish(self, name, parent, materials):
        """One object for each role that has geometry, tinted white and parented without moving."""
        made = []
        for role, piece in self.meshes.items():
            if not piece.faces:
                piece.free()
                continue
            bmesh.ops.recalc_face_normals(piece, faces=list(piece.faces))
            mesh = bpy.data.meshes.new(f'{name} {role}')
            piece.to_mesh(mesh)
            piece.free()
            tint = mesh.color_attributes.new('Color', 'BYTE_COLOR', 'CORNER')
            for item in tint.data:
                item.color = TINT.get(role, (1.0, 1.0, 1.0, 1.0))
            mesh.materials.append(materials[role])
            obj = bpy.data.objects.new(f'{name} {role}', mesh)
            bpy.context.scene.collection.objects.link(obj)
            if parent is not None:
                obj.parent = parent
                obj.matrix_parent_inverse = parent.matrix_world.inverted()
            made.append(obj)
        return made


def empty(name, at):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = xyz(*at)
    obj.empty_display_type = 'PLAIN_AXES'
    obj.empty_display_size = 0.04
    return obj


def framed_field(mould, x0, x1, h0, h1, depth, thick, stile=0.085, top=0.095, bottom=0.16, mid=None, mid_rail=0.14):
    """Stiles and rails of one framed leaf or cheek, between x0 and x1 and heights h0 and h1."""
    centre_x, tall = (x0 + x1) / 2, h1 - h0
    for x in (x0 + stile / 2, x1 - stile / 2):
        mould.box('oak', (stile, thick, tall), (x, depth, (h0 + h1) / 2), 0.003)
    inner = x1 - x0 - 2 * stile
    mould.box('oak', (inner, thick, top), (centre_x, depth, h1 - top / 2), 0.003, turn=True)
    mould.box('oak', (inner, thick, bottom), (centre_x, depth, h0 + bottom / 2), 0.003, turn=True)
    if mid is not None:
        mould.box('oak', (inner, thick, mid_rail), (centre_x, depth, mid), 0.003, turn=True)
    return x0 + stile, x1 - stile


def recessed_panel(mould, x0, x1, h0, h1, depth, thick, front=1):
    """A panel set back in its frame behind a stepped 12 mm moulding on the face looking at `front`."""
    centre_x, centre_h = (x0 + x1) / 2, (h0 + h1) / 2
    face = depth + front * (thick / 2)
    mould.box('oak', (x1 - x0, thick * 0.4, h1 - h0), (centre_x, depth, centre_h), 0.0)
    for inset, back in ((0.0, 0.004), (0.012, 0.012)):
        size = 0.012
        d = face - front * (back + size / 2)
        mould.box('oak', (x1 - x0 - 2 * inset, size, size), (centre_x, d, h1 - inset - size / 2), 0.002, turn=True)
        mould.box('oak', (x1 - x0 - 2 * inset, size, size), (centre_x, d, h0 + inset + size / 2), 0.002, turn=True)
        mould.box('oak', (size, size, h1 - h0 - 2 * inset - 2 * size), (x0 + inset + size / 2, d, centre_h), 0.002)
        mould.box('oak', (size, size, h1 - h0 - 2 * inset - 2 * size), (x1 - inset - size / 2, d, centre_h), 0.002)


def glazed_field(mould, x0, x1, h0, h1, depth, thick):
    """Reeded glass seated in a rebate, held by mitred beads on both faces."""
    centre_x, centre_h = (x0 + x1) / 2, (h0 + h1) / 2
    mould.box('reeded', (x1 - x0, 0.006, h1 - h0), (centre_x, depth, centre_h))
    bead = 0.014
    for side in (-1, 1):
        d = depth + side * (0.003 + bead / 2)
        mould.box('oak', (x1 - x0, bead, bead), (centre_x, d, h1 - bead / 2), 0.003, turn=True)
        mould.box('oak', (x1 - x0, bead, bead), (centre_x, d, h0 + bead / 2), 0.003, turn=True)
        mould.box('oak', (bead, bead, h1 - h0 - 2 * bead), (x0 + bead / 2, d, centre_h), 0.003)
        mould.box('oak', (bead, bead, h1 - h0 - 2 * bead), (x1 - bead / 2, d, centre_h), 0.003)
    # One glazing bar divides the light, as on the corridor's office doors.
    mould.box('oak', (0.022, thick * 0.5, h1 - h0), (centre_x, depth, centre_h), 0.003)


def finger_cup(mould, x, height, face):
    """A recessed vertical brass cup, 38 by 145 mm: a flanged rim round a dished back."""
    wide, tall, rim, deep = 0.038, 0.145, 0.006, 0.012
    mould.box('brass', (wide + 2 * rim, 0.002, rim), (x, face + 0.001, height + tall / 2 + rim / 2), 0.0008)
    mould.box('brass', (wide + 2 * rim, 0.002, rim), (x, face + 0.001, height - tall / 2 - rim / 2), 0.0008)
    mould.box('brass', (rim, 0.002, tall), (x - wide / 2 - rim / 2, face + 0.001, height), 0.0008)
    mould.box('brass', (rim, 0.002, tall), (x + wide / 2 + rim / 2, face + 0.001, height), 0.0008)
    mould.box('brass', (wide, 0.002, tall), (x, face - deep, height))
    mould.box('brass', (0.002, deep, tall), (x - wide / 2, face - deep / 2, height))
    mould.box('brass', (0.002, deep, tall), (x + wide / 2, face - deep / 2, height))
    mould.box('brass', (wide, deep, 0.002), (x, face - deep / 2, height + tall / 2))
    mould.box('brass', (wide, deep, 0.002), (x, face - deep / 2, height - tall / 2))


def build_leaf(side, materials, parent):
    mould = Mould()
    centre = side * LEAF_CENTRE
    x0, x1 = centre - LEAF / 2, centre + LEAF / 2
    mid = 1.0
    inner0, inner1 = framed_field(mould, x0, x1, 0.012, HEIGHT - 0.004, LEAF_DEPTH, LEAF_THICK, mid=mid)
    recessed_panel(mould, inner0, inner1, 0.172, mid - 0.07, LEAF_DEPTH, LEAF_THICK, 1)
    glazed_field(mould, inner0, inner1, mid + 0.07, HEIGHT - 0.099, LEAF_DEPTH, LEAF_THICK)
    face = LEAF_DEPTH + LEAF_THICK / 2
    # The cup sits in the meeting stile, where a hand reaches for it.
    finger_cup(mould, centre - side * (LEAF / 2 - 0.0425), 1.05, face)
    mould.box('brass', (0.03, 0.002, 0.11), (centre - side * (LEAF / 2 - 0.0425), LEAF_DEPTH - LEAF_THICK / 2 - 0.001, 1.05), 0.0008)
    # Two hangers carry the leaf from the track: a strap, a saddle and a wheel each.
    for offset in (-0.36, 0.36):
        x = centre + offset
        mould.box('iron', (0.045, 0.006, 0.2), (x, LEAF_DEPTH + 0.006, HEIGHT + 0.07), 0.002)
        mould.rod('iron', 0.036, (x, LEAF_DEPTH - 0.004, HEIGHT + 0.185), (x, LEAF_DEPTH + 0.014, HEIGHT + 0.185), 18)
        mould.rod('brass', 0.011, (x, LEAF_DEPTH - 0.008, HEIGHT + 0.185), (x, LEAF_DEPTH + 0.02, HEIGHT + 0.185), 10)
        for h in (HEIGHT - 0.02, HEIGHT + 0.04):
            mould.rod('brass', 0.005, (x, LEAF_DEPTH + 0.009, h), (x, LEAF_DEPTH + 0.012, h), 8)
    if side < 0:
        # One small enamel repair tab, four pins, low on the left leaf.
        tab_x, tab_h = centre + 0.2, 0.34
        mould.box('paint', (0.07, 0.002, 0.04), (tab_x, face + 0.001, tab_h), 0.0008)
        for dx in (-0.028, 0.028):
            for dh in (-0.013, 0.013):
                mould.rod('brass', 0.0025, (tab_x + dx, face + 0.002, tab_h + dh), (tab_x + dx, face + 0.0032, tab_h + dh), 6)
    return mould.finish('OutlineDoor ' + ('Left' if side < 0 else 'Right') + '-Leaf', parent, materials)


def build_frame(materials):
    mould = Mould()
    span = WIDTH * 2
    # The blackened track and its head casing run the full width of both pockets.
    mould.box('iron', (span + 0.1, 0.008, 0.04), (0, LEAF_DEPTH - 0.004, HEIGHT + 0.215), 0.002, turn=True)
    for x in (-2.1, -1.4, -0.7, 0.0, 0.7, 1.4, 2.1):
        mould.rod('iron', 0.008, (x, LEAF_DEPTH - 0.04, HEIGHT + 0.215), (x, LEAF_DEPTH - 0.004, HEIGHT + 0.215), 8)
    mould.box('oak', (span + 0.24, 0.03, 0.1), (0, CHEEK_DEPTH + 0.015, HEIGHT + 0.3), 0.004, turn=True)
    mould.box('oak', (span + 0.28, 0.045, 0.03), (0, CHEEK_DEPTH + 0.0225, HEIGHT + 0.365), 0.008, turn=True)
    # A floor guide keeps the leaves' feet in line.
    mould.box('iron', (span, 0.012, 0.012), (0, LEAF_DEPTH + LEAF_THICK / 2 + 0.01, 0.006), 0.002, turn=True)
    for x in (-2.0, -1.2, -0.4, 0.4, 1.2, 2.0):
        mould.rod('brass', 0.004, (x, LEAF_DEPTH + LEAF_THICK / 2 + 0.01, 0.012), (x, LEAF_DEPTH + LEAF_THICK / 2 + 0.01, 0.0135), 6)

    for side in (-1, 1):
        x0, x1 = side * WIDTH / 2, side * WIDTH
        low, high = min(x0, x1), max(x0, x1)
        # A fixed panelled cheek stands in front of each pocket; the leaf slides behind it.
        inner0, inner1 = framed_field(mould, low, high, 0.0, HEIGHT + 0.25, CHEEK_DEPTH, 0.03, stile=0.1, top=0.1, bottom=0.16, mid=1.0, mid_rail=0.12)
        recessed_panel(mould, inner0, inner1, 0.16, 0.94, CHEEK_DEPTH, 0.03, 1)
        recessed_panel(mould, inner0, inner1, 1.06, HEIGHT + 0.15, CHEEK_DEPTH, 0.03, 1)
        # The architrave returns down the pocket's outer end.
        mould.box('oak', (0.1, 0.045, HEIGHT + 0.35), (side * (WIDTH + 0.05), CHEEK_DEPTH + 0.0225, (HEIGHT + 0.35) / 2), 0.008)
        # A jamb lining finishes the opening's edge.
        mould.box('oak', (0.02, 0.11, HEIGHT + 0.25), (side * (WIDTH / 2 + 0.01), 0.0, (HEIGHT + 0.25) / 2), 0.003)

    # The house plaque, 280 by 90 mm bone enamel on the right cheek, with the maker's credit below the name.
    plaque_x, plaque_h = WIDTH * 0.75, 1.55
    face = CHEEK_DEPTH + 0.015
    mould.box('paint', (0.28, 0.004, 0.09), (plaque_x, face + 0.008, plaque_h), 0.0015)
    for dx in (-0.128, 0.128):
        mould.rod('brass', 0.004, (plaque_x + dx, face + 0.01, plaque_h), (plaque_x + dx, face + 0.0115, plaque_h), 8)
    mould.text('THE OUTLINE ROOM', plaque_x, face + 0.0104, plaque_h + 0.014, 0.022)
    mould.text('MACHINE-MADE · CODEX / OPENAI', plaque_x, face + 0.0104, plaque_h - 0.024, 0.0095)
    return mould.finish('OutlineDoor Frame', None, materials)


def build(output):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.fonts):
        for block in list(datablocks):
            if block.users == 0:
                datablocks.remove(block)

    materials = {}
    for role in ROLES:
        material = bpy.data.materials.new('role:' + role)
        material.use_nodes = True
        materials[role] = material

    left_leaf = empty('OutlineDoorLeafLeft', (-LEAF_CENTRE, 0, 0))
    right_leaf = empty('OutlineDoorLeafRight', (LEAF_CENTRE, 0, 0))
    bpy.context.view_layer.update()
    build_frame(materials)
    build_leaf(-1, materials, left_leaf)
    build_leaf(1, materials, right_leaf)

    bpy.context.view_layer.update()
    triangles = sum(sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons) for obj in bpy.context.scene.objects if obj.type == 'MESH')
    if triangles > TRIANGLE_LIMIT:
        raise RuntimeError(f'Outline Room door exceeds {TRIANGLE_LIMIT:,} triangles: {triangles:,}')
    print(f'OUTLINE_DOOR_TRIANGLES {triangles}', flush=True)

    bpy.ops.object.select_all(action='SELECT')
    bpy.context.view_layer.objects.active = bpy.context.selected_objects[0]
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(output),
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_extras=False,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True,
        export_image_format='NONE',
        use_selection=False,
    )
    print('OUTLINE_DOOR_SOURCE', os.path.abspath(output), flush=True)


args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if not args:
    raise RuntimeError('Usage: build.py -- <door.glb>')
os.makedirs(os.path.dirname(os.path.abspath(args[0])), exist_ok=True)
build(args[0])
