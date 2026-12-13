"""Build the deterministic Great Atrium source stage. Usage: blender -b --python build.py -- <source.glb>.

Surfaces leave this file in three kinds, as in the Outline Room (scripts/blender/rooms/annex-codex):
propkit recipes baked with ambient occlusion and wear into two shared atlases (the fittings under
the lamps, and the hall round them), plain materials kept out of the atlases (lettering, joints,
glass, lamp glass and the instanced roof), and vertex tones that vary boards and flags. Set
GA_VALUE_STUDY=1 to skip the atlas bakes and export the flat palette alone.

The room's bake runner takes a self-contained model with no image in it, and pruning drops the
texture coordinates of a material that has none. So the atlases are written beside the model, as
WebP files in the room's assets, and each baked face carries its place in its atlas as the corner
attribute `_ATLAS` (Blender's own orientation: the origin at the image's lower left). The runtime
binds the files to the two materials named `GA Atlas Fittings` and `GA Atlas Hall`.
"""
import bpy
import bmesh
import numpy as np
import json
import math
import os
import random
import shutil
import subprocess
import sys
from mathutils import Matrix, Vector


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(SCRIPT_DIR, '../../props')))
from propkit import bake as bakemod, mats  # noqa: E402

VALUE_STUDY = os.environ.get('GA_VALUE_STUDY', '0') == '1'
WEBP_QUALITY = int(os.environ.get('GA_WEBP_QUALITY', '80'))
# The runtime's lamps are direct lights, which no occlusion map dims: this share of the baked
# occlusion is multiplied into the base colour, so a crevice stays dark under the pendant too.
OCCLUSION_IN_BASE = 0.6
ATLAS_SIZE = {'fittings': int(os.environ.get('GA_ATLAS', '2048')), 'hall': int(os.environ.get('GA_HALL_ATLAS', '2048'))}
ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, '../../../..'))
RIG_PATH = os.path.join(ROOT, 'apps/web/src/chambers/great-atrium/rig.json')
ASSET_DIR = os.path.join(ROOT, 'apps/web/src/chambers/great-atrium/assets')

# Lettering repeats the room's on-screen copy (apps/web/src/chambers/great-atrium/copy.ts); the
# model test compares these strings with it.
PLATE_TITLE = 'GREAT ATRIUM - ROUTING AND SUPPORT SECTION'
EXIT_MARGIN = 'WAY OUT: CORRIDOR'
DEST_EXCHANGE = 'THE EXCHANGE'
DEST_TOMORROW = 'TOMORROW ENGINE'
DEST_OFFICE = 'CERTIFICATION OFFICE - ROUTING TRAY'

# Text lies in the XY plane and reads along +X. These turn it to face a viewer on the named side.
FACING = {
    'up': Matrix.Identity(4),
    'south': Matrix.Rotation(math.pi / 2, 4, 'X'),
    'north': Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X'),
    'east': Matrix.Rotation(math.pi / 2, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X'),
    'west': Matrix.Rotation(-math.pi / 2, 4, 'Z') @ Matrix.Rotation(math.pi / 2, 4, 'X'),
}
AXIS = {
    'Z': Matrix.Identity(4),
    'X': Matrix.Rotation(math.pi / 2, 4, 'Y'),
    'Y': Matrix.Rotation(-math.pi / 2, 4, 'X'),
}


def material(name, colour, roughness=0.65, metallic=0.0, emission=None, strength=0.0):
    result = bpy.data.materials.new(name)
    result.diffuse_color = (*colour, 1.0)
    result.use_nodes = True
    shader = result.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*colour, 1.0)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    if emission:
        shader.inputs['Emission Color'].default_value = (*emission, 1.0)
        shader.inputs['Emission Strength'].default_value = strength
    return result


class Node:
    """One exported mesh node. Parts are authored in fabrication XYZ and joined by material."""

    def __init__(self, name, tones=False):
        self.name = name
        self.tones = tones
        self.bm = bmesh.new()
        self.materials = []
        if tones:
            self.bm.loops.layers.float_color.new('Col')

    def slot(self, mat):
        if mat not in self.materials:
            self.materials.append(mat)
        return self.materials.index(mat)

    def emit(self, part, mat, tone=1.0, smooth=False, vtone=None):
        """`tone` shades a part, or each face when callable; `vtone` shades each vertex and blends across faces."""
        index = self.slot(mat)
        for face in part.faces:
            face.material_index = index
            face.smooth = smooth
        if smooth:
            for edge in part.edges:
                if len(edge.link_faces) == 2 and edge.calc_face_angle(0.0) > 0.62:
                    edge.smooth = False
        if self.tones:
            layer = part.loops.layers.float_color.new('Col')
            for face in part.faces:
                value = tone(face) if callable(tone) else tone
                for loop in face.loops:
                    if vtone is not None:
                        value = vtone(loop.vert)
                    loop[layer] = (value, value, value, 1.0)
        mesh = bpy.data.meshes.new('part')
        part.to_mesh(mesh)
        part.free()
        self.bm.from_mesh(mesh)
        bpy.data.meshes.remove(mesh)

    def box(self, size, at, mat, bevel=0.0, rz=0.0, tone=1.0, matrix=None):
        if min(size) <= 0:
            raise ValueError(f'{self.name}: box dimensions must be positive')
        part = bmesh.new()
        bmesh.ops.create_cube(part, size=1.0)
        bmesh.ops.scale(part, vec=Vector(size), verts=part.verts)
        if bevel > 0:
            width = min(bevel, min(size) * 0.45)
            bmesh.ops.bevel(part, geom=list(part.edges), offset=width, offset_type='OFFSET', segments=1,
                            profile=0.5, affect='EDGES', clamp_overlap=True)
        transform = matrix if matrix is not None else Matrix.Translation(Vector(at)) @ Matrix.Rotation(math.radians(rz), 4, 'Z')
        bmesh.ops.transform(part, matrix=transform, verts=part.verts)
        self.emit(part, mat, tone)

    def cyl(self, radius, depth, at, mat, axis='Z', segments=16, top=None, tone=1.0, matrix=None):
        part = bmesh.new()
        bmesh.ops.create_cone(part, cap_ends=True, cap_tris=False, segments=segments,
                              radius1=radius, radius2=radius if top is None else top, depth=depth)
        transform = matrix if matrix is not None else Matrix.Translation(Vector(at)) @ AXIS[axis]
        bmesh.ops.transform(part, matrix=transform, verts=part.verts)
        self.emit(part, mat, tone, smooth=True)

    def lathe(self, profile, at, aim, mat, segments=24, tones=None):
        """A surface of revolution about `aim` from `at`: `profile` is (radius, distance along the axis).
        `tones` gives each ring of the profile its tone, blended between rings."""
        part = bmesh.new()
        place = Matrix.Translation(Vector(at)) @ Vector(aim).normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4()
        rings, tone_of = [], {}
        for index, (radius, along) in enumerate(profile):
            if radius <= 1e-9:
                ring = [part.verts.new(place @ Vector((0.0, 0.0, along)))]
            else:
                ring = [part.verts.new(place @ Vector((math.cos(math.tau * step / segments) * radius, math.sin(math.tau * step / segments) * radius, along)))
                        for step in range(segments)]
            for vert in ring:
                tone_of[vert] = tones[index] if tones else 1.0
            rings.append(ring)
        for low, high in zip(rings, rings[1:]):
            for step in range(segments):
                after = (step + 1) % segments
                if len(low) == 1 and len(high) == 1:
                    continue
                if len(low) == 1:
                    part.faces.new((low[0], high[step], high[after]))
                elif len(high) == 1:
                    part.faces.new((low[step], low[after], high[0]))
                else:
                    part.faces.new((low[step], low[after], high[after], high[step]))
        bmesh.ops.recalc_face_normals(part, faces=part.faces)
        self.emit(part, mat, smooth=True, vtone=(lambda vert: tone_of[vert]) if tones else None)

    def rod(self, start, end, radius, mat, segments=10, top=None):
        a, b = Vector(start), Vector(end)
        delta = b - a
        if delta.length < 1e-6:
            raise ValueError(f'{self.name}: rod endpoints must be distinct')
        turn = delta.to_track_quat('Z', 'Y').to_matrix().to_4x4()
        self.cyl(radius, delta.length, None, mat, segments=segments, top=top,
                 matrix=Matrix.Translation((a + b) / 2) @ turn)

    def ball(self, radius, at, mat, scale=(1.0, 1.0, 1.0), segments=12, rings=8):
        part = bmesh.new()
        bmesh.ops.create_uvsphere(part, u_segments=segments, v_segments=rings, radius=radius)
        bmesh.ops.scale(part, vec=Vector(scale), verts=part.verts)
        bmesh.ops.translate(part, vec=Vector(at), verts=part.verts)
        self.emit(part, mat, smooth=True)

    def torus(self, centre, major, minor, mat, axis='Y', major_segments=16, minor_segments=6):
        part = bmesh.new()
        rings = []
        for i in range(major_segments):
            theta = math.tau * i / major_segments
            ring = []
            for j in range(minor_segments):
                phi = math.tau * j / minor_segments
                reach = major + minor * math.cos(phi)
                ring.append(part.verts.new((math.sin(theta) * reach, math.cos(theta) * reach, minor * math.sin(phi))))
            rings.append(ring)
        for i in range(major_segments):
            for j in range(minor_segments):
                part.faces.new((rings[i][j], rings[(i + 1) % major_segments][j],
                                rings[(i + 1) % major_segments][(j + 1) % minor_segments], rings[i][(j + 1) % minor_segments]))
        bmesh.ops.recalc_face_normals(part, faces=part.faces)
        bmesh.ops.transform(part, matrix=Matrix.Translation(Vector(centre)) @ AXIS[axis], verts=part.verts)
        self.emit(part, mat, smooth=True)

    def poly(self, points, mat, tone=1.0):
        part = bmesh.new()
        part.faces.new([part.verts.new(point) for point in points])
        self.emit(part, mat, tone)

    def mesh(self, vertices, faces, mat, tone=1.0, smooth=False):
        part = bmesh.new()
        made = [part.verts.new(vertex) for vertex in vertices]
        for face in faces:
            part.faces.new([made[index] for index in face])
        bmesh.ops.recalc_face_normals(part, faces=part.faces)
        self.emit(part, mat, tone, smooth)

    def text(self, value, at, size, mat, face='up', align='CENTER', rz=0.0, lift=0.0006):
        """Flat raised lettering, upright for a viewer on the `face` side. Never mirrored."""
        curve = bpy.data.curves.new('lettering', 'FONT')
        curve.body = value
        curve.size = size
        curve.align_x = align
        curve.align_y = 'CENTER'
        curve.resolution_u = 2
        curve.extrude = lift
        holder = bpy.data.objects.new('lettering', curve)
        bpy.context.scene.collection.objects.link(holder)
        graph = bpy.context.evaluated_depsgraph_get()
        mesh = bpy.data.meshes.new_from_object(holder.evaluated_get(graph))
        part = bmesh.new()
        part.from_mesh(mesh)
        bpy.data.meshes.remove(mesh)
        bpy.data.objects.remove(holder)
        bpy.data.curves.remove(curve)
        turn = Matrix.Rotation(math.radians(rz), 4, 'Z') @ FACING[face]
        bmesh.ops.transform(part, matrix=Matrix.Translation(Vector(at)) @ turn, verts=part.verts)
        self.emit(part, mat)

    def build(self, parent, origin=(0.0, 0.0, 0.0), parent_origin=(0.0, 0.0, 0.0), dynamic=False, values=None, local=False):
        """`origin` is the node's own origin in fabrication space; `parent_origin` is its parent's.
        Parts are authored in fabrication space unless `local` says they are already about the origin."""
        if not self.bm.faces:
            raise ValueError(f'{self.name} has no geometry')
        if not local:
            bmesh.ops.translate(self.bm, vec=-Vector(origin), verts=self.bm.verts)
        mesh = bpy.data.meshes.new(self.name + '_Mesh')
        self.bm.to_mesh(mesh)
        self.bm.free()
        for mat in self.materials:
            mesh.materials.append(mat)
        if self.tones:
            mesh.color_attributes.active_color = mesh.color_attributes['Col']
            # The exporter writes the attribute marked for render, not the one active for editing.
            mesh.color_attributes.render_color_index = mesh.color_attributes.find('Col')
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = parent
        obj.location = Vector(origin) - Vector(parent_origin)
        if dynamic:
            obj['bake'] = 'dynamic'
        for key, value in (values or {}).items():
            obj[key] = value
        return obj


def empty(name, parent, position=(0.0, 0.0, 0.0), dynamic=False, values=None):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = position
    obj.empty_display_type = 'PLAIN_AXES'
    obj.empty_display_size = 0.04
    if dynamic:
        obj['bake'] = 'dynamic'
    for key, value in (values or {}).items():
        obj[key] = value
    return obj


def midpoint_by_length(points, fraction=0.5):
    segments = []
    total = 0.0
    for first, second in zip(points, points[1:]):
        length = math.sqrt(sum((second[index] - first[index]) ** 2 for index in range(3)))
        segments.append((first, second, length))
        total += length
    if total <= 0:
        raise ValueError('Stroke path must have positive length')
    remaining = total * fraction
    for first, second, length in segments:
        if remaining <= length:
            blend = remaining / length
            return [first[index] + (second[index] - first[index]) * blend for index in range(3)]
        remaining -= length
    return list(points[-1])


def validate_rig(rig):
    batches = {batch['name']: batch for batch in rig['instances']['batches']}
    expected_counts = {'GA_Squares_A': 1024, 'GA_Squares_B': 1024, 'GA_Straps': 64, 'GA_Rivets': 4096}
    if {name: batches[name]['count'] for name in expected_counts} != expected_counts:
        raise RuntimeError('Great Atrium instanced batch counts changed')
    if len(rig['runtimeLights']) != rig['budget']['runtimeLights']:
        raise RuntimeError('Great Atrium runtime lights do not match the rig budget')
    if rig['supportGeometry']['contactToleranceMm'] > 1:
        raise RuntimeError('Great Atrium support contacts must stay within one millimetre')
    grid = rig['instances']['supportMap']
    if len(grid['cells']) != 8 or any(len(row) != 8 for row in grid['cells']):
        raise RuntimeError('Great Atrium square support map must be an 8 by 8 grid')
    node_names = set(rig['modelNodes']['required']) | set(rig['modelNodes']['auxiliary'])
    for batch in rig['instances']['batches']:
        if batch['name'] not in node_names:
            raise RuntimeError(f"Required batch node missing from rig: {batch['name']}")
        if batch['prototype'] not in rig['instances']['prototypes']:
            raise RuntimeError(f"Unknown prototype for {batch['name']}")
    for name, pivot in rig['pivots'].items():
        if name not in node_names or pivot['axis'] not in ('X', 'Y', 'Z') or len(pivot['position']) != 3:
            raise RuntimeError(f'Invalid rig pivot: {name}')
    for child, parent in rig['modelNodes']['parentContracts'].items():
        if child not in node_names or parent not in node_names:
            raise RuntimeError(f'Invalid model parent contract: {child} -> {parent}')


def wall_box(node, origin, along, outward, u, n, z, size, mat, bevel=0.0, tone=1.0):
    """A box on a wall: `u` metres along it, standing `n` proud of it, centred at height `z`."""
    centre = (origin[0] + along[0] * u + outward[0] * n, origin[1] + along[1] * u + outward[1] * n, z)
    extent = (size[0], size[1], size[2]) if abs(along[0]) > 0.5 else (size[1], size[0], size[2])
    node.box(extent, centre, mat, bevel, tone=tone)


def wainscot(node, origin, along, outward, length, oak, oak_dark, rng, height=1.4, module=0.94):
    """Oak panelling: a skirting, stiles, raised fields that vary in tone, a top rail and a cap."""
    # The backing is one face: nothing behind the panelling is built.
    a = (origin[0] + outward[0] * 0.012, origin[1] + outward[1] * 0.012)
    b = (a[0] + along[0] * length, a[1] + along[1] * length)
    quad = [(a[0], a[1], 0.0), (b[0], b[1], 0.0), (b[0], b[1], height), (a[0], a[1], height)]
    if along[0] * outward[1] - along[1] * outward[0] > 0:
        quad.reverse()
    node.poly(quad, oak_dark)
    wall_box(node, origin, along, outward, length / 2, 0.022, 0.09, (length, 0.044, 0.18), oak_dark, 0.01)
    wall_box(node, origin, along, outward, length / 2, 0.02, height - 0.06, (length, 0.04, 0.12), oak, 0.008)
    wall_box(node, origin, along, outward, length / 2, 0.035, height + 0.025, (length, 0.07, 0.05), oak, 0.012)
    count = max(1, round(length / module))
    step = length / count
    for index in range(count + 1):
        wall_box(node, origin, along, outward, min(length - 0.055, max(0.055, index * step)), 0.02, (height + 0.06) / 2,
                 (0.11, 0.04, height - 0.3), oak, 0.006)
    for index in range(count):
        wall_box(node, origin, along, outward, (index + 0.5) * step, 0.018, (height + 0.06) / 2,
                 (step - 0.25, 0.024, height - 0.46), oak, 0.014, tone=rng.uniform(0.8, 1.08))


# The flat palette's materials that become propkit recipes, by name. Albedos are greyed and low: a
# rendered surface lands far below its swatch, and a metal that only mirrors a dark hall reads black,
# so the plate and the cover are patinated and take the lamp's pool as a diffuse surface does.
def recipes():
    return {
        'GA Bronze': mats.painted('patinated bronze', color='#584C3E', age=0.55, seed=811, roughness=0.5, substrate='#7C684C', chip_amount=0.3,
                                  variation=0.14, scuffs=0.5, smudge=0.4, rough_range=(0.4, 0.62)),
        'GA Plate Brass': mats.painted('dulled plate brass', color='#6B5F4A', age=0.5, seed=812, roughness=0.48, substrate='#9C8C68', chip_amount=0.35,
                                       variation=0.12, scuffs=0.6, smudge=0.5, rough_range=(0.38, 0.6)),
        'GA Brass': mats.brass('aged brass', bright='#B9A06A', mid='#897044', dull='#665332', deep='#342B1D', age=0.45, seed=704,
                               rough_lo=0.36, rough_hi=0.54),
        'GA Iron': mats.lacquer('japanned iron', color='#212121', age=0.4, seed=721, roughness=0.5, under='#45423E', rub=0.24),
        'GA Cast Iron Paint': mats.painted('cast iron paint', color='#2B312E', age=0.55, seed=722, roughness=0.52, substrate='#4A4743', chip_amount=0.45,
                                           variation=0.1, scuffs=0.4, rough_range=(0.44, 0.64)),
        'GA Stone': mats.painted('honed stone', color='#4F5452', age=0.5, seed=731, roughness=0.86, substrate='#6A6C68', metal_substrate=False,
                                 chip_amount=0.2, variation=0.2, scuffs=0.5, rough_range=(0.74, 0.94), dust=0.3),
        'GA Plaster': mats.painted('lime plaster', color='#77776B', age=0.55, seed=732, roughness=0.93, substrate='#5C5B52', metal_substrate=False,
                                   chip_amount=0.18, variation=0.16, streaks=0.3, rough_range=(0.88, 0.97), dust=0.2),
        'GA Oak Top': mats.wood('table oak top', light='#6F665C', dark='#3B3732', axis='X', ring_freq=92.0, roughness=0.66, age=0.5, seed=714,
                                polish=0.14, pore=0.44, relief=0.024, edge_radius=0.004, edge_lift=0.2, rough_range=(0.56, 0.82)),
        'GA Oak': mats.wood('stained oak', light='#5A5047', dark='#322D28', axis='Z', ring_freq=90.0, roughness=0.68, age=0.5, seed=715,
                            polish=0.08, pore=0.42, relief=0.022, edge_lift=0.18, rough_range=(0.58, 0.84), dust=0.3),
        'GA Oak Dark': mats.wood('dark frame oak', light='#3F3832', dark='#24201C', axis='Z', ring_freq=96.0, roughness=0.7, age=0.5, seed=716,
                                 polish=0.06, pore=0.42, relief=0.022, edge_lift=0.16, rough_range=(0.6, 0.84), dust=0.3),
        'GA Paper': mats.paper('aged drawing paper', tone='#CFC3A6', age=0.5, seed=706, roughness=0.9),
        'GA Felt': mats.fabric('worn green baize', color='#4D5A49', age=0.5, seed=707, roughness=0.94, nap=0.55),
        'GA Leather': mats.painted('saddle leather', color='#4A3728', age=0.6, seed=741, roughness=0.7, substrate='#2C2019', metal_substrate=False,
                                   chip_amount=0.3, variation=0.16, scuffs=0.7, smudge=0.5, rough_range=(0.52, 0.8)),
        'GA Oxblood Leather': mats.painted('oxblood bookcloth', color='#4E3334', age=0.55, seed=745, roughness=0.66, substrate='#3A2E28',
                                           metal_substrate=False, chip_amount=0.3, variation=0.12, scuffs=0.5, rough_range=(0.54, 0.76)),
        'GA Enamel': mats.enamel('bone enamel', color='#D2CABB', chip_metal='#5F594D', age=0.4, seed=761, variation=0.07, dust=0.1, roughness=0.46),
        'GA Green Enamel': mats.enamel('bottle enamel', color='#33403B', chip_metal='#70736E', age=0.4, seed=703, variation=0.07, dust=0.1,
                                       roughness=0.5, rough_range=(0.44, 0.6), chip_amount=0.35, rust=0.1),
        'GA Terracotta': mats.painted('terracotta', color='#6E5040', age=0.6, seed=751, roughness=0.88, substrate='#4F3A30', metal_substrate=False,
                                      chip_amount=0.25, variation=0.18, rough_range=(0.8, 0.95), dust=0.3),
        'GA Pencil': mats.painted('pencil lacquer', color='#806334', age=0.45, seed=752, roughness=0.5, substrate='#6B5A45', metal_substrate=False,
                                  chip_amount=0.3, variation=0.08, rough_range=(0.42, 0.6)),
    }


# The fittings a lamp shows closely share the first atlas; the hall round them shares the second.
FITTINGS = {
    'GA_Table', 'GA_Plate', 'GA_LeftSheet', 'GA_MemoSlip', 'GA_OfficeClip', 'GA_ExchangeCard', 'GA_TomorrowHolder', 'GA_TicketSlip', 'GA_Felt',
    'GA_SupportSection', 'GA_Cover', 'GA_Catch', 'GA_CoverHingeBase', 'GA_CoverHingePin', 'GA_CoverHingeLeaf', 'GA_PencilShoe', 'GA_KeyExchange',
    'GA_KeyTomorrow', 'GA_KeyOfficeReturn', 'GA_DeskDressing', 'GA_ArmLedge', 'GA_ArmLamp', 'GA_Bracket', 'GA_BracketSheet', 'GA_Arm',
    'GA_LeatherFold', 'GA_LeatherPad', 'GA_Ledger', 'GA_BearingFoot', 'GA_InstalledShim', 'GA_ShimHighlight', 'GA_RepairLamp', 'GA_RepairTag',
    'GA_SpareShim', 'GA_Bench', 'GA_BenchPage', 'GA_BenchClip', 'GA_BenchSconce', 'GA_TableLamp', 'GA_Foreground',
}


def unwrap_and_pack(parts, baked, size, margin_px):
    """Gives each part an area-weighted cell of one shared atlas, then projects the part's atlas faces
    into it at one scale along both axes (the Outline Room's packing). The gap between a part's own
    charts is set in texels of its cell: a share of the cell would shrink the charts of a part with
    hundreds of small faces to nothing. Faces in a plain material keep no chart."""
    settings = bpy.context.scene.tool_settings
    settings.use_uv_select_sync = True
    wanted_of = {obj: {index for index, slot in enumerate(obj.material_slots) if slot.material in baked} for obj in parts}
    # A cell grows more slowly than its part's area: the walls and the floor are broad and stand in
    # the dark, and a column or a chest beside them must still get texels enough to hold its edges.
    areas = {obj: max(sum(polygon.area for polygon in obj.data.polygons if polygon.material_index in wanted_of[obj]), 1e-8) ** 0.62 for obj in parts}
    total = sum(areas.values())
    minimum = max(16 / size, margin_px / size * 2.0)
    gap = max(2 / size, margin_px / size)
    order = sorted(parts, key=lambda obj: areas[obj], reverse=True)

    def arrange(scale):
        x = y = row = 0.0
        placed = []
        for obj in order:
            side = max(minimum, math.sqrt(areas[obj] / total * 0.7) * scale)
            if x + side > 1.0 + 1e-8:
                x, y, row = 0.0, y + row + gap, 0.0
            if y + side > 1.0 + 1e-8:
                return None
            placed.append((obj, x, y, side))
            x += side + gap
            row = max(row, side)
        return placed

    placed = next((layout for factor in (1.12, 1.08, 1.04, 1.0, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82, 0.79, 0.76, 0.73, 0.7, 0.66, 0.62, 0.58, 0.54, 0.5)
                   if (layout := arrange(factor)) is not None), None)
    if placed is None:
        raise RuntimeError('Could not fit the parts in the shared atlas')
    inset = max(2 / size, min(margin_px, max(4, size // 128)) / size)
    for obj, x, y, side in placed:
        mesh = obj.data
        wanted = wanted_of[obj]
        layer = mesh.uv_layers.get('UVMap') or mesh.uv_layers.new(name='UVMap')
        mesh.uv_layers.active = layer
        layer.active_render = True
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode='EDIT')
        work = bmesh.from_edit_mesh(mesh)
        for face in work.faces:
            face.select_set(face.material_index in wanted)
        work.select_flush_mode()
        bmesh.update_edit_mesh(mesh)
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
        # Three texels between a part's charts, whatever the cell's size.
        bpy.ops.uv.pack_islands(rotate=True, margin_method='ADD', margin=min(0.02, 3.0 / max(8.0, side * size)), shape_method='AABB')
        bpy.ops.object.mode_set(mode='OBJECT')
        # Leaving edit mode rebuilds the mesh's layers: read the map afresh, never through the old handle.
        layer = mesh.uv_layers['UVMap']
        for polygon in mesh.polygons:
            if polygon.material_index not in wanted:
                for loop in polygon.loop_indices:
                    layer.data[loop].uv = (0.0, 0.0)
        loops = [loop for polygon in mesh.polygons if polygon.material_index in wanted for loop in polygon.loop_indices]
        coords = {loop: layer.data[loop].uv.copy() for loop in loops}
        lo_u, hi_u = min(v.x for v in coords.values()), max(v.x for v in coords.values())
        lo_v, hi_v = min(v.y for v in coords.values()), max(v.y for v in coords.values())
        if hi_u - lo_u < 1e-8 or hi_v - lo_v < 1e-8:
            raise RuntimeError(f'UV pack produced a degenerate chart on {obj.name}')
        scale = (side - 2 * inset) / max(hi_u - lo_u, hi_v - lo_v)
        for loop, value in coords.items():
            layer.data[loop].uv = (x + inset + (value.x - lo_u) * scale, y + inset + (value.y - lo_v) * scale)
        # A broad face must come out broad in the map: a board crushed to a texel bakes black.
        flat = 0
        for polygon in mesh.polygons:
            if polygon.material_index not in wanted or polygon.area < 0.02:
                continue
            points = [layer.data[loop].uv for loop in polygon.loop_indices]
            flat += max((a - b).length for a in points for b in points) < 2.0 / size
        if flat:
            raise RuntimeError(f'{obj.name} has {flat} broad faces with no room in the atlas')


def write_webp(source, target):
    """Encodes a baked map with the cwebp the bake runner already needs. Blender's own writer keeps no quality setting."""
    cwebp = os.environ.get('CWEBP') or shutil.which('cwebp') or '/opt/homebrew/bin/cwebp'
    done = subprocess.run([cwebp, '-quiet', '-q', str(WEBP_QUALITY), '-m', '6', '-sharp_yuv', source, '-o', target])
    if done.returncode != 0 or not os.path.getsize(target):
        raise RuntimeError(f'No atlas was written at {target}')


def bake_atlases(objects):
    """Swaps the flat palette for propkit recipes, bakes them with ambient occlusion into two shared
    atlases, and leaves each baked slot on its atlas's shipping material. Plain slots stay as they are."""
    recipe = recipes()
    baked = set(recipe.values())
    groups = {'fittings': [], 'hall': []}
    for obj in objects:
        if obj.get('instancePrototype') is not None:
            continue
        swapped = False
        for slot in obj.material_slots:
            if slot.material and slot.material.name in recipe:
                slot.material = recipe[slot.material.name]
                swapped = True
        if swapped:
            groups['fittings' if obj.name in FITTINGS else 'hall'].append(obj)
    work = os.path.join(bpy.app.tempdir, 'great-atrium-atlas')
    os.makedirs(work, exist_ok=True)
    for name, parts in groups.items():
        size = ATLAS_SIZE[name]
        unwrap_and_pack(parts, baked, size, margin_px=2 * max(4, size // 128) + 2)
        maps = bakemod.bake_atlas(parts, size, work, 'atrium-' + name, ao_distance=0.25, samples=24, ao_samples=64, floor=False)
        maps['base'] = maps['base'] * (1.0 - (1.0 - np.clip(maps['ao'], 0.0, 1.0))[..., None] * OCCLUSION_IN_BASE)
        paths = bakemod.save_textures(maps, work, 'atrium-' + name, ao_strength=0.5)
        # The hall stands in the dark: its base colour alone is shipped. The fittings keep their
        # packed occlusion, roughness and metal. No recipe here has relief enough to fill a normal map.
        write_webp(paths['basecolor'], os.path.join(ASSET_DIR, f'atlas-{name}-base.webp'))
        if name == 'fittings':
            write_webp(paths['orm'], os.path.join(ASSET_DIR, f'atlas-{name}-orm.webp'))
        shipping = bpy.data.materials.new('GA Atlas ' + name.capitalize())
        shipping.use_nodes = True
        shader = shipping.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = (0.09, 0.08, 0.07, 1.0)
        shader.inputs['Roughness'].default_value = 0.7
        for obj in parts:
            # Every baked slot becomes the one shipping material, in one slot: the exporter writes a
            # primitive, and the runtime a draw, for each slot.
            mesh = obj.data
            plain = []
            for slot in obj.material_slots:
                if slot.material not in baked and slot.material not in plain:
                    plain.append(slot.material)
            kept = [shipping] + plain
            index_of = [0 if slot.material in baked else 1 + plain.index(slot.material) for slot in obj.material_slots]
            # Clearing the slots resets every face to the first, so the new indices are set after it.
            moved = [index_of[polygon.material_index] for polygon in mesh.polygons]
            mesh.materials.clear()
            for mat in kept:
                mesh.materials.append(mat)
            mesh.polygons.foreach_set('material_index', moved)
            mesh.update()
            # The chart leaves as a named corner attribute, which pruning keeps; the map itself goes.
            layer = mesh.uv_layers['UVMap']
            values = [0.0] * (2 * len(mesh.loops))
            layer.data.foreach_get('uv', values)
            mesh.uv_layers.remove(layer)
            mesh.attributes.new('_ATLAS', 'FLOAT2', 'CORNER').data.foreach_set('vector', values)
        area = sum(polygon.area for obj in parts for polygon in obj.data.polygons)
        print(f'GA_ATLAS {name} {size}px parts={len(parts)} area={area:.1f}m2 about {size * math.sqrt(0.7 / max(area, 1e-6)):.0f} texels/m', flush=True)


def build(output_path):
    if bpy.app.version[:3] != (5, 2, 2):
        raise RuntimeError('Great Atrium source export requires Blender 5.2.2 LTS')
    with open(RIG_PATH, 'r', encoding='utf-8') as handle:
        rig = json.load(handle)
    validate_rig(rig)
    geometry = rig['supportGeometry']
    rng = random.Random(1907)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 64
    scene.render.resolution_y = 64
    scene.render.resolution_percentage = 100
    scene.render.fps = 30
    if scene.world is None:
        scene.world = bpy.data.worlds.new('GA World')
    channels = [int(rig['stage']['farBayColour'][index:index + 2], 16) / 255 for index in (1, 3, 5)]
    scene.world.color = tuple(value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in channels)

    root = empty('GA_Root', None, values={
        'roomSpace': 'great-atrium',
        'coordinateUnits': 'metres',
        'fabricationAxes': 'X right, Y into the bay, Z up',
        'runtimeConversion': '[x, z, -y]',
        'farBayColour': rig['stage']['farBayColour'],
    })

    # A value study in the house palette: greyed, low albedos that fall to black outside a lamp's
    # pool, with paper, bone enamel and worn brass the only surfaces that carry light.
    bronze = material('GA Bronze', (0.12, 0.08, 0.045), 0.42, 0.78)
    brass = material('GA Brass', (0.25, 0.162, 0.058), 0.36, 0.85)
    iron = material('GA Iron', (0.017, 0.015, 0.013), 0.58, 0.6)
    cast = material('GA Cast Iron Paint', (0.022, 0.03, 0.027), 0.5, 0.35)
    stone = material('GA Stone', (0.036, 0.04, 0.037), 0.86, 0.02)
    joint = material('GA Stone Joint', (0.012, 0.012, 0.011), 0.95, 0.0)
    plaster = material('GA Plaster', (0.184, 0.184, 0.147), 0.95, 0.0)
    soffit = material('GA Soffit', (0.02, 0.019, 0.017), 0.95, 0.0)
    oak = material('GA Oak', (0.09, 0.062, 0.04), 0.62, 0.02)
    oak_top = material('GA Oak Top', (0.11, 0.09, 0.07), 0.64, 0.02)
    plate_brass = material('GA Plate Brass', (0.17, 0.12, 0.05), 0.48, 0.2)
    oak_dark = material('GA Oak Dark', (0.03, 0.024, 0.018), 0.58, 0.02)
    paper = material('GA Paper', (0.6, 0.55, 0.43), 0.94, 0.0)
    ink = material('GA Ink', (0.014, 0.01, 0.007), 0.82, 0.0)
    felt = material('GA Felt', (0.074, 0.102, 0.067), 0.97, 0.0)
    leather = material('GA Leather', (0.07, 0.042, 0.027), 0.72, 0.0)
    oxblood = material('GA Oxblood Leather', (0.085, 0.036, 0.034), 0.66, 0.0)
    enamel = material('GA Enamel', (0.62, 0.58, 0.5), 0.38, 0.0)
    green_enamel = material('GA Green Enamel', (0.03, 0.045, 0.039), 0.4, 0.1)
    terracotta = material('GA Terracotta', (0.13, 0.08, 0.055), 0.86, 0.0)
    soil = material('GA Soil', (0.02, 0.016, 0.012), 1.0, 0.0)
    frond = material('GA Leaves', (0.03, 0.05, 0.028), 0.7, 0.0)
    frond_light = material('GA Leaves Light', (0.05, 0.075, 0.04), 0.68, 0.0)
    pencil = material('GA Pencil', (0.3, 0.2, 0.07), 0.5, 0.0)
    # The night glass is drawn as its own dim light: a soft moon glow that its vertex tones fade to
    # nothing at the frame, with no edge and no cast pattern. The lamps' glass is a warm white.
    glass = material('GA Night Glass', (0.012, 0.015, 0.02), 0.55, 0.0, (0.07, 0.092, 0.135), 0.1)
    dark_glass = material('GA Dark Glass', (0.012, 0.015, 0.02), 0.3, 0.0)
    glow = material('GA Lamp Glow', (1.0, 0.88, 0.72), 0.5, 0.0, (1.0, 0.82, 0.6), 3.0)
    # A lamp shade is drawn as its own light too, by vertex tone: a near-black body, a rolled rim that
    # catches the bulb, and a lining that is bright round the bulb and dims toward the rim.
    lining = material('GA Lamp Lining', (0.62, 0.58, 0.5), 0.5, 0.0, (1.0, 0.82, 0.6), 1.0)
    pilot = material('GA Pilot', (0.3, 0.4, 0.34), 0.3, 0.0, (0.6, 0.9, 0.7), 0.8)
    strap_leather = material('GA Strap Leather', (0.07, 0.042, 0.027), 0.72, 0.0)
    rivet_brass = material('GA Rivet Brass', (0.25, 0.162, 0.058), 0.36, 0.85)
    thread = material('GA Thread Blue', (0.08, 0.17, 0.26), 0.75, 0.02)
    square_a = material('GA Square A', (0.085, 0.07, 0.05), 0.6, 0.3)
    square_b = material('GA Square B', (0.058, 0.053, 0.046), 0.64, 0.34)

    def node(name, tones=False):
        return Node(name, tones)

    def structure(item, **extra):
        return item.build(root, values={'stageSurface': 'structure', **extra})

    def bolt(item, at, radius=0.022, height=0.02, mat=iron):
        item.cyl(radius, height, (at[0], at[1], at[2] + height / 2), mat, segments=6)

    SHADE_BODY, SHADE_RIM = 0.008, 0.07

    def bell_shade(item, mouth, aim, radius, depth, bulb=0.034, segments=28, rim_tone=None):
        """A deep bell shade with its mouth at `mouth`, open toward `aim`: a dark body, a rolled rim,
        a lining lit on the inside only, and a small bulb that just shows below the rim. The node
        that carries it must take vertex tones."""
        aim = Vector(aim).normalized()
        neck = Vector(mouth) - aim * depth
        r = radius
        body = [(0.0, 0.0), (r * 0.2, 0.0), (r * 0.27, depth * 0.1), (r * 0.34, depth * 0.28), (r * 0.5, depth * 0.52),
                (r * 0.74, depth * 0.76), (r * 0.93, depth * 0.93), (r, depth)]
        item.lathe(body, neck, aim, lining, segments, tones=[SHADE_BODY] * len(body))
        roll = max(0.006, r * 0.035)
        rim = [(r + roll * 0.4 + roll * math.cos(math.radians(turn)), depth + roll * math.sin(math.radians(turn))) for turn in range(0, 361, 45)]
        item.lathe(rim, neck, aim, lining, segments, tones=[(SHADE_RIM if rim_tone is None else rim_tone) * (1.0 + 0.6 * math.cos(math.radians(turn - 250))) for turn in range(0, 361, 45)])
        inner = [(r * 0.25, depth * 0.115), (r * 0.32, depth * 0.29), (r * 0.48, depth * 0.53), (r * 0.72, depth * 0.77),
                 (r * 0.905, depth * 0.935), (r * 0.975, depth - 0.002)]
        # The bulb hangs at the mouth, so the lining stays bright down to the rim: from the floor only its lowest band shows.
        item.lathe(inner, neck, aim, lining, segments, tones=[0.8, 0.86, 0.92, 1.0, 0.82, 0.6])
        item.ball(bulb, tuple(neck + aim * (depth - bulb * 0.72)), glow, (1, 1, 1), 10, 8)

    def soft(value):
        value = min(1.0, max(0.0, value))
        return value * value * (3 - 2 * value)

    def night_window(item, origin, along, outward, u, lean, w=2.1, lo=1.95, hi=4.75):
        """A tall iron-framed window on a wall. The glass holds a dim moon glow, strongest off its
        centre toward `lean` and gone before it reaches the frame; the mullions stand before it in silhouette."""
        def at(du, n, z):
            return (origin[0] + along[0] * (u + du) + outward[0] * n, origin[1] + along[1] * (u + du) + outward[1] * n, z)

        part = bmesh.new()
        tone_of = {}
        nx, nz = 12, 16
        grid = []
        for i in range(nx + 1):
            column = []
            for j in range(nz + 1):
                a, b = i / nx, j / nz
                vert = part.verts.new(at((a - 0.5) * w, 0.012, lo + b * (hi - lo)))
                edge = soft(min(a, 1 - a) / 0.34) * soft(min(b, 1 - b) / 0.3)
                tone_of[vert] = edge * math.exp(-(((a - 0.5 - lean) / 0.42) ** 2 + ((b - 0.62) / 0.46) ** 2))
                column.append(vert)
            grid.append(column)
        for i in range(nx):
            for j in range(nz):
                part.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
        if part.faces:
            part.faces.ensure_lookup_table()
            part.normal_update()
            if part.faces[0].normal.dot(Vector((outward[0], outward[1], 0.0))) < 0:
                bmesh.ops.reverse_faces(part, faces=part.faces)
        item.emit(part, glass, vtone=lambda vert: tone_of[vert])
        for side in (-1, 1):
            wall_box(item, origin, along, outward, u + side * (w / 2 + 0.045), 0.035, (lo + hi) / 2, (0.09, 0.07, hi - lo + 0.18), cast, 0.012)
        for z in (lo - 0.045, hi + 0.045):
            wall_box(item, origin, along, outward, u, 0.04, z, (w + 0.18, 0.08, 0.09), cast, 0.012)
        wall_box(item, origin, along, outward, u, 0.07, lo - 0.11, (w + 0.3, 0.14, 0.05), stone, 0.012)
        for index in range(1, 4):
            wall_box(item, origin, along, outward, u - w / 2 + index * w / 4, 0.03, (lo + hi) / 2, (0.035, 0.045, hi - lo), cast)
        for index in range(1, 5):
            wall_box(item, origin, along, outward, u, 0.03, lo + index * (hi - lo) / 5, (w, 0.045, 0.035), cast)

    def pilot_box(item, origin, along, outward, u, z):
        """A switch box with a conduit and one small pilot jewel that stays lit."""
        wall_box(item, origin, along, outward, u, 0.03, z, (0.1, 0.06, 0.15), iron, 0.006)
        wall_box(item, origin, along, outward, u, 0.012, z + 0.6, (0.018, 0.018, 1.05), iron)
        wall_box(item, origin, along, outward, u, 0.066, z - 0.03, (0.012, 0.014, 0.03), brass, 0.003)
        wall_box(item, origin, along, outward, u, 0.064, z + 0.035, (0.016, 0.01, 0.016), pilot, 0.003)

    roof = rig['stage']['roof']
    x_min, y_min = roof['bounds']['min']
    x_max, y_max = roof['bounds']['max']
    roof_z = roof['height']

    # ---- Floor: stone flags, each its own tone, with ruled joints. The flags' faces are the floor
    # plane, z = 0. One welded sheet takes the baked light as a single chart; the joints take none.
    floor = node('GA_Floor', tones=True)
    floor_box = geometry['floor']
    flag = 0.7
    fx0 = floor_box['center'][0] - floor_box['size'][0] / 2
    fy0 = floor_box['center'][1] - floor_box['size'][1] / 2
    columns = round(floor_box['size'][0] / flag)
    rows = round(floor_box['size'][1] / flag)
    fx1, fy1 = fx0 + columns * flag, fy0 + rows * flag
    part = bmesh.new()
    grid = [[part.verts.new((fx0 + column * flag, fy0 + row * flag, 0.0)) for row in range(rows + 1)] for column in range(columns + 1)]
    shade_by_face = {}
    for column in range(columns):
        for row in range(rows):
            face = part.faces.new((grid[column][row], grid[column + 1][row], grid[column + 1][row + 1], grid[column][row + 1]))
            shade_by_face[face] = rng.uniform(0.74, 1.12)
    floor.emit(part, stone, tone=lambda face: shade_by_face[face])
    joint_z = 0.0006
    for column in range(1, columns):
        x = fx0 + column * flag
        floor.poly(((x - 0.004, fy0, joint_z), (x + 0.004, fy0, joint_z), (x + 0.004, fy1, joint_z), (x - 0.004, fy1, joint_z)), joint)
    for row in range(1, rows):
        y = fy0 + row * flag
        floor.poly(((fx0, y - 0.004, joint_z), (fx1, y - 0.004, joint_z), (fx1, y + 0.004, joint_z), (fx0, y + 0.004, joint_z)), joint)
    structure(floor)

    # ---- The room shell: plaster walls with oak panelling behind the bay and on the entrance side.
    # The arrival view turns a quarter turn either way (ADR 0007), so both side walls run back past
    # the visitor to a plain entrance wall, and the picture never ends in an unbuilt side.
    south_y = floor_box['center'][1] - floor_box['size'][1] / 2 + 0.1
    shell = node('GA_Shell', tones=True)
    wall_y, wall_w, wall_e, wall_top = 8.0, -6.98, 6.98, 5.5
    shell.poly(((wall_w, wall_y, 0), (wall_e, wall_y, 0), (wall_e, wall_y, wall_top), (wall_w, wall_y, wall_top)), plaster)
    shell.poly(((wall_w, south_y, 0), (wall_w, wall_y, 0), (wall_w, wall_y, wall_top), (wall_w, south_y, wall_top)), plaster)
    wainscot(shell, (wall_w, wall_y), (1, 0), (0, -1), wall_e - wall_w, oak, oak_dark, rng)
    wainscot(shell, (wall_w, 0.32), (0, 1), (1, 0), wall_y - 0.32, oak, oak_dark, rng)
    for run_origin, along, outward, length in (
        ((wall_w, wall_y), (1, 0), (0, -1), wall_e - wall_w),
        ((wall_w, 0.32), (0, 1), (1, 0), wall_y - 0.32),
    ):
        wall_box(shell, run_origin, along, outward, length / 2, 0.02, 3.95, (length, 0.04, 0.07), oak_dark, 0.01)
        wall_box(shell, run_origin, along, outward, length / 2, 0.06, wall_top - 0.11, (length, 0.12, 0.22), plaster, 0.03)
        wall_box(shell, run_origin, along, outward, length / 2, 0.12, wall_top - 0.3, (length, 0.06, 0.1), plaster, 0.02)
    # Plaster pilasters stand behind the bay's columns and divide the back wall into three bays.
    for px in (-6.0, -2.0, 2.0, 6.0):
        shell.box((0.56, 0.09, wall_top - 1.47 - 0.36), (px, wall_y - 0.045, (1.47 + wall_top - 0.36) / 2), plaster, 0.012)
        shell.box((0.68, 0.13, 0.16), (px, wall_y - 0.065, wall_top - 0.44), plaster, 0.02)
        shell.box((0.64, 0.12, 0.1), (px, wall_y - 0.06, 1.52), plaster, 0.016)
    structure(shell)
    # The east wall is seen only at the edge of a very wide window: plain plaster and a dado, lit by
    # the lamps alone, so the picture never ends in an unbuilt side.
    east = node('GA_EastWall', tones=True)
    east.poly(((wall_e, wall_y, 0), (wall_e, south_y, 0), (wall_e, south_y, wall_top), (wall_e, wall_y, wall_top)), plaster)
    # The east wall is panelled as the west is, with a picture rail and a cornice, so a quarter turn
    # to the right meets the same room: the window's glow catches the stiles, the cap and the rail.
    wainscot(east, (wall_e, south_y), (0, 1), (-1, 0), wall_y - south_y, oak, oak_dark, rng)
    wall_box(east, (wall_e, south_y), (0, 1), (-1, 0), (wall_y - south_y) / 2, 0.02, 3.95, (wall_y - south_y, 0.04, 0.07), oak_dark, 0.01)
    wall_box(east, (wall_e, south_y), (0, 1), (-1, 0), (wall_y - south_y) / 2, 0.06, wall_top - 0.11, (wall_y - south_y, 0.12, 0.22), plaster, 0.03)
    pilot_box(east, (wall_e, 0.0), (0, 1), (-1, 0), 1.9, 1.62)
    # The entrance wall stands behind the visitor: plain plaster in the dark, seen only at the very
    # edge of a turned view. It shares the east wall's node and its one draw.
    east.poly(((wall_e, south_y, 0), (wall_w, south_y, 0), (wall_w, south_y, wall_top), (wall_e, south_y, wall_top)), plaster)
    east.build(root, dynamic=True, values={'bake': 'dynamic', 'stageSurface': 'structure'})
    # The soffit above the hung roof takes no baked light: it stays in the dark over the lamps.
    upper = node('GA_Soffit')
    upper.poly(((wall_w, south_y, wall_top), (wall_w, wall_y, wall_top), (wall_e, wall_y, wall_top), (wall_e, south_y, wall_top)), soffit)
    upper.build(root, dynamic=True, values={'bake': 'dynamic', 'stageSurface': 'structure'})

    # Two tall iron-framed windows in the outer bays of the back wall, dark with a little dusk in them.
    # A window in each side wall too: a quarter turn either way ends on its glow and its mullions.
    windows = node('GA_Windows', tones=True)
    for wx, lean in ((-4.0, -0.12), (4.0, 0.12)):
        night_window(windows, (wall_w, wall_y), (1, 0), (0, -1), wx - wall_w, lean)
    # Each stands where a quarter turn from the arrival looks: the west one clear of the screen wall.
    night_window(windows, (wall_w, 0.0), (0, 1), (1, 0), 4.6, 0.1)
    night_window(windows, (wall_e, 0.0), (0, 1), (-1, 0), 3.6, 0.1)
    # A pilot on the screen wall's pier, beside the way into the bay.
    pilot_box(windows, (-2.49, -0.02), (1, 0), (0, -1), 0.0, 1.62)
    windows.build(root)

    # ---- Iron frame: perimeter girders on four columns, the columns on bolted feet.
    beam_depth = geometry['beam']['depth']
    beam_width = geometry['beam']['width']
    beam_z = roof_z + 0.12
    flange = 0.035
    beams = {
        'GA_Beam_North': ((x_min + x_max) / 2, y_max, x_max - x_min, 'X'),
        'GA_Beam_South': ((x_min + x_max) / 2, y_min, x_max - x_min, 'X'),
        'GA_Beam_East': (x_max, (y_min + y_max) / 2, y_max - y_min, 'Y'),
        'GA_Beam_West': (x_min, (y_min + y_max) / 2, y_max - y_min, 'Y'),
    }
    for name, (bx, by, length, run) in beams.items():
        beam = node(name)

        def span(across, depth, z, along=length, offset=0.0, item=beam, bx=bx, by=by, run=run, mat=cast, bevel=0.0):
            if run == 'X':
                item.box((along, across, depth), (bx + offset, by, z), mat, bevel)
            else:
                item.box((across, along, depth), (bx, by + offset, z), mat, bevel)

        span(beam_width, flange, beam_z + beam_depth / 2 - flange / 2, bevel=0.006)
        span(beam_width, flange, beam_z - beam_depth / 2 + flange / 2, bevel=0.006)
        span(0.045, beam_depth - 2 * flange, beam_z)
        stiffeners = int(length / 0.75)
        for index in range(1, stiffeners):
            offset = -length / 2 + index * length / stiffeners
            span(beam_width - 0.03, beam_depth - 2 * flange, beam_z, along=0.022, offset=offset)
        structure(beam, bake='static')

    rails = geometry['ceilingBeams']
    ceiling_beams = node('GA_CeilingBeams')
    for index in range(rails['count']):
        centre = (rails['origin'][0], rails['origin'][1] + index * rails['stepY'], rails['origin'][2])
        ceiling_beams.box(rails['size'], centre, iron)
        end = rails['endSupportSize']
        rail_top = centre[2] + rails['size'][2] / 2
        for x in (x_min + end[0] / 2, x_max - end[0] / 2):
            ceiling_beams.box(end, (x, centre[1], rail_top + end[2] / 2), iron)
    structure(ceiling_beams, bake='static')

    column_height = roof_z + geometry['column']['heightAboveRoof']
    column_width = geometry['column']['width']
    foot = geometry['foot']
    corners = {'NW': (x_min, y_max, 1, -1), 'NE': (x_max, y_max, -1, -1), 'SW': (x_min, y_min, 1, 1), 'SE': (x_max, y_min, -1, 1)}
    for side, (cx, cy, inward_x, inward_y) in corners.items():
        column = node(f'GA_Column_{side}')
        column.box((column_width, column_width, 0.62), (cx, cy, 0.31), cast, 0.014)
        column.box((column_width - 0.04, column_width - 0.04, 0.06), (cx, cy, 0.65), cast, 0.012)
        column.cyl(0.085, column_height - 0.68 - 0.36, (cx, cy, (0.68 + column_height - 0.36) / 2), cast, segments=12, top=0.072)
        for z in (0.72, 2.2, column_height - 0.42):
            column.cyl(0.098, 0.035, (cx, cy, z), cast, segments=12)
        column.box((column_width - 0.03, column_width - 0.03, 0.08), (cx, cy, column_height - 0.32), cast, 0.014)
        column.box((column_width, column_width, 0.28), (cx, cy, column_height - 0.14), cast, 0.014)
        # A cast bracket under each girder: a strut, a ring and a web plate, bolted to the column head.
        reach = 0.78
        for dx, dy in ((inward_x, 0), (0, inward_y)):
            top = (cx + dx * reach, cy + dy * reach, column_height - 0.02)
            low = (cx + dx * 0.07, cy + dy * 0.07, column_height - reach - 0.02)
            column.rod(low, top, 0.024, cast, segments=8)
            ring_centre = (cx + dx * 0.3, cy + dy * 0.3, column_height - 0.32)
            column.torus(ring_centre, 0.15, 0.018, cast, axis='Y' if dx else 'X', major_segments=14, minor_segments=5)
            size = (reach, 0.03, 0.03) if dx else (0.03, reach, 0.03)
            column.box(size, (cx + dx * reach / 2, cy + dy * reach / 2, column_height - 0.035), cast)
        structure(column)

        base = node(f'GA_Foot_{side}')
        base.box(foot['baseSize'], (cx, cy, foot['baseCenterZ']), iron, 0.014)
        base.box(foot['capSize'], (cx, cy, foot['capCenterZ']), iron, 0.01)
        top_z = foot['baseCenterZ'] + foot['baseSize'][2] / 2
        for dx in (-1, 1):
            for dy in (-1, 1):
                bolt(base, (cx + dx * 0.24, cy + dy * 0.24, top_z), 0.028, 0.026, brass)
        structure(base)

    # ---- Instanced roof: square plates on leather straps. The batch nodes are stable runtime
    # handles; the runtime lays each prototype out as an InstancedMesh from rig.json.
    for batch in rig['instances']['batches']:
        empty(batch['name'], root, dynamic=True, values={
            'bake': 'dynamic', 'instanceBatch': batch['name'], 'instanceCount': batch['count'],
            'prototype': rig['instances']['prototypes'][batch['prototype']]['node'],
        })
    square_batches = [batch for batch in rig['instances']['batches'] if batch['name'].startswith('GA_Squares_')]
    for index, (batch, mat) in enumerate(zip(square_batches, (square_a, square_b))):
        prototype = rig['instances']['prototypes'][batch['prototype']]
        sx, sy, sz = prototype['dimensions']
        chamfer = 0.012
        plate = node(prototype['node'])
        # A plate with its lower arris chamfered, so the joints read from the floor.
        hx, hy, hz = sx / 2, sy / 2, sz / 2
        ring_top = [(-hx, -hy, hz), (hx, -hy, hz), (hx, hy, hz), (-hx, hy, hz)]
        ring_mid = [(-hx, -hy, -hz + chamfer), (hx, -hy, -hz + chamfer), (hx, hy, -hz + chamfer), (-hx, hy, -hz + chamfer)]
        ring_low = [(-hx + chamfer, -hy + chamfer, -hz), (hx - chamfer, -hy + chamfer, -hz), (hx - chamfer, hy - chamfer, -hz), (-hx + chamfer, hy - chamfer, -hz)]
        quads = [(0, 1, 2, 3), (11, 10, 9, 8)]
        for side in range(4):
            after = (side + 1) % 4
            quads.append((side, 4 + side, 4 + after, after))
            quads.append((4 + side, 8 + side, 8 + after, 4 + after))
        plate.mesh(ring_top + ring_mid + ring_low, quads, mat)
        plate.build(root, origin=batch['layout']['origin'], dynamic=True, local=True, values={
            'bake': 'dynamic', 'instancePrototype': batch['prototype'], 'instanceCount': batch['count'],
            'instanceBatch': batch['name'], 'sourceIndex': index,
        })

    strap_batch = next(batch for batch in rig['instances']['batches'] if batch['name'] == 'GA_Straps')
    strap = node(rig['instances']['prototypes']['strap']['node'])
    strap.box(rig['instances']['prototypes']['strap']['dimensions'], (0, 0, 0), strap_leather)
    strap.build(root, origin=strap_batch['layout']['origin'], dynamic=True, local=True, values={
        'bake': 'dynamic', 'instancePrototype': 'strap', 'instanceCount': strap_batch['count'],
        'instanceBatch': strap_batch['name'],
    })

    rivet_batch = next(batch for batch in rig['instances']['batches'] if batch['name'] == 'GA_Rivets')
    square_origin = square_batches[0]['layout']['origin']
    rivet_offset = rivet_batch['layout']['offsets'][0]
    rx, ry, rz_half = (value / 2 for value in rig['instances']['prototypes']['rivet']['dimensions'])
    rivet = node(rig['instances']['prototypes']['rivet']['node'])
    rivet.mesh(((-rx, 0, 0), (rx, 0, 0), (0, -ry, 0), (0, ry, 0), (0, 0, -rz_half), (0, 0, rz_half)),
               ((0, 2, 5), (2, 1, 5), (1, 3, 5), (3, 0, 5), (2, 0, 4), (1, 2, 4), (3, 1, 4), (0, 3, 4)), rivet_brass)
    rivet.build(root, origin=[square_origin[index] + rivet_offset[index] for index in range(3)], dynamic=True, local=True, values={
        'bake': 'dynamic', 'instancePrototype': 'rivet', 'instanceCount': rivet_batch['count'],
        'instanceBatch': rivet_batch['name'],
    })

    high_edge = node('GA_HighStrapEdge')
    high_edge.box((11.45, 0.035, 0.035), (0.0, y_max - 0.1, roof_z + 0.0125), brass)
    structure(high_edge)

    # ---- The way out: bronze leaves in a stone portal, set in a low screen wall with a pier.
    jamb = node('GA_ExitJamb')
    for jx in (-5.42, -2.78):
        jamb.box((0.18, 0.32, 2.9), (jx, 0.16, 1.45), stone, 0.02)
        jamb.box((0.24, 0.36, 0.22), (jx, 0.16, 0.11), stone, 0.02)
    jamb.box((2.82, 0.32, 0.18), (-4.1, 0.16, 2.9), stone, 0.02)
    jamb.box((2.5, 0.55, 0.07), (-4.1, 0.15, 0.035), stone, 0.012)
    structure(jamb)

    screen = node('GA_ScreenWall', tones=True)
    screen_top = 3.25
    screen.box((wall_w * -1 - 5.51, 0.3, 2.99), ((wall_w - 5.51) / 2, 0.16, 1.495), plaster)
    screen.box((0.4, 0.36, screen_top - 0.2), (-2.49, 0.16, (screen_top - 0.2) / 2), stone, 0.022)
    screen.box((0.48, 0.44, 0.26), (-2.49, 0.16, 0.13), stone, 0.022)
    screen.box((-2.25 - wall_w, 0.36, 0.14), ((wall_w - 2.25) / 2, 0.16, 3.06), stone, 0.02)
    screen.box((-2.21 - wall_w, 0.46, 0.12), ((wall_w - 2.21) / 2, 0.16, 3.19), stone, 0.03)
    wainscot(screen, (wall_w, 0.31), (1, 0), (0, 1), -5.51 - wall_w, oak, oak_dark, rng)
    wainscot(screen, (wall_w, 0.01), (1, 0), (0, -1), -5.51 - wall_w, oak, oak_dark, rng)
    screen.build(root, values={'stageSurface': 'structure'})

    sign = node('GA_ExitSign')
    sign.box((1.36, 0.016, 0.15), (-4.1, -0.008, 2.9), enamel, 0.004)
    sign.box((1.4, 0.01, 0.19), (-4.1, -0.004, 2.9), iron)
    sign.text(EXIT_MARGIN, (-4.1, -0.0165, 2.9), 0.085, ink, face='south')
    for sx in (-0.64, 0.64):
        sign.cyl(0.009, 0.006, (-4.1 + sx, -0.018, 2.9), brass, axis='Y', segments=8)
    sign.build(root)

    door_origin = rig['pivots']['GA_ExitDoor']['position']
    door = empty('GA_ExitDoor', root, door_origin, dynamic=True,
                 values={'bake': 'dynamic', 'actionTarget': 'exit-door', 'openInOneAction': True})
    leaf_geometry = geometry['exitLeaf']
    leaves = {}
    for suffix, extra in (('L', {}), ('R', {'chainParkedHere': True, 'chainClearOfSwing': True})):
        local = rig['pivots'][f'GA_ExitLeaf_{suffix}']['position']
        world = tuple(door_origin[index] + local[index] for index in range(3))
        leaf = empty(f'GA_ExitLeaf_{suffix}', door, local, dynamic=True, values={'bake': 'dynamic', **extra})
        leaves[suffix] = (leaf, world)
        panel = node(f'GA_ExitLeaf_{suffix}_Panel')
        pc, ps = leaf_geometry['panel']['center'], leaf_geometry['panel']['size']
        ic, isz = leaf_geometry['insetPanel']['center'], leaf_geometry['insetPanel']['size']
        panel.box(ps, (world[0] + pc[0], world[1] + pc[1], world[2] + pc[2]), bronze, 0.012)
        panel.box(isz, (world[0] + ic[0], world[1] + ic[1], world[2] + ic[2]), bronze, 0.01)
        face_y = world[1] + ic[1] - isz[1] / 2
        # Raised fields with a moulding, a kick plate and a border of studs on the room side.
        for z_lo, z_hi in ((0.5, 1.08), (1.62, 2.02)):
            panel.box((0.86, 0.014, z_hi - z_lo), (world[0], face_y - 0.007, world[2] + (z_lo + z_hi) / 2), bronze, 0.006)
            panel.box((0.7, 0.012, z_hi - z_lo - 0.16), (world[0], face_y - 0.02, world[2] + (z_lo + z_hi) / 2), bronze, 0.005)
        panel.box((1.06, 0.008, 0.24), (world[0], face_y - 0.004, world[2] + 0.27), brass, 0.003)
        for stud in range(9):
            for sx in (-0.5, 0.5):
                panel.ball(0.013, (world[0] + sx, face_y, world[2] + 0.5 + stud * 0.235), brass, (1, 0.5, 1), 6, 4)
        panel.build(leaf, parent_origin=world, dynamic=True, values={'bake': 'dynamic'})
        pull = node(f'GA_RingPull_{suffix}')
        spec = leaf_geometry['ringPull']
        pull.torus((world[0] + spec['center'][0], world[1] + spec['center'][1], world[2] + spec['center'][2]),
                   spec['majorRadius'], spec['minorRadius'], brass, axis='Y', major_segments=18, minor_segments=6)
        pull.cyl(0.05, 0.014, (world[0], face_y - 0.007, world[2] + spec['center'][2] + spec['majorRadius']), brass, axis='Y', segments=12)
        pull.build(leaf, parent_origin=world, dynamic=True, values={'bake': 'dynamic'})
    chain = node('GA_DoorChain')
    chain_spec = geometry['doorChain']
    right_leaf, right_world = leaves['R']
    for index in range(chain_spec['count']):
        axis = 'Y' if index % 2 == 0 else 'X'
        centre = (
            right_world[0] + chain_spec['start'][0] + index * chain_spec['stepX'],
            right_world[1] + chain_spec['start'][1] - (chain_spec['majorRadius'] if axis == 'X' else 0),
            right_world[2] + chain_spec['start'][2] - chain_spec['sag'] * math.sin(math.pi * index / (chain_spec['count'] - 1)),
        )
        chain.torus(centre, chain_spec['majorRadius'], chain_spec['minorRadius'], iron, axis=axis, major_segments=10, minor_segments=4)
    if rig['modelNodes']['parentContracts']['GA_DoorChain'] != 'GA_ExitLeaf_R':
        raise RuntimeError('The door chain parks on the right leaf')
    chain.build(right_leaf, parent_origin=right_world, dynamic=True,
                values={'bake': 'dynamic', 'supportedBy': 'GA_ExitLeaf_R', 'clearOfSwing': True})

    # A bracket lantern stands on the screen's cap over the door.
    lamp = node('GA_EntryLamp')
    lx, lz = -4.1, 3.25
    lamp.box((0.16, 0.16, 0.03), (lx, 0.1, lz + 0.015), iron, 0.006)
    lamp.rod((lx, 0.1, lz + 0.03), (lx, 0.1, lz + 0.42), 0.016, iron, 8)
    lamp.rod((lx, 0.1, lz + 0.42), (lx, -0.32, lz + 0.42), 0.014, iron, 8)
    lamp.rod((lx, 0.1, lz + 0.16), (lx, -0.2, lz + 0.42), 0.01, iron, 6)
    lamp.rod((lx, -0.32, lz + 0.42), (lx, -0.32, lz + 0.3), 0.008, iron, 6)
    lamp.box((0.2, 0.2, 0.025), (lx, -0.32, lz + 0.29), brass, 0.006)
    lamp.box((0.15, 0.15, 0.25), (lx, -0.32, lz + 0.155), glow)
    for dx in (-1, 1):
        for dy in (-1, 1):
            lamp.box((0.02, 0.02, 0.25), (lx + dx * 0.08, -0.32 + dy * 0.08, lz + 0.155), brass)
    lamp.box((0.2, 0.2, 0.025), (lx, -0.32, lz + 0.02), brass, 0.006)
    lamp.cyl(0.03, 0.05, (lx, -0.32, lz - 0.015), brass, segments=8, top=0.004)
    # Lamps take no baked light: the faces beside a bulb would set the whole atlas's range.
    lamp.build(root, dynamic=True, values={'bake': 'dynamic', 'stageSurface': 'structure'})

    # ---- The inspection table.
    table_box = rig['stage']['table']
    tcx, tcy, tcz = table_box['center']
    tsx, tsy, tsz = table_box['size']
    top_z = tcz + tsz / 2
    table = node('GA_Table', tones=True)
    boards = 6
    for index in range(boards):
        width = tsy / boards
        table.box((tsx, width - 0.003, tsz), (tcx, tcy - tsy / 2 + (index + 0.5) * width, tcz), oak_top, 0.006, tone=rng.uniform(0.86, 1.06))
    apron_z = tcz - tsz / 2 - 0.075
    for y in (tcy - tsy / 2 + 0.1, tcy + tsy / 2 - 0.1):
        table.box((tsx - 0.24, 0.045, 0.15), (tcx, y, apron_z), oak_dark, 0.006)
    for x in (tcx - tsx / 2 + 0.1, tcx + tsx / 2 - 0.1):
        table.box((0.045, tsy - 0.24, 0.15), (x, tcy, apron_z), oak_dark, 0.006)
    front = tcy - tsy / 2 + 0.076
    for index in range(3):
        dx = tcx + (index - 1) * 1.02
        table.box((0.9, 0.02, 0.11), (dx, front, apron_z), oak, 0.006, tone=rng.uniform(0.9, 1.05))
        table.cyl(0.02, 0.03, (dx, front - 0.022, apron_z), brass, axis='Y', segments=10)
        table.box((0.16, 0.006, 0.04), (dx, front - 0.012, apron_z + 0.035), brass, 0.002)
    for x in (-1.58, 1.58):
        for y in (2.48, 4.52):
            table.box((0.14, 0.14, 0.78), (tcx + x, y, 0.49), oak_dark, 0.012)
            table.box((0.17, 0.17, 0.08), (tcx + x, y, 0.14), oak_dark, 0.012)
            table.box((0.36, 0.36, 0.1), (tcx + x, y, 0.05), iron, 0.012)
            for bx in (-0.13, 0.13):
                for by in (-0.13, 0.13):
                    bolt(table, (tcx + x + bx, y + by, 0.1), 0.018, 0.016)
    for x in (-1.58, 1.58):
        table.box((0.07, 2.04 - 0.14, 0.07), (tcx + x, 3.5, 0.3), oak_dark, 0.008)
    table.box((3.16 - 0.07, 0.07, 0.07), (tcx, 3.5, 0.3), oak_dark, 0.008)
    structure(table)

    plate = node('GA_Plate')
    plate.box((3.35, 2.32, 0.022), (0.0, 3.5, top_z + 0.011), plate_brass, 0.004)
    plate_top = top_z + 0.022
    for sx in (-1.62, -0.54, 0.54, 1.62):
        for sy in (2.39, 4.61):
            plate.cyl(0.014, 0.006, (sx, sy, plate_top + 0.003), iron, segments=8)
    # The plate's own title and the way out are engraved along its front margin.
    plate.text(PLATE_TITLE, (-0.74, 2.53, plate_top), 0.05, ink)
    plate.text(EXIT_MARGIN, (rig['anchors']['A_ExitMargin']['position'][0], rig['anchors']['A_ExitMargin']['position'][1], plate_top), 0.05, ink)
    plate.box((3.2, 0.004, 0.0008), (0.0, 2.64, plate_top + 0.0004), ink)
    plate.build(root, values={'stageSurface': 'drawing'})

    sheet = node('GA_LeftSheet')
    sheet_spec = geometry['leftSheet']
    sheet.box(sheet_spec['size'], sheet_spec['center'], paper)
    sheet_top = sheet_spec['center'][2] + sheet_spec['size'][2] / 2
    scx, scy = sheet_spec['center'][0], sheet_spec['center'][1]
    shx, shy = sheet_spec['size'][0] / 2 - 0.05, sheet_spec['size'][1] / 2 - 0.05
    line_z = sheet_top + 0.0004
    for y in (scy - shy, scy + shy):
        sheet.box((2 * shx, 0.005, 0.0008), (scx, y, line_z), ink)
    for x in (scx - shx, scx + shx):
        sheet.box((0.005, 2 * shy, 0.0008), (x, scy, line_z), ink)
    # Each destination is printed beside its brass key; the signature line waits beside the shoe.
    exchange_at = rig['anchors']['A_Exchange']['position']
    tomorrow_at = rig['anchors']['A_Tomorrow']['position']
    office_at = rig['anchors']['A_OfficeReturn']['position']
    sheet.text(DEST_EXCHANGE, (exchange_at[0] + 0.2, exchange_at[1] - 0.16, sheet_top), 0.04, ink, align='LEFT')
    sheet.text(DEST_TOMORROW, (tomorrow_at[0] - 0.1, tomorrow_at[1] - 0.16, sheet_top), 0.04, ink, align='LEFT')
    sheet.text(DEST_OFFICE, (office_at[0] + 0.24, office_at[1] + 0.06, sheet_top), 0.034, ink, align='LEFT')
    signature = rig['anchors']['A_Signature']['position']
    sheet.box((0.32, 0.004, 0.0008), (signature[0] + 0.02, signature[1] + 0.005, line_z), ink)
    for index in range(7):
        sheet.box((0.26 + 0.05 * (index % 3), 0.003, 0.0008), (0.02, 3.62 + index * 0.05, line_z), ink)
    for px, py in ((scx - shx - 0.02, scy - shy - 0.02), (scx + shx + 0.02, scy - shy - 0.02), (scx + shx + 0.02, scy + shy + 0.02), (scx - shx - 0.02, scy + shy + 0.02)):
        sheet.ball(0.011, (px, py, sheet_top), brass, (1, 1, 0.5), 8, 4)
    sheet.build(root, values={'stageSurface': 'drawing'})

    def placed(name, centre, build_parts, **options):
        item = node(name)
        build_parts(item)
        return item.build(root, origin=centre, **options)

    # Office inspection: the memo's last line under a spring clip, in plain view on the sheet.
    memo_at = rig['anchors']['A_MemoAddress']['position']
    memo_centre = (memo_at[0] - 0.12, memo_at[1] - 0.02, sheet_top + 0.004)

    def memo_parts(item):
        item.box((0.78, 0.34, 0.008), memo_centre, paper)
        for index in range(4):
            item.box((0.56 - 0.1 * (index % 2), 0.004, 0.0008), (memo_centre[0] + 0.06, memo_centre[1] + 0.1 - index * 0.06, memo_centre[2] + 0.0044), ink)
    placed('GA_MemoSlip', memo_centre, memo_parts, values={'stageSurface': 'paper'})

    clip_centre = (memo_centre[0] - 0.35, memo_centre[1], memo_centre[2] + 0.02)

    def clip_parts(item):
        item.box((0.07, 0.3, 0.012), (clip_centre[0], clip_centre[1], memo_centre[2] + 0.01), iron, 0.003)
        item.cyl(0.016, 0.3, (clip_centre[0] - 0.02, clip_centre[1], memo_centre[2] + 0.028), iron, axis='Y', segments=8)
        for dy in (-0.1, 0.1):
            item.rod((clip_centre[0] - 0.02, clip_centre[1] + dy, memo_centre[2] + 0.04), (clip_centre[0] + 0.07, clip_centre[1] + dy, memo_centre[2] + 0.018), 0.005, brass, 6)
    placed('GA_OfficeClip', clip_centre, clip_parts)

    card_centre = (-0.2, 4.5, sheet_top + 0.004)

    def card_parts(item):
        item.box((0.4, 0.26, 0.008), card_centre, enamel)
        item.box((0.4, 0.05, 0.0085), (card_centre[0], card_centre[1] + 0.105, card_centre[2]), oxblood)
        for index in range(3):
            item.box((0.3, 0.004, 0.0008), (card_centre[0], card_centre[1] + 0.04 - index * 0.05, card_centre[2] + 0.0044), ink)
        item.cyl(0.012, 0.009, (card_centre[0] - 0.16, card_centre[1] + 0.105, card_centre[2]), brass, segments=8)
    placed('GA_ExchangeCard', card_centre, card_parts)

    holder_at = rig['anchors']['A_HolderName']['position']
    holder_centre = (holder_at[0], 4.44, plate_top + 0.012)

    def holder_parts(item):
        item.box((0.72, 0.42, 0.024), holder_centre, bronze, 0.006)
        item.box((0.72, 0.035, 0.085), (holder_centre[0], 4.632, plate_top + 0.0425), bronze, 0.006)
        for dx in (-0.345, 0.345):
            item.box((0.03, 0.42, 0.05), (holder_centre[0] + dx, 4.44, plate_top + 0.025), bronze, 0.005)
        item.box((0.5, 0.008, 0.06), (holder_centre[0], 4.611, plate_top + 0.05), enamel, 0.002)
        item.text(DEST_TOMORROW, (holder_centre[0], 4.6065, plate_top + 0.05), 0.034, ink, face='south')
    placed('GA_TomorrowHolder', holder_centre, holder_parts)

    ticket_at = rig['anchors']['A_ReturnAddress']['position']
    ticket_centre = (ticket_at[0], ticket_at[1], plate_top + 0.0285)

    def ticket_parts(item):
        item.box((0.56, 0.3, 0.009), ticket_centre, paper)
        item.box((0.56, 0.04, 0.0095), (ticket_centre[0], ticket_centre[1] + 0.12, ticket_centre[2]), thread)
        for index in range(3):
            item.box((0.42, 0.004, 0.0008), (ticket_centre[0], ticket_centre[1] + 0.04 - index * 0.05, ticket_centre[2] + 0.005), ink)
    placed('GA_TicketSlip', ticket_centre, ticket_parts, dynamic=True, values={'bake': 'dynamic'})

    # The hinged leaf: felt, the section drawing under it, and the bronze cover on its pin.
    cover_spec = geometry['cover']
    felt_node = node('GA_Felt')
    felt_node.box(cover_spec['felt']['size'], cover_spec['felt']['center'], felt)
    for pad in cover_spec['feltPads']:
        felt_node.box(pad['size'], pad['center'], felt)
    felt_node.build(root, values={'stageSurface': 'receiver'})

    section = node('GA_SupportSection')
    sc, ss = cover_spec['supportSection']['center'], cover_spec['supportSection']['size']
    section.box(ss, sc, paper)
    ink_z = sc[2] + ss[2] / 2 + 0.0004
    bearing = rig['anchors']['A_DrawnBearing']['position']
    left_x, right_x = bearing[0], sc[0] + (sc[0] - bearing[0]) + 0.02
    ground_y, head_y = bearing[1], bearing[1] + 0.84

    def stroke(a, b, width=0.006):
        length = math.hypot(b[0] - a[0], b[1] - a[1])
        angle = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        section.box((length, width, 0.0008), ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, ink_z), ink, rz=angle)

    stroke((sc[0] - ss[0] / 2 + 0.05, ground_y - 0.03), (sc[0] + ss[0] / 2 - 0.05, ground_y - 0.03), 0.008)
    for column_x in (left_x, right_x):
        stroke((column_x - 0.02, ground_y + 0.03), (column_x - 0.02, head_y))
        stroke((column_x + 0.02, ground_y + 0.03), (column_x + 0.02, head_y))
        stroke((column_x - 0.07, ground_y + 0.03), (column_x + 0.07, ground_y + 0.03), 0.01)
        stroke((column_x - 0.07, ground_y - 0.02), (column_x + 0.07, ground_y - 0.02), 0.01)
    stroke((left_x - 0.08, head_y + 0.02), (right_x + 0.08, head_y + 0.02), 0.014)
    stroke((left_x - 0.08, head_y + 0.06), (right_x + 0.08, head_y + 0.06), 0.006)
    for index in range(7):
        strap_x = left_x + 0.06 + index * (right_x - left_x - 0.12) / 6
        stroke((strap_x, head_y), (strap_x, head_y - 0.16), 0.004)
        stroke((strap_x - 0.035, head_y - 0.17), (strap_x + 0.035, head_y - 0.17), 0.008)
    index_at = rig['anchors']['A_RepairIndex']['position']
    for row in range(2):
        stroke((index_at[0] - 0.04, index_at[1] - 0.03 - row * 0.03), (index_at[0] + 0.2, index_at[1] - 0.03 - row * 0.03), 0.004)
    section.build(root, dynamic=True, values={'bake': 'dynamic', 'revealOnly': True})

    pivot_cover = rig['pivots']['GA_CoverPivot']['position']
    cover_pivot = empty('GA_CoverPivot', root, pivot_cover, dynamic=True, values={'bake': 'dynamic', 'actionTarget': 'cover-pivot'})
    cover = node('GA_Cover')
    cc, cs = cover_spec['bodyCenterLocal'], cover_spec['bodySize']
    cover_centre = (pivot_cover[0] + cc[0], pivot_cover[1] + cc[1], pivot_cover[2] + cc[2])
    cover.box(cs, cover_centre, bronze, 0.008)
    cover_top = cover_centre[2] + cs[2] / 2
    cover.box((cs[0] - 0.2, cs[1] - 0.2, 0.004), (cover_centre[0], cover_centre[1], cover_top + 0.002), green_enamel, 0.002)
    for dx in (-1, 1):
        for dy in (-1, 1):
            cover.box((0.13, 0.13, 0.006), (cover_centre[0] + dx * (cs[0] / 2 - 0.075), cover_centre[1] + dy * (cs[1] / 2 - 0.075), cover_top + 0.003), brass, 0.002)
            cover.ball(0.01, (cover_centre[0] + dx * (cs[0] / 2 - 0.075), cover_centre[1] + dy * (cs[1] / 2 - 0.075), cover_top + 0.006), brass, (1, 1, 0.6), 8, 4)
    if rig['modelNodes']['parentContracts']['GA_Cover'] != 'GA_CoverPivot':
        raise RuntimeError('The cover turns on its pivot')
    cover.build(cover_pivot, parent_origin=pivot_cover, dynamic=True, values={'bake': 'dynamic'})
    catch = node('GA_Catch')
    catch_centre = (pivot_cover[0] + 1.14, pivot_cover[1] - 0.66, pivot_cover[2] + 0.052)
    catch.box((0.18, 0.1, 0.03), (catch_centre[0], catch_centre[1], cover_top + 0.015), brass, 0.006)
    catch.cyl(0.022, 0.03, (catch_centre[0] + 0.04, catch_centre[1], cover_top + 0.045), brass, segments=10)
    catch.build(cover_pivot, parent_origin=pivot_cover, dynamic=True, values={'bake': 'dynamic'})

    hinge = geometry['hinge']
    hinge_base = node('GA_CoverHingeBase')
    hinge_base.box(hinge['baseFoot']['size'], hinge['baseFoot']['center'], iron)
    for post in hinge['supports']:
        hinge_base.box(post['size'], post['center'], iron)
    structure(hinge_base)
    hinge_pin = node('GA_CoverHingePin')
    hinge_pin.cyl(hinge['pin']['size'][0] / 2, hinge['pin']['size'][1], hinge['pin']['center'], brass, axis='Y', segments=8)
    structure(hinge_pin)
    hinge_leaf = node('GA_CoverHingeLeaf')
    hl = hinge['movingLeafCenterLocal']
    hinge_leaf.box(hinge['movingLeafSize'], (pivot_cover[0] + hl[0], pivot_cover[1] + hl[1], pivot_cover[2] + hl[2]), brass)
    if rig['modelNodes']['parentContracts']['GA_CoverHingeLeaf'] != 'GA_CoverPivot':
        raise RuntimeError('The hinge leaf turns with the cover')
    hinge_leaf.build(cover_pivot, parent_origin=pivot_cover, dynamic=True, values={'bake': 'dynamic'})

    # The pencil in its brass shoe, and the three destination keys.
    shoe_spec = geometry['pencilShoe']
    shoe_centre = tuple(shoe_spec['center'])
    shoe_low = shoe_centre[2] - shoe_spec['size'][2] / 2

    def shoe_parts(item):
        sx, sy, _ = shoe_spec['size']
        item.box((sx, sy, 0.028), (shoe_centre[0], shoe_centre[1], shoe_low + 0.014), brass, 0.006)
        for dx in (-0.15, 0.15):
            item.box((0.05, sy - 0.04, 0.034), (shoe_centre[0] + dx, shoe_centre[1], shoe_low + 0.045), brass, 0.006)
        item.cyl(0.014, 0.42, (shoe_centre[0] - 0.01, shoe_centre[1], shoe_low + 0.05), pencil, axis='X', segments=6)
        item.cyl(0.014, 0.05, (shoe_centre[0] + 0.225, shoe_centre[1], shoe_low + 0.05), paper, axis='X', segments=6, top=0.004)
        item.cyl(0.005, 0.016, (shoe_centre[0] + 0.25, shoe_centre[1], shoe_low + 0.05), ink, axis='X', segments=6, top=0.001)
        item.cyl(0.017, 0.022, (shoe_centre[0], shoe_centre[1], shoe_low + 0.064), brass, segments=10)
    placed('GA_PencilShoe', shoe_centre, shoe_parts, dynamic=True, values={'bake': 'dynamic', 'actionTarget': 'pencil-shoe'})

    for name, anchor in (('GA_KeyExchange', exchange_at), ('GA_KeyTomorrow', tomorrow_at), ('GA_KeyOfficeReturn', office_at)):
        key_centre = (anchor[0], anchor[1], sheet_top + 0.0275)

        def key_parts(item, key_centre=key_centre):
            item.box((0.31, 0.17, 0.022), (key_centre[0], key_centre[1], sheet_top + 0.011), iron, 0.005)
            item.box((0.27, 0.13, 0.033), (key_centre[0], key_centre[1], sheet_top + 0.0385), brass, 0.012)
            item.box((0.2, 0.07, 0.003), (key_centre[0], key_centre[1], sheet_top + 0.0565), green_enamel, 0.001)
        placed(name, key_centre, key_parts, dynamic=True, values={'bake': 'dynamic', 'actionTarget': name})

    # Dressing where the table camera looks: a reading glass, a scale and an inkwell.
    desk = node('GA_DeskDressing')
    desk.torus((0.12, 3.42, sheet_top + 0.012), 0.085, 0.012, brass, axis='Z', major_segments=18, minor_segments=6)
    desk.cyl(0.08, 0.006, (0.12, 3.42, sheet_top + 0.008), dark_glass, segments=18)
    desk.rod((0.185, 3.355, sheet_top + 0.012), (0.28, 3.26, sheet_top + 0.014), 0.012, oak_dark, 8)
    desk.box((0.035, 0.9, 0.006), (0.37, 3.45, plate_top + 0.003), enamel, 0.001)
    for index in range(19):
        desk.box((0.014 if index % 5 else 0.024, 0.002, 0.0008), (0.362, 3.02 + index * 0.047, plate_top + 0.0064), ink)
    desk.cyl(0.05, 0.05, (1.585, 2.43, plate_top + 0.025), dark_glass, segments=12)
    desk.cyl(0.03, 0.012, (1.585, 2.43, plate_top + 0.056), brass, segments=12)
    desk.cyl(0.058, 0.008, (1.585, 2.43, plate_top + 0.004), brass, segments=12)
    desk.build(root)

    # ---- The low arm: an upper ledge carries the bracket and the arm's pin; a lower ledge the
    # iron stop and the ledger. The arm overhangs the upper ledge and tilts down to the stop.
    ledge = node('GA_ArmLedge')
    upper_top, lower_top = 0.93, 0.62
    arm_pivot_at = rig['pivots']['GA_ArmPivot']['position']
    ax, ay, az = arm_pivot_at
    ledge.box((0.9, 0.84, 0.07), (-3.2, 2.62, upper_top - 0.035), iron, 0.01)
    ledge.box((0.9, 1.02, 0.06), (-3.2, 3.86, lower_top - 0.03), iron, 0.01)
    for py, top in ((2.4, upper_top - 0.07), (2.85, upper_top - 0.07), (3.6, lower_top - 0.06), (4.15, lower_top - 0.06)):
        ledge.cyl(0.055, top - 0.06, (-3.2, py, (top + 0.06) / 2), cast, segments=10, top=0.045)
        ledge.box((0.3, 0.3, 0.035), (-3.2, py, 0.0175), iron, 0.008)
        ledge.box((0.2, 0.2, 0.03), (-3.2, py, 0.05), iron, 0.008)
        for bx in (-0.11, 0.11):
            for by in (-0.11, 0.11):
                bolt(ledge, (-3.2 + bx, py + by, 0.035), 0.016, 0.014)
    for by in (2.28, 2.96):
        for bx in (-3.58, -2.82):
            bolt(ledge, (bx, by, upper_top), 0.016, 0.012)
    for by in (3.42, 4.3):
        for bx in (-3.58, -2.82):
            bolt(ledge, (bx, by, lower_top), 0.016, 0.012)
    # The pin block on the upper ledge, the stop the arm meets on the lower one, and a hooded lamp.
    for dx in (-0.115, 0.115):
        ledge.box((0.04, 0.12, az + 0.09 - upper_top), (ax + dx, ay - 0.02, (az + 0.09 + upper_top) / 2), iron, 0.008)
    ledge.box((0.26, 0.16, 0.08), (ax, ay + 0.49, lower_top + 0.04), iron, 0.01)
    structure(ledge)
    # The raking lamp stands on the upper ledge. The runtime's arm light sits at the mouth of its shade.
    arm_lamp = node('GA_ArmLamp', tones=True)
    arm_light = next(light for light in rig['runtimeLights'] if light['name'] == 'GA_Light_Arm')
    mouth = Vector((arm_light['position'][0], -arm_light['position'][2], arm_light['position'][1]))
    aim = (Vector((arm_light['target'][0], -arm_light['target'][2], arm_light['target'][1])) - mouth).normalized()
    shade_at = mouth - aim * 0.09
    lamp_x, lamp_y = -3.52, 2.34
    arm_lamp.cyl(0.07, 0.02, (lamp_x, lamp_y, upper_top + 0.01), brass, segments=14)
    arm_lamp.rod((lamp_x, lamp_y, upper_top + 0.02), (lamp_x, lamp_y, upper_top + 0.44), 0.011, brass, 8)
    arm_lamp.ball(0.02, (lamp_x, lamp_y, upper_top + 0.44), brass, segments=8, rings=6)
    arm_lamp.rod((lamp_x, lamp_y, upper_top + 0.44), tuple(shade_at - aim * 0.065), 0.009, brass, 8)
    bell_shade(arm_lamp, shade_at + aim * 0.065, aim, 0.095, 0.13, bulb=0.02, segments=18, rim_tone=0.018)
    arm_lamp.build(root, dynamic=True, values={'bake': 'dynamic', 'stageSurface': 'structure'})

    bracket_at = rig['pivots']['GA_BracketPivot']['position']
    bracket_pivot = empty('GA_BracketPivot', root, bracket_at, dynamic=True, values={'bake': 'dynamic', 'actionTarget': 'bracket'})
    bracket = node('GA_Bracket')
    bz = upper_top
    bracket.cyl(0.045, 0.05, (bracket_at[0], bracket_at[1], bz + 0.025), iron, segments=12)
    bracket.cyl(0.018, 0.075, (bracket_at[0], bracket_at[1], bz + 0.0375), brass, segments=8)
    bracket.box((0.36, 0.07, 0.03), (bracket_at[0] - 0.2, bracket_at[1], bz + 0.02), iron, 0.006)
    bracket.box((0.07, 0.2, 0.03), (bracket_at[0] - 0.36, bracket_at[1] - 0.065, bz + 0.02), iron, 0.006)
    bracket.cyl(0.02, 0.05, (bracket_at[0] - 0.36, bracket_at[1] - 0.14, bz + 0.045), iron, segments=8)
    bracket.build(bracket_pivot, parent_origin=bracket_at, dynamic=True, values={'bake': 'dynamic'})
    # The section sheet lies under the bracket at rest. It follows the pivot, so it is authored
    # turned back by the runtime's bracket travel and lands on the rest footprint when shown.
    bracket_sheet = node('GA_BracketSheet')
    travel = Matrix.Translation(Vector(bracket_at)) @ Matrix.Rotation(-1.05, 4, 'Z')
    bracket_sheet.box((0.44, 0.24, 0.004), None, paper, matrix=travel @ Matrix.Translation(Vector((-0.2, -0.03, bz + 0.002 - bracket_at[2]))))
    for index in range(4):
        bracket_sheet.box((0.3 - 0.05 * (index % 2), 0.004, 0.0008), None, ink,
                          matrix=travel @ Matrix.Translation(Vector((-0.2, 0.04 - index * 0.045, bz + 0.0044 - bracket_at[2]))))
    bracket_sheet.build(bracket_pivot, parent_origin=bracket_at, dynamic=True, values={'bake': 'dynamic'})

    arm_pivot = empty('GA_ArmPivot', root, arm_pivot_at, dynamic=True, values={'bake': 'dynamic', 'actionTarget': 'arm'})
    arm = node('GA_Arm')
    arm.box((0.16, 0.62, 0.1), (ax, ay + 0.22, az), iron, 0.012)
    arm.box((0.19, 0.16, 0.13), (ax, ay, az), iron, 0.012)
    arm.box((0.1, 0.36, 0.012), (ax, ay + 0.2, az + 0.056), brass, 0.003)
    for index in range(3):
        arm.cyl(0.011, 0.008, (ax, ay + 0.08 + index * 0.12, az + 0.066), iron, segments=6)
    # The pin the arm turns on: a brass rod through the block, with a head on each cheek.
    arm.cyl(0.02, 0.3, (ax, ay, az), brass, axis='X', segments=10)
    for dx in (-0.142, 0.142):
        arm.cyl(0.034, 0.016, (ax + dx, ay, az), brass, axis='X', segments=10)
    # Under the leather, the strap's tongue with its two buckle holes.
    holes = rig['anchors']['A_BuckleHoles']['position']
    arm.box((0.17, 0.1, 0.006), (ax, holes[1], az + 0.053), enamel, 0.002)
    for dx in (-0.035, 0.035):
        arm.cyl(0.012, 0.002, (ax + dx, holes[1], az + 0.0572), ink, segments=10)
    arm.build(arm_pivot, parent_origin=arm_pivot_at, dynamic=True, values={'bake': 'dynamic'})

    # The leather over the arm's end. Its flap is hinged at the far edge and folds back to show the holes.
    fold_origin = (ax, ay + 0.535, az + 0.0565)
    fold = node('GA_LeatherFold')
    fold.box((0.2, 0.11, 0.012), (ax, ay + 0.48, az + 0.0625), leather, 0.004)
    fold.box((0.2, 0.012, 0.09), (ax, ay + 0.537, az + 0.02), leather, 0.004)
    fold.box((0.03, 0.02, 0.016), (ax, ay + 0.435, az + 0.0765), brass, 0.004)
    fold.build(arm_pivot, origin=fold_origin, parent_origin=arm_pivot_at, dynamic=True,
               values={'bake': 'dynamic', 'mountedOn': 'GA_ArmPivot'})
    # The pad between the arm's end and the stop stays on the arm.
    pad = node('GA_LeatherPad')
    pad.box((0.2, 0.1, 0.025), (ax, ay + 0.48, az - 0.0625), leather, 0.006)
    for dx in (-0.102, 0.102):
        pad.box((0.008, 0.1, 0.11), (ax + dx, ay + 0.48, az - 0.005), leather, 0.002)
    pad.build(arm_pivot, parent_origin=arm_pivot_at, dynamic=True, values={'bake': 'dynamic'})

    ledger = node('GA_Ledger')
    ly = 3.98
    ledger.box((0.56, 0.42, 0.012), (-3.2, ly, lower_top + 0.006), oxblood, 0.004)
    for side in (-1, 1):
        ledger.box((0.255, 0.38, 0.022), (-3.2 + side * 0.133, ly, lower_top + 0.023), paper, 0.004)
    ledger.box((0.012, 0.38, 0.016), (-3.2, ly, lower_top + 0.018), oxblood)
    page_z = lower_top + 0.0344
    for row in range(4):
        ledger.box((0.19, 0.003, 0.0008), (-3.2 - 0.133, ly + 0.14 - row * 0.055, page_z), ink)
    jump = rig['anchors']['A_InkJump']['position']
    dash = rig['anchors']['A_StraightDash']['position']
    ledger.box((0.09, 0.004, 0.0008), (jump[0] - 0.05, jump[1], page_z), ink)
    ledger.box((0.05, 0.005, 0.0008), (jump[0] + 0.012, jump[1] + 0.012, page_z), ink, rz=34)
    ledger.box((0.05, 0.004, 0.0008), (jump[0] + 0.055, jump[1] + 0.026, page_z), ink)
    ledger.box((0.16, 0.005, 0.0008), (dash[0], dash[1], page_z), ink)
    for row in range(2):
        ledger.box((0.19, 0.003, 0.0008), (-3.2 + 0.133, ly - 0.07 - row * 0.055, page_z), ink)
    ledger.rod((-3.2 + 0.1, ly + 0.25, lower_top + 0.012), (-3.2 + 0.31, ly + 0.2, lower_top + 0.012), 0.009, pencil, 6)
    ledger.build(root, values={'stageSurface': 'receiver'})

    # ---- The repair anchor: a bolted bearing foot beyond the table's rear right corner.
    foot_at = rig['stage']['repairFoot']['position']
    bfx, bfy = foot_at[0], foot_at[1]
    bearing_foot = node('GA_BearingFoot')
    bearing_foot.box((0.66, 0.66, 0.05), (bfx, bfy, 0.025), iron, 0.01)
    bearing_foot.box((0.5, 0.5, 0.36), (bfx, bfy, 0.23), cast, 0.03)
    bearing_foot.box((0.56, 0.56, 0.05), (bfx, bfy, 0.435), cast, 0.012)
    bearing_foot.box((0.66, 0.66, 0.06), (bfx, bfy, 0.49), iron, 0.012)
    for dx in (-0.27, 0.27):
        for dy in (-0.27, 0.27):
            bolt(bearing_foot, (bfx + dx, bfy + dy, 0.05), 0.026, 0.024, brass)
            bolt(bearing_foot, (bfx + dx, bfy + dy, 0.52), 0.02, 0.018)
    # An iron saddle clamps the shim; the tag hangs on a brass stem beside it.
    for dy in (-0.2, 0.2):
        bearing_foot.box((0.3, 0.05, 0.05), (bfx, bfy + dy, 0.545), iron, 0.008)
    tag_at = rig['pivots']['GA_RepairTagPivot']['position']
    bearing_foot.cyl(0.035, 0.012, (tag_at[0], tag_at[1], 0.526), brass, segments=10)
    bearing_foot.rod((tag_at[0], tag_at[1], 0.52), (tag_at[0], tag_at[1], tag_at[2] - 0.009), 0.012, brass, 8)
    structure(bearing_foot)
    installed = node('GA_InstalledShim')
    installed.box((0.2, 0.32, 0.045), (bfx, bfy, 0.5425), brass, 0.004)
    installed.build(root, values={'stageSurface': 'receiver'})
    shim_highlight = node('GA_ShimHighlight')
    shim_highlight.box((0.205, 0.325, 0.006), (bfx, bfy, 0.568), enamel)
    shim_highlight.build(root, values={'stageSurface': 'receiver'})

    # A hooded lamp on the table's rear corner looks down on the foot. The runtime's repair light
    # sits at the mouth of its shade.
    repair_lamp = node('GA_RepairLamp', tones=True)
    repair_light = next(light for light in rig['runtimeLights'] if light['name'] == 'GA_Light_Repair')
    mouth = Vector((repair_light['position'][0], -repair_light['position'][2], repair_light['position'][1]))
    aim = (Vector((repair_light['target'][0], -repair_light['target'][2], repair_light['target'][1])) - mouth).normalized()
    shade_at = mouth - aim * 0.09
    rlx, rly = 1.56, 4.5
    repair_lamp.cyl(0.065, 0.02, (rlx, rly, plate_top + 0.01), brass, segments=14)
    repair_lamp.rod((rlx, rly, plate_top + 0.02), (rlx, rly, plate_top + 0.42), 0.011, brass, 8)
    repair_lamp.ball(0.02, (rlx, rly, plate_top + 0.42), brass, segments=8, rings=6)
    repair_lamp.rod((rlx, rly, plate_top + 0.42), tuple(shade_at - aim * 0.065), 0.009, brass, 8)
    bell_shade(repair_lamp, shade_at + aim * 0.065, aim, 0.095, 0.13, bulb=0.02, segments=18, rim_tone=0.018)
    repair_lamp.build(root, dynamic=True, values={'bake': 'dynamic', 'stageSurface': 'structure'})

    repair_tag = empty('GA_RepairTagPivot', root, tag_at, dynamic=True, values={'bake': 'dynamic', 'actionTarget': 'repair-tag'})
    spare_local = rig['pivots']['GA_SparePivot']['position']
    spare_at = tuple(tag_at[index] + spare_local[index] for index in range(3))
    spare = empty('GA_SparePivot', repair_tag, spare_local, dynamic=True, values={'bake': 'dynamic', 'actionTarget': 'spare-shim'})
    repair = geometry['repair']
    tag = node('GA_RepairTag')
    tag.box(repair['tagSize'], tag_at, paper, 0.003)
    tag.torus((tag_at[0] - 0.17, tag_at[1] + 0.11, tag_at[2] + 0.0095), 0.014, 0.004, brass, axis='Z', major_segments=10, minor_segments=4)
    for row in range(3):
        tag.box((0.14, 0.003, 0.0008), (tag_at[0] - 0.1, tag_at[1] - 0.02 - row * 0.04, tag_at[2] + 0.0094), ink)
    tag.build(repair_tag, parent_origin=tag_at, dynamic=True, values={'bake': 'dynamic'})
    stitching = geometry['stitching']
    stitch_parents = {'GA_RepairTagPivot': (repair_tag, tag_at), 'GA_SparePivot': (spare, spare_at)}
    lower_spec = stitching['lower']
    lower_parent, lower_origin = stitch_parents[lower_spec['parent']]
    lower = node(lower_spec['node'])
    for index in range(lower_spec['segments']):
        start = (lower_origin[0] + lower_spec['start'][0], lower_origin[1] + lower_spec['start'][1] + index * lower_spec['stepY'], lower_origin[2] + lower_spec['start'][2])
        end = tuple(start[axis] + lower_spec['endOffset'][axis] for axis in range(3))
        lower.rod(start, end, lower_spec['radius'], thread, 5)
    lower.build(lower_parent, parent_origin=lower_origin, dynamic=True, values={'bake': 'dynamic', 'supportedBy': lower_spec['supportedBy']})
    upper_spec = stitching['upper']
    upper_parent, upper_origin = stitch_parents[upper_spec['parent']]
    upper = node(upper_spec['node'])
    for index in range(upper_spec['segments']):
        y = upper_origin[1] + upper_spec['start'][1] + index * upper_spec['stepY']
        upper.rod((upper_origin[0] + upper_spec['start'][0], y, upper_origin[2] + upper_spec['start'][2]),
                  (upper_origin[0] + upper_spec['endX'], y, upper_origin[2] + upper_spec['start'][2]), upper_spec['radius'], thread, 5)
    upper.build(upper_parent, parent_origin=upper_origin, dynamic=True, values={'bake': 'dynamic', 'supportedBy': upper_spec['supportedBy']})
    spare_shim = node('GA_SpareShim')
    spare_shim.box(repair['spareShimSize'], spare_at, brass, 0.003)
    spare_shim.build(spare, parent_origin=spare_at, dynamic=True, values={'bake': 'dynamic'})

    # ---- The bench against the entrance-side post: oak slats on cast ends.
    bench = node('GA_Bench', tones=True)
    bcx, bcy, seat_top = -5.55, 0.92, 0.62
    for index in range(5):
        bench.box((1.6, 0.096, 0.045), (bcx, bcy - 0.216 + index * 0.108, seat_top - 0.0225), oak, 0.008, tone=rng.uniform(0.86, 1.06))
    for bx in (-6.22, -4.88):
        bench.box((0.06, 0.5, 0.05), (bx, bcy, seat_top - 0.07), cast, 0.008)
        for by in (bcy - 0.2, bcy + 0.2):
            bench.box((0.06, 0.06, seat_top - 0.095 - 0.04), (bx, by, (seat_top - 0.095 + 0.04) / 2), cast, 0.01)
            bench.box((0.12, 0.12, 0.04), (bx, by, 0.02), cast, 0.008)
        bench.box((0.04, 0.34, 0.04), (bx, bcy, 0.2), cast, 0.006)
    bench.box((1.3, 0.035, 0.035), (bcx, bcy, 0.2), cast, 0.006)
    bench.box((1.5, 0.03, 0.06), (bcx, bcy - 0.245, seat_top - 0.075), oak_dark, 0.006)
    bench.build(root, values={'stageSurface': 'receiver'})
    page_centre = (-5.55, 0.92, seat_top + 0.006)

    def page_parts(item):
        item.box((0.62, 0.38, 0.012), page_centre, paper, 0.002)
        item.box((0.005, 0.38, 0.0125), (page_centre[0], page_centre[1], page_centre[2]), ink)
        for row in range(4):
            item.box((0.22, 0.004, 0.0008), (page_centre[0] + 0.15, page_centre[1] + 0.1 - row * 0.055, page_centre[2] + 0.0064), ink)
    placed('GA_BenchPage', page_centre, page_parts, dynamic=True, values={'bake': 'dynamic'})
    clip_at = (-5.55, 0.84, seat_top + 0.02)

    def bench_clip_parts(item):
        item.box((0.28, 0.1, 0.014), (clip_at[0], clip_at[1], seat_top + 0.019), iron, 0.004)
        item.cyl(0.018, 0.28, (clip_at[0], clip_at[1] - 0.04, seat_top + 0.036), iron, axis='X', segments=8)
        for dx in (-0.09, 0.09):
            item.rod((clip_at[0] + dx, clip_at[1] - 0.04, seat_top + 0.05), (clip_at[0] + dx, clip_at[1] + 0.06, seat_top + 0.03), 0.006, brass, 6)
    placed('GA_BenchClip', clip_at, bench_clip_parts, dynamic=True, values={'bake': 'dynamic', 'actionTarget': 'bench-clip'})

    # A brass sconce on the screen wall lights the bench. The runtime's bench light sits in its glass.
    sconce = node('GA_BenchSconce')
    bench_light = next(light for light in rig['runtimeLights'] if light['name'] == 'GA_Light_Bench')
    slx, sly, slz = bench_light['position'][0], -bench_light['position'][2], bench_light['position'][1]
    wall_face = 0.31
    sconce.box((0.13, 0.016, 0.24), (slx, wall_face + 0.008, slz - 0.02), brass, 0.006)
    sconce.rod((slx, wall_face + 0.016, slz - 0.1), (slx, sly, slz - 0.1), 0.012, brass, 8)
    sconce.ball(0.018, (slx, sly, slz - 0.1), brass, segments=8, rings=6)
    sconce.cyl(0.05, 0.025, (slx, sly, slz - 0.075), brass, segments=12, top=0.06)
    sconce.cyl(0.05, 0.14, (slx, sly, slz + 0.005), glow, segments=12, top=0.062)
    sconce.build(root, dynamic=True, values={'bake': 'dynamic', 'stageSurface': 'structure'})

    # A palm in a terracotta pot stands in the corner beyond the bench, clear of the note.
    px, py = -6.38, 2.05
    planter = node('GA_Planter')
    planter.cyl(0.24, 0.05, (px, py, 0.025), terracotta, segments=14)
    planter.cyl(0.21, 0.5, (px, py, 0.3), terracotta, segments=14, top=0.3)
    planter.torus((px, py, 0.55), 0.3, 0.03, terracotta, axis='Z', major_segments=14, minor_segments=6)
    planter.cyl(0.27, 0.02, (px, py, 0.54), soil, segments=14)
    structure(planter)
    foliage = node('GA_Foliage')
    foliage.cyl(0.035, 0.5, (px, py, 0.8), leather, segments=8, top=0.026)
    for index in range(11):
        angle = math.tau * index / 11 + 0.3
        reach = 0.5 + 0.14 * (index % 3)
        rise = 1.0 + 0.16 * ((index * 5) % 4)
        mat = frond if index % 2 else frond_light
        spine = []
        for step in range(7):
            t = step / 6
            out = reach * t
            height = 1.02 + rise * math.sin(t * math.pi * 0.62) - 0.5 * t * t
            spine.append((px + math.cos(angle) * out, py + math.sin(angle) * out, height))
        side = (-math.sin(angle), math.cos(angle))
        for step in range(6):
            a, b = spine[step], spine[step + 1]
            wa = 0.02 + 0.09 * math.sin((step + 0.3) / 6.3 * math.pi)
            wb = 0.02 + 0.09 * math.sin((step + 1.3) / 6.3 * math.pi) if step < 5 else 0.004
            foliage.poly(((a[0] - side[0] * wa, a[1] - side[1] * wa, a[2] - 0.03), (b[0] - side[0] * wb, b[1] - side[1] * wb, b[2] - 0.03), b, a), mat)
            foliage.poly(((a[0] + side[0] * wa, a[1] + side[1] * wa, a[2] - 0.03), a, b, (b[0] + side[0] * wb, b[1] + side[1] * wb, b[2] - 0.03)), mat)
    foliage.build(root, values={'supportedBy': 'GA_Planter'})

    # ---- The lamp over the table: an enamel shade on a rod from a bar across two roof rails.
    pendant = node('GA_TableLamp', tones=True)
    lamp_spec = next(light for light in rig['runtimeLights'] if light['name'] == 'GA_Light_Pencil')
    plx, ply, plz = lamp_spec['position'][0], -lamp_spec['position'][2], lamp_spec['position'][1]
    rail_low = rails['origin'][2] - rails['size'][2] / 2
    pendant.box((0.035, 0.82, 0.03), (plx, ply, rail_low - 0.015), iron)
    for dy in (-0.375, 0.375):
        pendant.box((0.05, 0.07, 0.1), (plx, ply + dy, rail_low + 0.02), iron, 0.006)
    pendant.rod((plx, ply, rail_low - 0.03), (plx, ply, plz + 0.46), 0.012, iron, 8)
    pendant.cyl(0.045, 0.1, (plx, ply, plz + 0.45), brass, segments=12)
    # The bell hangs with its mouth just above the light, open straight down over the table.
    bell_shade(pendant, (plx, ply, plz + 0.1), (0.0, 0.0, -1.0), 0.3, 0.3, bulb=0.036)
    pendant.build(root, dynamic=True, values={'bake': 'dynamic'})

    # ---- The back wall behind the table: a plan chest, rolled drawings and a framed elevation.
    chest = node('GA_PlanChest', tones=True)
    ccx, depth, cw, ch = 0.0, 0.78, 3.2, 1.1
    cyc = wall_y - 0.012 - depth / 2
    chest.box((cw + 0.08, depth + 0.04, 0.1), (ccx, cyc, 0.05), oak_dark, 0.012)
    chest.box((cw, depth, ch - 0.1), (ccx, cyc, 0.1 + (ch - 0.1) / 2), oak_dark, 0.012)
    chest.box((cw + 0.1, depth + 0.06, 0.045), (ccx, cyc, ch + 0.0225), oak, 0.012)
    face_y = cyc - depth / 2
    for column in range(2):
        for row in range(6):
            dx = ccx + (column - 0.5) * (cw / 2)
            dz = 0.2 + row * 0.148
            chest.box((cw / 2 - 0.1, 0.022, 0.128), (dx, face_y - 0.011, dz + 0.064), oak, 0.006, tone=rng.uniform(0.84, 1.06))
            for hx in (-0.42, 0.42):
                chest.box((0.13, 0.02, 0.028), (dx + hx, face_y - 0.03, dz + 0.05), brass, 0.006)
            chest.box((0.12, 0.006, 0.04), (dx, face_y - 0.025, dz + 0.078), enamel, 0.001)
    for index, (rx, length, radius) in enumerate(((-1.05, 0.95, 0.045), (-0.9, 0.8, 0.038), (-0.2, 1.0, 0.05), (0.55, 0.9, 0.04), (0.72, 0.7, 0.045))):
        chest.cyl(radius, length, (ccx + rx, cyc - 0.05 + 0.09 * (index % 2), ch + 0.045 + radius), paper, axis='X', segments=10)
    chest.box((0.5, 0.36, 0.06), (ccx + 1.2, cyc, ch + 0.075), oxblood, 0.008)
    chest.box((0.46, 0.33, 0.05), (ccx + 1.2, cyc, ch + 0.13), leather, 0.008)
    chest.build(root)

    frame = node('GA_FramedElevation')
    fz, fw, fh = 2.55, 2.5, 1.45
    fy = wall_y - 0.02
    frame.box((fw, 0.03, fh), (ccx, fy, fz), oak_dark, 0.01)
    for dz in (-1, 1):
        frame.box((fw + 0.1, 0.06, 0.09), (ccx, fy - 0.01, fz + dz * (fh / 2 + 0.005)), oak, 0.014)
    for dx in (-1, 1):
        frame.box((0.09, 0.06, fh + 0.1), (ccx + dx * (fw / 2 + 0.005), fy - 0.01, fz), oak, 0.014)
    frame.box((fw - 0.16, 0.008, fh - 0.16), (ccx, fy - 0.02, fz), paper)
    line_y = fy - 0.0245

    def rule(x0, z0, x1, z1, width=0.012):
        length = math.hypot(x1 - x0, z1 - z0)
        angle = math.atan2(z1 - z0, x1 - x0)
        turn = Matrix.Translation(Vector(((x0 + x1) / 2, line_y, (z0 + z1) / 2))) @ Matrix.Rotation(-angle, 4, 'Y')
        frame.box((length, 0.001, width), None, ink, matrix=turn)

    base_z, head_z = fz - 0.5, fz + 0.38
    rule(ccx - 1.05, base_z, ccx + 1.05, base_z, 0.016)
    for column_x in (ccx - 0.86, ccx + 0.86):
        rule(column_x - 0.03, base_z, column_x - 0.03, head_z)
        rule(column_x + 0.03, base_z, column_x + 0.03, head_z)
        rule(column_x - 0.1, base_z + 0.05, column_x + 0.1, base_z + 0.05, 0.02)
    rule(ccx - 0.95, head_z + 0.03, ccx + 0.95, head_z + 0.03, 0.028)
    rule(ccx - 0.95, head_z + 0.1, ccx + 0.95, head_z + 0.1, 0.01)
    for index in range(9):
        strap_x = ccx - 0.72 + index * 0.18
        rule(strap_x, head_z, strap_x, head_z - 0.2, 0.008)
        rule(strap_x - 0.06, head_z - 0.21, strap_x + 0.06, head_z - 0.21, 0.014)
    for side in (-1, 1):
        rule(ccx + side * 0.83, head_z - 0.02, ccx + side * 0.56, head_z + 0.02, 0.01)
    frame.build(root)

    # ---- Stage right: a drawing horse with hung sheets frames the edge of the arrival view.
    horse = node('GA_DrawingHorse', tones=True)
    hx0, hy0, turn = 2.3, 1.55, math.radians(-24)
    spin = Matrix.Translation(Vector((hx0, hy0, 0.0))) @ Matrix.Rotation(turn, 4, 'Z')

    def horse_box(size, at, mat, bevel=0.0, tone=1.0):
        horse.box(size, None, mat, bevel, tone=tone, matrix=spin @ Matrix.Translation(Vector(at)))

    for side in (-0.55, 0.55):
        horse_box((0.07, 0.07, 1.85), (side, 0.0, 0.925), oak_dark, 0.01)
        horse_box((0.08, 0.6, 0.06), (side, 0.0, 0.03), oak_dark, 0.01)
        for fy in (-0.2, 0.2):
            horse.box((0.05, 0.05, 0.62), None, oak_dark, 0.008,
                      matrix=spin @ Matrix.Translation(Vector((side, fy * 0.62, 0.32))) @ Matrix.Rotation(math.copysign(0.42, fy), 4, 'X'))
    for z in (1.82, 1.25, 0.3):
        horse_box((1.17, 0.045, 0.06), (0.0, 0.0, z), oak, 0.008)
    for index, (sx, length, shade) in enumerate(((-0.3, 1.1, 1.0), (0.0, 1.32, 0.93), (0.31, 0.98, 1.04))):
        horse_box((0.28, 0.006, length), (sx, -0.03, 1.79 - length / 2), paper, tone=shade)
        horse_box((0.07, 0.03, 0.05), (sx, -0.035, 1.8), brass, 0.006)
        for row in range(4):
            horse_box((0.2, 0.001, 0.006), (sx, -0.0336, 1.62 - row * 0.12 - index * 0.03), ink)
    horse.build(root)

    # ---- Foreground: the inspector's stool at the table and a basket of rolled drawings.
    front = node('GA_Foreground', tones=True)
    stx, sty = -0.85, 1.72
    front.cyl(0.2, 0.05, (stx, sty, 0.66), leather, segments=16)
    front.cyl(0.21, 0.025, (stx, sty, 0.6225), oak_dark, segments=16)
    front.cyl(0.03, 0.26, (stx, sty, 0.48), iron, segments=8)
    front.cyl(0.05, 0.05, (stx, sty, 0.34), iron, segments=8)
    for index in range(4):
        angle = math.tau * index / 4 + 0.5
        foot_at = (stx + math.cos(angle) * 0.27, sty + math.sin(angle) * 0.27, 0.015)
        front.rod((stx, sty, 0.34), (foot_at[0], foot_at[1], 0.03), 0.018, iron, 6)
        front.cyl(0.035, 0.03, foot_at, iron, segments=8)
    front.torus((stx, sty, 0.22), 0.17, 0.012, brass, axis='Z', major_segments=16, minor_segments=5)
    for index in range(4):
        angle = math.tau * index / 4 + 0.5
        front.rod((stx + math.cos(angle) * 0.17, sty + math.sin(angle) * 0.17, 0.22), (stx + math.cos(angle) * 0.13, sty + math.sin(angle) * 0.13, 0.2), 0.012, brass, 5)
    bkx, bky = 1.3, 1.0
    front.cyl(0.19, 0.03, (bkx, bky, 0.015), oak_dark, segments=12)
    for index in range(12):
        angle = math.tau * index / 12
        front.box((0.085, 0.012, 0.62), None, oak, 0.004, tone=rng.uniform(0.85, 1.06),
                  matrix=Matrix.Translation(Vector((bkx + math.cos(angle) * 0.19, bky + math.sin(angle) * 0.19, 0.33))) @ Matrix.Rotation(angle + math.pi / 2, 4, 'Z'))
    for z in (0.14, 0.56):
        front.torus((bkx, bky, z), 0.2, 0.01, brass, axis='Z', major_segments=14, minor_segments=5)
    for index, (dx, dy, length, lean) in enumerate(((-0.06, 0.03, 1.05, 0.12), (0.07, 0.05, 0.92, -0.1), (0.0, -0.07, 1.18, 0.05), (0.08, -0.04, 0.8, 0.16))):
        low = (bkx + dx, bky + dy, 0.03)
        high = (bkx + dx + lean * 1.2, bky + dy + lean * 0.5 * (-1) ** index, 0.03 + length)
        front.rod(low, high, 0.04 + 0.006 * (index % 2), paper, 8)
    front.build(root)

    # Rig anchors are named nodes for the runtime's lettering and leaders.
    for name, anchor in rig['anchors'].items():
        empty(name, root, anchor['position'], values={
            'anchor': True,
            'semanticParent': anchor.get('parent', ''),
            **({'batch': anchor['binding']['batch'], 'instanceId': anchor['binding']['instanceId']}
               if anchor.get('binding') else {}),
        })
    for name, derived in rig['derivedAnchors'].items():
        path = rig['strokePaths'][derived['path']]
        position = midpoint_by_length(path['points'], derived['fractionByLength'])
        empty(name, root, position, values={'anchor': True, 'derivedFrom': derived['path']})

    expected_names = set(rig['modelNodes']['required']) | set(rig['modelNodes']['auxiliary']) | set(rig['anchors']) | set(rig['derivedAnchors'])
    actual_names = {obj.name for obj in scene.objects}
    missing = sorted(expected_names - actual_names)
    if missing:
        raise RuntimeError('Missing authored node names: ' + ', '.join(missing))
    if len(actual_names) != len(scene.objects):
        raise RuntimeError('Duplicate authored node names')
    for child, parent in rig['modelNodes']['parentContracts'].items():
        child_object = scene.objects.get(child)
        if child_object is None or child_object.parent is None or child_object.parent.name != parent:
            raise RuntimeError(f'Model parent contract mismatch: {child} must follow {parent}')
    if not VALUE_STUDY:
        bake_atlases([obj for obj in scene.objects if obj.type == 'MESH'])
    # Lettering is exported as mesh, authored upright for the side it is read from.
    if any(obj.type != 'MESH' and obj.type != 'EMPTY' for obj in scene.objects):
        raise RuntimeError('Only meshes and empties are exported')
    if any(any(component <= 0 for component in obj.scale) for obj in scene.objects):
        raise RuntimeError('Mirrored or zero object scale is not allowed')
    if any(any(abs(angle) > 1e-9 for angle in obj.rotation_euler) for obj in scene.objects):
        raise RuntimeError('Nodes carry translation only; rotation belongs in the mesh')

    # The runtime keeps one draw per material for every node it poses, hits or reveals (the rig's
    # required nodes, pivots and anchor parents, with their children) and merges the remaining
    # static dressing into one draw per material.
    kept = set(rig['modelNodes']['required']) | set(rig['pivots']) | {anchor['parent'] for anchor in rig['anchors'].values()}

    def keeps_own_draw(obj):
        while obj is not None and obj.name != rig['modelNodes']['root']:
            if obj.name in kept or obj.get('bake') == 'dynamic':
                return True
            obj = obj.parent
        return False

    triangles = 0
    calls = 0
    merged_materials = set()
    prototypes = {entry['node']: entry for entry in rig['instances']['prototypes'].values()}
    for obj in scene.objects:
        if obj.type != 'MESH':
            continue
        mesh_triangles = sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons)
        if obj.name in prototypes:
            if mesh_triangles != prototypes[obj.name]['trianglesPerInstance']:
                raise RuntimeError(f'{obj.name} has {mesh_triangles} triangles; the rig records {prototypes[obj.name]["trianglesPerInstance"]}')
            triangles += mesh_triangles * prototypes[obj.name]['totalCount']
            continue
        triangles += mesh_triangles
        if keeps_own_draw(obj):
            calls += len({material.name for material in obj.data.materials})
        else:
            merged_materials.update((material.name, bool(obj.data.color_attributes)) for material in obj.data.materials)
    calls += len(merged_materials) + len(rig['instances']['batches'])
    if triangles > rig['budget']['maxTriangles']:
        raise RuntimeError(f'Great Atrium exceeds its triangle budget: {triangles} > {rig["budget"]["maxTriangles"]}')
    if os.environ.get('GA_BUILD_REPORT'):
        for obj in sorted(scene.objects, key=lambda item: item.name):
            if obj.type == 'MESH':
                print('GA_NODE', obj.name, len(obj.data.materials), sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons), flush=True)
    # A value study keeps one flat material to a surface, so its draws are not the shipped count.
    if calls > rig['budget']['maxCalls'] and not VALUE_STUDY:
        raise RuntimeError(f'Great Atrium exceeds its draw-call budget: {calls} > {rig["budget"]["maxCalls"]}')

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    bpy.ops.object.select_all(action='SELECT')
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(output_path),
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_extras=True,
        export_texcoords=False,
        export_attributes=not VALUE_STUDY,
        export_normals=True,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=False,
        export_image_format='AUTO',
    )
    print(f'GREAT_ATRIUM_SOURCE {os.path.abspath(output_path)}', flush=True)
    print(f'GREAT_ATRIUM_BUDGET calls={calls}/{rig["budget"]["maxCalls"]} triangles={triangles}/{rig["budget"]["maxTriangles"]} lights={len(rig["runtimeLights"])}/{rig["budget"]["runtimeLights"]}', flush=True)


arguments = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(arguments) != 1:
    raise SystemExit('Usage: blender -b --factory-startup --python build.py -- <source.glb>')
build(arguments[0])
