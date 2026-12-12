"""The Outline Room stage set: the Blender source of the room's glTF.

Usage: blender -b --factory-startup --python build.py -- <source.glb>

A municipal pattern room, about 1936: a measuring and reproduction workshop with one drafting bench,
a pantograph that draws on two ground-glass leaves, a comparison hood holding two specimen tins, and
a service drawer. The numbers the runtime also needs (leaf centres, hinge lines, arm lengths, the
outline's path) are read from the room's stage-data.json, so a pose and its geometry cannot drift.

Points in this file are authored as (x, depth, height) in metres: x toward the visitor's left as
seen from the entry, depth away from the entry wall, height above the floor. `P` turns one into
Blender world (x, -depth, height); the exporter then writes y up, so a node sits at (x, height,
depth) in the model's frame.

Surfaces leave this file in the Exchange's three kinds (see scripts/blender/rooms/exchange/build.py):
atlas parts baked by propkit into one shared texture set, plain parts with a flat material kept out
of the atlas, and printed parts mapped onto one drawn atlas. OUTLINE_VALUE_STUDY=1 skips the bakes
and gives every part its palette value alone, for judging light and composition before materials.
"""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(HERE, '../../props')))
from propkit import bake as bakemod, geo, kit, mats  # noqa: E402
from propkit.nodes import hex_rgb  # noqa: E402

with open(os.path.join(HERE, '../../../../apps/web/src/chambers/annex-codex/stage-data.json')) as handle:
    DATA = json.load(handle)

VALUE_STUDY = os.environ.get('OUTLINE_VALUE_STUDY', '0') == '1'
ATLAS_SIZE = dict(fittings=int(os.environ.get('OUTLINE_ATLAS', '2048')), furniture=int(os.environ.get('OUTLINE_FURNITURE_ATLAS', '1024')))

ROOM = DATA['room']
BENCH = DATA['bench']
BED = DATA['bed']
LEAVES = DATA['leaves']
OUTLINE = DATA['outline']
PANTO = DATA['pantograph']
SLED = DATA['sled']
TINS = DATA['tins']
CATCH = DATA['catch']
STYLUS = DATA['stylus']
BOAT = DATA['boat']
CLOTH = DATA['cloth']
DRAWER = DATA['drawer']
LAMP = DATA['lamp']
WINDOW = DATA['window']

# Palette, as designer sRGB. A rendered surface lands far below its swatch: see the art direction.
PALETTE = dict(
    iron=('#23211E', 0.5, 0.25),
    oak=('#302B25', 0.66, 0.0),
    bench_top=('#5A4838', 0.62, 0.0),
    bench_dark=('#3F3429', 0.68, 0.0),
    plaster=('#77776B', 0.93, 0.0),
    ceiling=('#4C4B44', 0.95, 0.0),
    terrazzo=('#535954', 0.72, 0.0),
    enamel=('#3B4944', 0.52, 0.0),
    steel=('#46524B', 0.5, 0.1),
    baize=('#4D5A49', 0.95, 0.0),
    felt=('#3A4038', 0.97, 0.0),
    oxblood=('#5C3536', 0.6, 0.0),
    brass=('#897044', 0.44, 0.85),
    brass_bright=('#B9A06A', 0.26, 0.9),
    nickel=('#8F8C84', 0.5, 0.8),
    steel_bright=('#9A9C99', 0.4, 0.85),
    card=('#CFC3A6', 0.9, 0.0),
    bone=('#DDD5C8', 0.45, 0.0),
    glaze=('#667E95', 0.2, 0.0),
    cotton=('#CFC8B8', 0.97, 0.0),
    boat=('#8A6A48', 0.5, 0.0),
    ink=('#201A14', 0.7, 0.0),
    duct=('#0E0D0C', 0.9, 0.0),
    reflector=('#CFC6B2', 0.5, 0.0),
    lamp_black=('#111110', 0.34, 0.2),
    cord=('#2A2420', 0.9, 0.0),
)


def P(x, depth, height):
    """An authored point in Blender world."""
    return (x, -depth, height)


def flat_material(name, colour, roughness=0.8, metallic=0.0, glow=None, strength=0.0, alpha=1.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = next(node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value = (*colour[:3], 1.0)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    if glow is not None:
        shader.inputs['Emission Color'].default_value = (*glow[:3], 1.0)
        shader.inputs['Emission Strength'].default_value = strength
    if alpha < 1.0:
        shader.inputs['Alpha'].default_value = alpha
        material.surface_render_method = 'BLENDED'
    return material


# How each material key leaves this file. Anything not listed here is a propkit recipe baked to an atlas.
SCAN_KEYS = {'terrazzo', 'plaster', 'ceiling', 'oak_arch'}
LINING_BANDS = (0.42, 0.27, 0.17, 0.11, 0.07)
PLAIN_KEYS = {'glass', 'window_glass', 'lamp_glass', 'hood_glass', 'wax', 'duct', 'pilot'} | {f'lamp_lining_{i}' for i in range(len(LINING_BANDS))}
PRINT_KEYS = {'paper_print', 'plate_print'}
# Furniture seen across the room shares the smaller atlas; everything handled or seen close takes the larger.
FURNITURE = {
    'EndCabinet', 'PlanChest', 'PlanChestRolls', 'RegisterCabinet', 'FilingCabinet', 'FittingsCupboard', 'WallShelf',
    'RearShelf', 'ComparisonHood', 'HoodReflector', 'Stool', 'TaskLampArm', 'WallConduit', 'PortraitFrame', 'PilotBox',
    'Static_Blackened_cast_iron_·_warm_rubbed_edges', 'EntryDoor',
}


def make_materials(atlas=None):
    m = {key: flat_material(key, hex_rgb(colour), roughness, metallic) for key, (colour, roughness, metallic) in PALETTE.items()}
    # The architecture wears the house scans, bound by the runtime to these names. Each placeholder
    # carries one small flat image: a material with no texture loses its texture coordinates when
    # the runtime model is pruned, and the scans need them.
    swatch = bpy.data.images.new('scan placeholder', 4, 4, alpha=False)
    swatch.pixels.foreach_set([0.2, 0.2, 0.2, 1.0] * 16)
    swatch.pack()
    for key, name, colour, roughness in (('oak_arch', 'scan:oak-panelling', '#302B25', 0.66), ('terrazzo', 'scan:terrazzo', '#535954', 0.72),
                                         ('plaster', 'scan:plaster-worn', '#77776B', 0.93), ('ceiling', 'scan:plaster-ceiling', '#4C4B44', 0.95)):
        m[key] = printed_material(name, swatch, roughness=roughness)
    # Ground glass: frosted, translucent enough that what stands behind it stays readable.
    # Dark, with a little gloss: it takes the lamp's highlight and a soft reflection instead of glowing flat.
    m['glass'] = flat_material('ground glass', hex_rgb('#3A423F'), 0.28, 0.0, alpha=0.3)
    m['window_glass'] = flat_material('obscured window glass', hex_rgb('#20262B'), 0.6, 0.0, glow=hex_rgb('#8FA3B4'), strength=0.05, alpha=0.92)
    m['lamp_glass'] = flat_material('task lamp glass', hex_rgb('#EDE4D0'), 0.4, 0.0, glow=hex_rgb('#FFE6C4'), strength=4.0)
    # The shade's off-white interior, brightest round the bulb and falling off toward the rim: one band per step.
    for index, strength in enumerate(LINING_BANDS):
        m[f'lamp_lining_{index}'] = flat_material(f'task lamp lining {index}', hex_rgb('#D8D2C4'), 0.6, 0.0, glow=hex_rgb('#FFE3C2'), strength=strength)
    m['hood_glass'] = flat_material('hood opal glass', hex_rgb('#E6DFCE'), 0.45, 0.0, glow=hex_rgb('#FFE6C8'), strength=1.2)
    # The duct behind the register holds a little cool grey light, so the louvres stand against it.
    m['duct'] = flat_material('lit duct', hex_rgb('#15171A'), 0.9, 0.0, glow=hex_rgb('#9AA6AE'), strength=0.07)
    m['pilot'] = flat_material('pilot jewel', hex_rgb('#5E6F66'), 0.3, 0.0, glow=hex_rgb('#CFE6D6'), strength=1.6)
    m['wax'] = flat_material('black wax', hex_rgb('#0D0E10'), 0.75)
    if atlas is None:
        m['paper_print'] = flat_material('paper print', hex_rgb('#CFC3A6'), 0.9)
        m['plate_print'] = flat_material('plate print', hex_rgb('#897044'), 0.45, 0.8)
    else:
        m['paper_print'] = printed_material('printed paper', atlas, roughness=0.88)
        m['plate_print'] = printed_material('printed plate', atlas, roughness=0.42, metallic=0.75)
    if VALUE_STUDY:
        return m

    top, front = BENCH['top'], BENCH['front']
    grip = (PANTO['engaged'][0], -PANTO['shoulder'][1], PANTO['engaged'][1])
    m.update(
        iron=mats.lacquer('japanned iron', color='#212121', age=0.36, seed=721, roughness=0.5, under='#45423E', rub=0.22),
        oak=mats.wood('stained cabinet oak', light='#474039', dark='#28241F', axis='Z', ring_freq=84.0, roughness=0.68, age=0.5, seed=731,
                      polish=0.08, pore=0.4, relief=0.02, edge_lift=0.16, rough_range=(0.58, 0.84), dust=0.3),
        bench_top=mats.wood('bench oak top', light='#6F665C', dark='#3B3732', axis='X', ring_freq=92.0, roughness=0.66, age=0.46, seed=714,
                            polish=0.14, pore=0.44, relief=0.024, edge_radius=0.004, edge_lift=0.2, rough_range=(0.56, 0.82),
                            spots=[dict(at=(0.0, -(front + 0.06), top), radius=(0.7, 0.1, 0.05), strength=0.7),
                                   dict(at=(0.3, -(front + 0.35), top), radius=(0.22, 0.2, 0.05), strength=0.5)]),
        bench_dark=mats.wood('bench frame oak', light='#514A42', dark='#2C2925', axis='Z', ring_freq=96.0, roughness=0.7, age=0.5, seed=716,
                             polish=0.06, pore=0.42, relief=0.022, edge_lift=0.18, rough_range=(0.6, 0.84)),
        enamel=mats.enamel('hood enamel', color='#3B4944', chip_metal='#70736E', age=0.35, seed=703, variation=0.06, dust=0.1, roughness=0.5,
                           rough_range=(0.46, 0.58), chip_amount=0.3, rust=0.1),
        steel=mats.enamel('cabinet sage enamel', color='#46524B', chip_metal='#5C5F5B', age=0.5, seed=741, variation=0.09, dust=0.3,
                          roughness=0.5, rough_range=(0.44, 0.62), scuffs=0.6, smudge=0.5, streaks=0.25, floor_grime=(0.22, 0.5), chip_amount=0.5),
        baize=mats.fabric('worn green baize', color='#4D5A49', age=0.5, seed=707, roughness=0.94, nap=0.55),
        felt=mats.fabric('wiper felt', color='#3A4038', age=0.4, seed=708, roughness=0.96, nap=0.7),
        cotton=mats.fabric('folded cotton', color='#C9C2B2', age=0.32, seed=709, roughness=0.95, nap=0.25),
        oxblood=mats.painted('oxblood repair paint', color='#5C3536', age=0.5, seed=745, roughness=0.6, substrate='#3F3429', metal_substrate=False,
                             chip_amount=0.3, variation=0.1, rough_range=(0.5, 0.72)),
        brass=mats.brass('aged brass', bright='#B9A06A', mid='#897044', dull='#665332', deep='#342B1D', age=0.42, seed=704,
                         rough_lo=0.36, rough_hi=0.54),
        brass_bright=mats.worn_metal('thumbed brass', bright='#D9BF84', mid='#B4975F', dull='#8A7146', deep='#4A3D29', age=0.18, seed=710,
                                     rough_lo=0.2, rough_hi=0.3, rough_range=(0.2, 0.3), edge_radius=0.0008, scratches=0.2,
                                     metal_floor=0.9, life=0.25, dust=0.05, prints=0.25,
                                     spots=[dict(at=grip, radius=(0.08, 0.14, 0.08), strength=0.6)]),
        # Tinned sheet gone dull: it reads by its own grey in the hood's small light, where bright plate would only mirror the dark.
        nickel=mats.painted('dull tinned sheet', color='#8A877E', age=0.45, seed=751, roughness=0.5, substrate='#5B5A56', chip_amount=0.25,
                            variation=0.08, scuffs=0.4, smudge=0.3, rough_range=(0.42, 0.6)),
        steel_bright=mats.worn_metal('spring steel', bright='#C9CCCB', mid='#9EA2A1', dull='#6C706F', deep='#2E3030', age=0.45, seed=743,
                                     rough_lo=0.3, rough_hi=0.5, edge_radius=0.0008),
        card=mats.paper('aged card', tone='#CFC3A6', age=0.5, seed=706, roughness=0.9),
        bone=mats.enamel('bone enamel', color='#DDD5C8', chip_metal='#5F594D', age=0.34, seed=761, variation=0.06, dust=0.08, roughness=0.46),
        glaze=mats.enamel('bowl glaze', color='#667E95', chip_metal='#B9B2A2', age=0.18, seed=771, variation=0.1, dust=0.02, roughness=0.2,
                          rough_range=(0.14, 0.3), chip_amount=0.08, rust=0.0),
        boat=mats.wood('carved boat', light='#A68058', dark='#6A4B31', axis='X', ring_freq=170.0, roughness=0.5, age=0.3, seed=781,
                       polish=0.2, pore=0.3, relief=0.016, edge_lift=0.2, rough_range=(0.4, 0.66)),
        lamp_black=mats.lacquer('lamp black', color='#111110', age=0.25, seed=753, roughness=0.34, under='#2C2925', rub=0.12),
        cord=mats.fabric('braided flex', color='#2A2420', age=0.4, seed=755, roughness=0.9, nap=0.3),
        ink=mats.lacquer('ink glass', color='#201A14', age=0.2, seed=791, roughness=0.22, under='#3A2F22', rub=0.1),
        reflector=mats.enamel('reflector ivory', color='#CFC6B2', chip_metal='#6C6558', age=0.3, seed=795, variation=0.05, dust=0.2, roughness=0.5),
    )
    return m


def printed_material(name, image, roughness=0.86, metallic=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    tree = material.node_tree
    shader = next(node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED')
    picture = tree.nodes.new('ShaderNodeTexImage')
    picture.image = image
    tree.links.new(picture.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic
    return material


# --- The printed atlas ---------------------------------------------------------------------------
# In pixels from the top left. Lettering is drawn once and rendered, so it stays crisp; the words
# are the room's public headings only. A paper the Archive holds is drawn as rules, never as text.

ATLAS = (2048, 1024)
PRINT = dict(
    hood_label=(0, 0, 840, 70),
    marker_a=(860, 0, 130, 100),
    marker_b=(1000, 0, 130, 100),
    record=(1150, 0, 495, 345),
    slip=(1660, 0, 240, 100),
    ratio=(0, 80, 600, 200),
    tin_a=(860, 110, 280, 40),
    tin_b=(860, 160, 280, 40),
    maker=(0, 290, 700, 225),
    rail_a=(720, 290, 420, 252),
    rail_b=(1160, 355, 420, 252),
    specimen=(1600, 360, 420, 60),
    caption=(0, 525, 700, 105),
    portrait=(0, 640, 540, 365),
    stock=(1990, 8, 40, 40),
)
PAPER = '#D6CBB0'
BONE = '#DDD5C8'
BRASS_FACE = '#9A7F4D'
BRASS_DARK = '#5E4B2C'
INK = '#201A14'
PENCIL = '#5B5549'


def srgb(hex_colour):
    return tuple(int(hex_colour[index:index + 2], 16) / 255 for index in (1, 3, 5))


def paper_uv(name):
    x, y, w, h = PRINT[name]
    return x / ATLAS[0], (x + w) / ATLAS[0], 1.0 - (y + h) / ATLAS[1], 1.0 - y / ATLAS[1]


class Printer:
    """Draws the atlas as a flat scene and renders it once, so lettering stays crisp at any size."""

    def __init__(self):
        self.scene = bpy.data.scenes.new('printed atlas')
        self.layers = {}

    def rect(self, x, y, w, h, colour, layer=0):
        self.layers.setdefault((layer, colour), []).append((x, y, w, h))

    def text(self, body, size, box, colour, offset=0.0, spacing=1.0):
        x, y, w, h = box
        curve = bpy.data.curves.new('printed text', 'FONT')
        curve.body = body
        curve.size = size
        curve.align_x = 'CENTER'
        curve.align_y = 'CENTER'
        curve.offset = offset
        curve.space_character = spacing
        shape = bpy.data.objects.new('printed text', curve)
        self.scene.collection.objects.link(shape)
        shape.location = (x + w / 2, ATLAS[1] - (y + h / 2), 3.0)
        shape.data.materials.append(self.ink(colour))

    def line(self, points, width, colour):
        """A polyline in atlas pixels, drawn as short bars."""
        for (x0, y0), (x1, y1) in zip(points, points[1:]):
            steps = max(1, int(math.hypot(x1 - x0, y1 - y0) / (width * 0.6)))
            for step in range(steps + 1):
                t = step / steps
                self.rect(x0 + (x1 - x0) * t - width / 2, y0 + (y1 - y0) * t - width / 2, width, width, colour, 2)

    def ink(self, colour):
        name = 'printed ' + colour
        existing = bpy.data.materials.get(name)
        if existing:
            return existing
        material = bpy.data.materials.new(name)
        material.use_nodes = True
        tree = material.node_tree
        tree.nodes.clear()
        out = tree.nodes.new('ShaderNodeOutputMaterial')
        glow = tree.nodes.new('ShaderNodeEmission')
        glow.inputs['Color'].default_value = (*srgb(colour), 1.0)
        tree.links.new(glow.outputs[0], out.inputs['Surface'])
        return material

    def render(self, path):
        for (layer, colour), rects in self.layers.items():
            verts, faces = [], []
            for x, y, w, h in rects:
                top = ATLAS[1] - y
                base = len(verts)
                verts += [(x, top - h, layer), (x + w, top - h, layer), (x + w, top, layer), (x, top, layer)]
                faces.append((base, base + 1, base + 2, base + 3))
            mesh = bpy.data.meshes.new('printed marks')
            mesh.from_pydata(verts, [], faces)
            mesh.materials.append(self.ink(colour))
            shape = bpy.data.objects.new('printed marks', mesh)
            self.scene.collection.objects.link(shape)
        lens = bpy.data.cameras.new('printed atlas')
        lens.type = 'ORTHO'
        lens.ortho_scale = ATLAS[0]
        camera = bpy.data.objects.new('printed atlas', lens)
        camera.location = (ATLAS[0] / 2, ATLAS[1] / 2, 50.0)
        self.scene.collection.objects.link(camera)
        scene = self.scene
        scene.camera = camera
        scene.render.engine = 'CYCLES'
        scene.cycles.device = 'CPU'
        scene.cycles.samples = 16
        scene.cycles.use_denoising = False
        scene.cycles.max_bounces = 0
        scene.cycles.filter_width = 1.0
        scene.render.resolution_x, scene.render.resolution_y = ATLAS
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = 'PNG'
        scene.render.image_settings.color_mode = 'RGB'
        scene.view_settings.view_transform = 'Raw'
        scene.view_settings.look = 'None'
        scene.display_settings.display_device = 'sRGB'
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True, scene=scene.name)
        for shape in list(scene.collection.objects):
            bpy.data.objects.remove(shape)
        bpy.data.scenes.remove(scene)


def make_print_atlas(path):
    import random
    printer = Printer()
    printer.rect(0, 0, ATLAS[0], ATLAS[1], '#2A241C', -1)
    grounds = dict(ratio=BRASS_FACE, maker=BRASS_FACE, caption=BRASS_FACE, hood_label=BONE, marker_a=BONE, marker_b=BONE,
                   tin_a=BONE, tin_b=BONE)
    for name, box in PRINT.items():
        printer.rect(*box, grounds.get(name, PAPER))

    def ruled(box, colour, inset=10, weight=3):
        x, y, w, h = box
        printer.rect(x + inset, y + inset, w - 2 * inset, weight, colour, 1)
        printer.rect(x + inset, y + h - inset - weight, w - 2 * inset, weight, colour, 1)

    printer.text('COMPARISON HOOD', 46, PRINT['hood_label'], INK, offset=0.6, spacing=1.12)
    printer.text('A', 78, PRINT['marker_a'], INK, offset=0.8)
    printer.text('B', 78, PRINT['marker_b'], INK, offset=0.8)
    printer.text('TIN A', 30, PRINT['tin_a'], INK, offset=0.4, spacing=1.1)
    printer.text('TIN B', 30, PRINT['tin_b'], INK, offset=0.4, spacing=1.1)
    printer.text('SERVICE', 46, PRINT['slip'], INK, offset=0.5, spacing=1.08)
    printer.text('SPECIMEN HELD AT ONE CORNER', 24, PRINT['specimen'], INK, offset=0.3, spacing=1.04)

    ratio = PRINT['ratio']
    ruled(ratio, BRASS_DARK, 14, 4)
    printer.text('PANTOGRAPH', 70, (ratio[0], ratio[1] + 26, ratio[2], 80), '#17120C', offset=0.9, spacing=1.1)
    printer.text('FIXED RATIO', 52, (ratio[0], ratio[1] + 108, ratio[2], 70), '#17120C', offset=0.7, spacing=1.1)

    # The maker's plate: the artwork's one machine-maker credit, worded as before.
    maker = PRINT['maker']
    ruled(maker, BRASS_DARK, 14, 4)
    printer.text('MACHINE-MADE', 64, (maker[0], maker[1] + 26, maker[2], 74), '#17120C', offset=0.9, spacing=1.1)
    printer.text('CODEX / OPENAI', 50, (maker[0], maker[1] + 100, maker[2], 60), '#17120C', offset=0.7, spacing=1.08)
    printer.text('A FICTIONAL MECHANICAL INSTALLATION', 25, (maker[0], maker[1] + 164, maker[2], 40), '#17120C', offset=0.35, spacing=1.04)

    caption = PRINT['caption']
    printer.text('PORTRAIT OF A FASTENER', 44, caption, '#17120C', offset=0.6, spacing=1.08)

    # Inside the lids: the rail's two lines, shown when the lids stand open.
    rail_a, rail_b = PRINT['rail_a'], PRINT['rail_b']
    for row, words in enumerate(('MATCHING OUTLINES', 'ESTABLISH', 'MATCHING OUTLINES.')):
        printer.text(words, 30, (rail_a[0], rail_a[1] + 46 + row * 56, rail_a[2], 50), INK, offset=0.4, spacing=1.04)
    for row, words in enumerate(('CERTIFICATION FILED', 'THE RIM SHAPE.', 'ITS RECORD HAS NO BOX', 'FOR THE CONTENTS.')):
        printer.text(words, 26, (rail_b[0], rail_b[1] + 30 + row * 50, rail_b[2], 44), INK, offset=0.35, spacing=1.04)

    # The trial record: a heading, one ruled box and typed rules. Its words open only in the reader.
    record = PRINT['record']
    rx, ry, rw, rh = record
    printer.text('TRIAL RECORD', 34, (rx, ry + 18, rw, 44), INK, offset=0.45, spacing=1.08)
    printer.rect(rx + 30, ry + 70, rw - 60, 3, INK, 1)
    for edge in ((rx + 40, ry + 96, 150, 3), (rx + 40, ry + 150, 150, 3), (rx + 40, ry + 96, 3, 57), (rx + 187, ry + 96, 3, 57)):
        printer.rect(*edge, INK, 1)
    printer.text('OUTLINE', 22, (rx + 40, ry + 100, 150, 50), INK, offset=0.3)
    rng = random.Random(1936)
    for row in range(8):
        cursor = rx + 40
        end = rx + 40 + (rw - 80) * rng.uniform(0.62, 1.0)
        top = ry + 180 + row * 19
        while cursor < end:
            word = rng.randint(3, 8) * 5
            printer.rect(cursor, top, min(word, end - cursor), 4, PENCIL if row > 5 else INK, 1)
            cursor += word + 6

    # The portrait: a wing nut drawn as an engineering plate, with a title block and scale ticks.
    px, py, pw, ph = PRINT['portrait']
    printer.rect(px + 14, py + 14, pw - 28, 2, INK, 1)
    printer.rect(px + 14, py + ph - 16, pw - 28, 2, INK, 1)
    printer.rect(px + 14, py + 14, 2, ph - 28, INK, 1)
    printer.rect(px + pw - 16, py + 14, 2, ph - 28, INK, 1)
    cx, cy, scale = px + pw / 2, py + ph / 2 - 10, 1050.0
    outline = [(cx - dx * scale, cy - dh * scale) for dx, dh in DATA['wingOutline']]
    printer.line(outline, 4, INK)
    printer.line([(cx - 14, cy), (cx + 14, cy)], 2, PENCIL)
    printer.line([(cx, cy - 14), (cx, cy + 14)], 2, PENCIL)
    for tick in range(9):
        printer.rect(px + 60 + tick * 30, py + ph - 52, 2, 14 if tick % 4 == 0 else 8, INK, 1)
    printer.rect(px + 60, py + ph - 40, 242, 2, INK, 1)
    printer.rect(px + pw - 190, py + ph - 70, 160, 2, INK, 1)
    printer.text('FIG. 1', 18, (px + pw - 190, py + ph - 66, 160, 36), INK, offset=0.25)
    printer.render(path)
    image = bpy.data.images.load(path)
    image.pack()
    return image


# --- Solid pieces, in authored coordinates -------------------------------------------------------

def blk(size, centre, material=0, edge=0.0, segs=2):
    """A box `size` = (across x, along depth, tall) centred at an authored point."""
    bm = geo.box((size[0], size[1], size[2]), center=P(*centre), bevel=edge, segs=segs if edge else 1)
    geo.set_material(bm, material)
    return bm


def axis(direction):
    return (direction[0], -direction[1], direction[2])


def spun(profile, at, direction=(0.0, 0.0, 1.0), material=0, segments=18):
    """A lathed profile [(radius, along)] standing at an authored point, its axis along `direction`."""
    bm = geo.lathe(profile, segments=segments, seg_tol=0.0005)
    geo.set_material(bm, material)
    geo.place(bm, P(*at), z_axis=axis(direction))
    return bm


def rod(radius, start, end, material=0, segments=12):
    a, b = Vector(start), Vector(end)
    length = (b - a).length
    return spun([(0.0, 0.0), (radius, 0.0), (radius, length), (0.0, length)], start, tuple(b - a), material, segments)


def tube(points, radius, material=0, sides=8):
    bm = geo.sweep([P(*p) for p in points], (radius, radius), sides=sides)
    geo.set_material(bm, material)
    return bm


def rounded_outline(width, height, radius, arc_steps=5):
    """The runtime's `roundedOutline`: anticlockwise from the middle of the lower edge, closed."""
    points = [(0.0, -height / 2)]
    corners = (
        (width / 2 - radius, -height / 2 + radius, -math.pi / 2),
        (width / 2 - radius, height / 2 - radius, 0.0),
        (-width / 2 + radius, height / 2 - radius, math.pi / 2),
        (-width / 2 + radius, -height / 2 + radius, math.pi),
    )
    for cx, cy, start in corners:
        for step in range(arc_steps + 1):
            angle = start + (math.pi / 2) * (step / arc_steps)
            points.append((cx + math.cos(angle) * radius, cy + math.sin(angle) * radius))
    points.append((0.0, -height / 2))
    return points


def stroke(points3, width, normal, material=0):
    """A flat wax stroke along authored points. Its first texture coordinate runs 0 to 1 along the
    path by length: the runtime draws the stroke up to a share of that and no further."""
    world = [Vector(P(*p)) for p in points3]
    lengths = [0.0]
    for a, b in zip(world, world[1:]):
        lengths.append(lengths[-1] + (b - a).length)
    total = lengths[-1]
    n = Vector(axis(normal)).normalized()
    bm = bmesh.new()
    uv, _flag = geo._layers(bm, False)
    rows = []
    for index, point in enumerate(world):
        before = world[max(index - 1, 0)]
        after = world[min(index + 1, len(world) - 1)]
        tangent = (after - before).normalized()
        side = tangent.cross(n).normalized() * (width / 2)
        rows.append((bm.verts.new(point - side), bm.verts.new(point + side)))
    for index in range(len(rows) - 1):
        (a0, a1), (b0, b1) = rows[index], rows[index + 1]
        face = bm.faces.new((a0, b0, b1, a1))
        face.material_index = material
        u0, u1 = lengths[index] / total, lengths[index + 1] / total
        for loop, value in zip(face.loops, ((u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0))):
            loop[uv].uv = value
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    return bm


def card(centre, half_u, half_v, material=0):
    """A flat rectangle with texture coordinates 0 to 1 across it; `half_u` x `half_v` is its normal."""
    c, u, v = Vector(P(*centre)), Vector(axis(half_u)), Vector(axis(half_v))
    bm = bmesh.new()
    uv, _flag = geo._layers(bm, False)
    corners = [bm.verts.new(c - u - v), bm.verts.new(c + u - v), bm.verts.new(c + u + v), bm.verts.new(c - u + v)]
    face = bm.faces.new(corners)
    face.material_index = material
    for loop, value in zip(face.loops, ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))):
        loop[uv].uv = value
    return bm


def tray(size, centre, wall, material=0, floor=None):
    """An open-topped box with real walls: four sides and a floor, each its own thickness."""
    sx, sd, sh = size
    x, d, h = centre
    floor = wall if floor is None else floor
    return [
        blk((sx, sd, floor), (x, d, h - sh / 2 + floor / 2), material),
        blk((wall, sd, sh), (x - sx / 2 + wall / 2, d, h), material),
        blk((wall, sd, sh), (x + sx / 2 - wall / 2, d, h), material),
        blk((sx - 2 * wall, wall, sh), (x, d - sd / 2 + wall / 2, h), material),
        blk((sx - 2 * wall, wall, sh), (x, d + sd / 2 - wall / 2, h), material),
    ]


def metre_uv(obj):
    """Box-maps a mesh at one texture unit a metre, so a tiling scan keeps its real-world scale."""
    mesh = obj.data
    layer = mesh.uv_layers.get('UVMap') or mesh.uv_layers.new(name='UVMap')
    world = obj.matrix_world
    for polygon in mesh.polygons:
        normal = (world.to_3x3() @ polygon.normal).normalized()
        dominant = max(range(3), key=lambda index: abs(normal[index]))
        for loop in polygon.loop_indices:
            point = world @ mesh.vertices[mesh.loops[loop].vertex_index].co
            layer.data[loop].uv = (point.y, point.z) if dominant == 0 else (point.x, point.z) if dominant == 1 else (point.x, point.y)


class Stage:
    """Collects every node of the set: its geometry, its pivot and its parent."""

    def __init__(self, root, materials):
        self.root = root
        self.m = materials
        self.parts = []
        self.origin = {}
        self.keys = {}

    def part(self, name, pieces, materials, pivot=None, parent=None):
        """A mesh node. Pieces are written in authored world positions; `pivot` is the authored point
        the node turns or slides about, and becomes its origin."""
        classes = {('scan' if key in SCAN_KEYS else 'plain' if key in PLAIN_KEYS else 'print' if key in PRINT_KEYS else 'atlas') for key in materials}
        if len(classes) != 1:
            raise RuntimeError(f'{name} mixes surface kinds: {sorted(materials)}')
        obj = kit.add_part(self.root, name, geo.merge(*pieces), [self.m[key] for key in materials], sharp_deg=44, weighted=False)
        self.keys[name] = (classes.pop(), list(materials))
        return self.place(obj, pivot, parent)

    def sheet(self, name, centre, half_u, half_v, face, material='paper_print', pivot=None, parent=None, depth=0.0008):
        """A thin printed board. +u runs along the print's left to right and `half_u` x `half_v` is
        the outward normal, so lettering reads as drawn and is never mirrored."""
        c, u, v = Vector(P(*centre)), Vector(axis(half_u)), Vector(axis(half_v))
        normal = u.cross(v).normalized()
        front = [c - u - v, c + u - v, c + u + v, c - u + v]
        back = [corner - normal * depth for corner in front]
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([tuple(p) for p in front + back], [], [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)])
        mesh.update()
        layer = mesh.uv_layers.new(name='UVMap')
        u0, u1, v0, v1 = paper_uv(face)
        s0, s1, t0, t1 = paper_uv('stock')
        plain = ((s0 + s1) / 2, (t0 + t1) / 2)
        printed = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
        for polygon in mesh.polygons:
            for slot, loop in enumerate(polygon.loop_indices):
                layer.data[loop].uv = printed[slot] if polygon.index == 0 else plain
        mesh.materials.append(self.m[material])
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        self.keys[name] = ('print', [material])
        return self.place(obj, pivot, parent)

    def empty(self, name, pivot, parent=None):
        """A node with no geometry: the parent that carries a group, a hinge or a slide."""
        obj = bpy.data.objects.new(name, bpy.data.meshes.new(name))
        bpy.context.scene.collection.objects.link(obj)
        return self.place(obj, pivot, parent)

    def place(self, obj, pivot, parent):
        world = Vector(P(*pivot)) if pivot is not None else Vector((0.0, 0.0, 0.0))
        obj.data.transform(Matrix.Translation(-world))
        base = self.origin[parent.name] if parent is not None else Vector((0.0, 0.0, 0.0))
        obj.parent = parent if parent is not None else self.root
        obj.location = world - base
        self.origin[obj.name] = world
        self.parts.append(obj)
        return obj


# --- The room ------------------------------------------------------------------------------------

HALF = ROOM['halfWidth']
DEPTH = ROOM['depth']
CEILING = ROOM['height']
DADO = 0.95
VENT = dict(x=-2.0, height=2.52)


def build_shell(stage):
    wall = 0.16
    stage.part('RoomFloor', [blk((2 * HALF + 2 * wall, DEPTH + 0.2, 0.12), (0, DEPTH / 2, -0.06))], ['terrazzo'])
    stage.part('RoomCeiling', [blk((2 * HALF + 2 * wall, DEPTH + 0.2, 0.12), (0, DEPTH / 2, CEILING + 0.06))], ['ceiling'])
    w0, w1 = WINDOW['depth']
    h0, h1 = WINDOW['height']
    left = HALF + wall / 2
    # The rear wall is built round the register's opening, so the louvres stand in a real hole.
    vx, vh, vw, vt = VENT['x'], VENT['height'], 0.152, 0.0745
    full = HALF + wall
    walls = [
        blk((full + vx - vw, wall, CEILING), ((vx - vw - full) / 2, DEPTH + wall / 2, CEILING / 2)),
        blk((full - vx - vw, wall, CEILING), ((vx + vw + full) / 2, DEPTH + wall / 2, CEILING / 2)),
        blk((2 * vw, wall, vh - vt), (vx, DEPTH + wall / 2, (vh - vt) / 2)),
        blk((2 * vw, wall, CEILING - vh - vt), (vx, DEPTH + wall / 2, (CEILING + vh + vt) / 2)),
        blk((2 * HALF + 2 * wall, wall, CEILING), (0, ROOM['entryWall'] - wall / 2, CEILING / 2)),
        blk((wall, DEPTH + 0.2, CEILING), (-left, DEPTH / 2, CEILING / 2)),
        # The visitor's left wall, built round the window's opening.
        blk((wall, w0, CEILING), (left, w0 / 2, CEILING / 2)),
        blk((wall, DEPTH + 0.1 - w1, CEILING), (left, (DEPTH + 0.1 + w1) / 2, CEILING / 2)),
        blk((wall, w1 - w0, h0), (left, (w0 + w1) / 2, h0 / 2)),
        blk((wall, w1 - w0, CEILING - h1), (left, (w0 + w1) / 2, (CEILING + h1) / 2)),
    ]
    stage.part('RoomWalls', walls, ['plaster'])

    # The window: an oak frame in a real reveal, three lights by two, behind obscured glass.
    frame = []
    span, tall = w1 - w0, h1 - h0
    for depth in (w0 + 0.03, w1 - 0.03):
        frame.append(blk((0.11, 0.06, tall), (left, depth, (h0 + h1) / 2), 0, 0.004))
    for height in (h0 + 0.03, h1 - 0.03):
        frame.append(blk((0.11, span, 0.06), (left, (w0 + w1) / 2, height), 0, 0.004))
    for column in (1, 2):
        frame.append(blk((0.07, 0.045, tall - 0.1), (left, w0 + span * column / 3, (h0 + h1) / 2), 0, 0.003))
    frame.append(blk((0.07, span - 0.1, 0.045), (left, (w0 + w1) / 2, (h0 + h1) / 2), 0, 0.003))
    frame.append(blk((0.2, span + 0.12, 0.035), (HALF - 0.03, (w0 + w1) / 2, h0 - 0.0175), 0, 0.006))
    stage.part('WindowFrame', frame, ['oak_arch'])
    stage.part('WindowGlass', [blk((0.008, span - 0.1, tall - 0.1), (left + 0.02, (w0 + w1) / 2, (h0 + h1) / 2))], ['window_glass'])

    # Oak wainscot on the three walls a visitor can see: skirting, panel field, stiles and a cap.
    joinery = []
    for side in (-1, 1):
        x = side * (HALF - 0.012)
        joinery.append(blk((0.024, DEPTH - 0.1, 0.15), (side * (HALF - 0.012), DEPTH / 2 + 0.05, 0.075), 0, 0.006))
        joinery.append(blk((0.012, DEPTH - 0.1, DADO - 0.15), (side * (HALF - 0.006), DEPTH / 2 + 0.05, (DADO + 0.15) / 2), 0))
        joinery.append(blk((0.05, DEPTH - 0.1, 0.045), (side * (HALF - 0.022), DEPTH / 2 + 0.05, DADO), 0, 0.01))
        count = 11
        for index in range(count):
            depth = 0.45 + index * (DEPTH - 0.7) / (count - 1)
            joinery.append(blk((0.022, 0.062, DADO - 0.2), (x, depth, (DADO + 0.15) / 2), 0, 0.004))
    joinery.append(blk((2 * HALF, 0.024, 0.15), (0, DEPTH - 0.012, 0.075), 0, 0.006))
    joinery.append(blk((2 * HALF, 0.012, DADO - 0.15), (0, DEPTH - 0.006, (DADO + 0.15) / 2), 0))
    joinery.append(blk((2 * HALF, 0.05, 0.045), (0, DEPTH - 0.022, DADO), 0, 0.01))
    for index in range(10):
        joinery.append(blk((0.062, 0.022, DADO - 0.2), (-2.88 + index * 0.64, DEPTH - 0.012, (DADO + 0.15) / 2), 0, 0.004))
    # Three beams cross the ceiling.
    for depth in (1.6, 3.44, 5.6):
        joinery.append(blk((2 * HALF, 0.15, 0.14), (0, depth, CEILING - 0.07), 0, 0.012))
    stage.part('RoomJoinery', joinery, ['oak_arch'])

    # A service conduit runs the rear wall on saddles and drops to the shelf.
    conduit = [tube([(-3.1, DEPTH - 0.03, 2.2), (-0.9, DEPTH - 0.03, 2.2), (-0.86, DEPTH - 0.03, 2.16), (-0.86, DEPTH - 0.03, 1.36)], 0.011, 0, 8)]
    for x in (-2.9, -2.3, -1.7, -1.1):
        conduit.append(blk((0.05, 0.016, 0.03), (x, DEPTH - 0.012, 2.2), 0, 0.003))
    stage.part('WallConduit', conduit, ['iron'])


def build_vent(stage):
    """A cast return-air register high on the rear wall: flanged surround, a recess, seven louvres."""
    x, h = VENT['x'], VENT['height']
    face = DEPTH
    surround = [
        blk((0.34, 0.005, 0.018), (x, face - 0.0025, h + 0.0835), 0, 0.0015),
        blk((0.34, 0.005, 0.018), (x, face - 0.0025, h - 0.0835), 0, 0.0015),
        blk((0.018, 0.005, 0.149), (x - 0.161, face - 0.0025, h), 0, 0.0015),
        blk((0.018, 0.005, 0.149), (x + 0.161, face - 0.0025, h), 0, 0.0015),
        blk((0.008, 0.05, 0.149), (x - 0.148, face + 0.022, h), 0),
        blk((0.008, 0.05, 0.149), (x + 0.148, face + 0.022, h), 0),
        blk((0.304, 0.05, 0.008), (x, face + 0.022, h + 0.0705), 0),
        blk((0.304, 0.05, 0.008), (x, face + 0.022, h - 0.0705), 0),
    ]
    for sx in (-0.161, 0.161):
        for sh in (-0.0835, 0.0835):
            surround.append(spun([(0.0, 0.0), (0.003, 0.0), (0.0026, 0.0016), (0.0, 0.002)], (x + sx, face - 0.005, h + sh), (0, -1, 0), 0, 8))
    stage.part('WallVent', surround, ['steel'])
    louvres = []
    for index in range(7):
        blade = geo.box((0.288, 0.025, 0.0015), center=(0.0, 0.0, 0.0))
        # One blade sits a degree and a half off the rest.
        geo.rotate(blade, (-38.0 + (1.5 if index == 4 else 0.0), 0.0, 0.0))
        geo.translate(blade, P(x, face + 0.014, h - 0.06 + index * 0.02))
        geo.set_material(blade, 0)
        louvres.append(blade)
    stage.part('WallVentLouvres', louvres, ['steel'])
    stage.part('WallVentDuct', [blk((0.3, 0.004, 0.14), (x, face + 0.049, h))], ['duct'])


def cabinet(stage, name, size, centre, facing, drawers, body='oak', front='oak', pull='brass', cap=0.03):
    """A floor-standing carcass with inset drawer or door fronts on one face. `facing` is the unit
    (x, depth) direction the fronts look."""
    sx, sd, sh = size
    x, d = centre
    fx, fd = facing
    pieces = [
        blk((sx - 0.04, sd - 0.04, 0.07), (x, d, 0.035), 1),
        blk((sx, sd, sh - 0.07 - cap), (x, d, 0.07 + (sh - 0.07 - cap) / 2), 0, 0.004),
        blk((sx + 0.03, sd + 0.03, cap), (x, d, sh - cap / 2), 0, 0.006),
    ]
    width = sd if fx else sx
    deep = sx if fx else sd
    face_x, face_d = x + fx * deep / 2, d + fd * deep / 2
    pitch = (sh - 0.07 - cap - 0.04) / drawers
    for index in range(drawers):
        height = 0.07 + 0.02 + pitch * (index + 0.5)

        def on_face(across, proud, tall, lift, material, edge=0.003):
            dims = (proud, across, tall) if fx else (across, proud, tall)
            at = (face_x + fx * proud / 2, face_d + fd * proud / 2, height + lift)
            return blk(dims, at, material, edge)

        pieces.append(on_face(width - 0.06, 0.008, pitch - 0.022, 0.0, 2, 0.003))
        pieces.append(on_face(0.092, 0.012, 0.042, pitch * 0.14, 3, 0.002))
        pieces.append(on_face(0.078, 0.0125, 0.028, pitch * 0.14, 4, 0.0))
        pieces.append(on_face(0.096, 0.026, 0.022, -pitch * 0.2, 3, 0.006))
    return stage.part(name, pieces, [body, 'iron', front, pull, 'card'])


def build_furniture(stage):
    # Visitor's left: a tall end cabinet near the entry closes the frame; a low plan chest stands
    # under the window with rolled drawings across it.
    cabinet(stage, 'EndCabinet', (0.5, 0.9, 2.1), (HALF - 0.27, 1.3), (-1, 0), 3)
    cabinet(stage, 'PlanChest', (0.65, 1.05, 0.85), (HALF - 0.345, 4.8), (-1, 0), 6)
    rolls = []
    for index, (offset, length, lift) in enumerate(((-0.14, 0.66, 0.0), (0.0, 0.6, 0.0), (-0.07, 0.64, 0.062))):
        x = HALF - 0.36 + offset
        start, end = (x, 4.42 + index * 0.02, 0.885 + lift), (x, 4.42 + index * 0.02 + length, 0.885 + lift)
        rolls.append(rod(0.034, start, end, 0, 14))
        for band in (0.12, length - 0.12):
            rolls.append(rod(0.0352, (x, start[1] + band, start[2]), (x, start[1] + band + 0.02, start[2]), 1, 14))
    rolls.append(blk((0.035, 0.9, 0.005), (HALF - 0.56, 4.86, 0.8535), 2, 0.001))
    stage.part('PlanChestRolls', rolls, ['card', 'oxblood', 'bench_dark'])
    # The rear corner on the left: a tall oak register cabinet.
    cabinet(stage, 'RegisterCabinet', (0.68, 0.5, 1.95), (2.3, DEPTH - 0.26), (0, -1), 4)

    # Visitor's right: a steel filing cabinet near the entry, a repaired oak cupboard beyond it, and
    # a low wall shelf of ledgers and boxed fittings before the rear corner.
    cabinet(stage, 'FilingCabinet', (0.62, 0.46, 1.3), (-(HALF - 0.33), 1.25), (1, 0), 4, body='steel', front='steel', pull='steel_bright', cap=0.025)
    cabinet(stage, 'FittingsCupboard', (0.5, 0.9, 1.6), (-(HALF - 0.27), 3.3), (1, 0), 2, front='enamel')
    shelf = [blk((0.26, 1.3, 0.035), (-(HALF - 0.14), 5.25, 1.2), 0, 0.006)]
    for depth in (4.75, 5.75):
        shelf.append(blk((0.22, 0.03, 0.2), (-(HALF - 0.12), depth, 1.085), 0, 0.006))
    for index, (thick, tall, material) in enumerate(((0.05, 0.26, 1), (0.04, 0.23, 2), (0.055, 0.28, 3), (0.035, 0.22, 1), (0.05, 0.25, 2))):
        shelf.append(blk((0.19, thick, tall), (-(HALF - 0.13), 4.9 + index * 0.056, 1.2175 + tall / 2), material, 0.004))
    for depth in (5.45, 5.7):
        shelf.append(blk((0.2, 0.2, 0.14), (-(HALF - 0.14), depth, 1.2875), 4, 0.006))
    stage.part('WallShelf', shelf, ['oak', 'oxblood', 'enamel', 'iron', 'bench_dark'])

    # The rear wall: a shelf of parts boxes under the vent, and the framed study off-axis.
    rear = [blk((1.3, 0.24, 0.035), (-1.9, DEPTH - 0.13, 1.32), 0, 0.006)]
    for x in (-2.45, -1.35):
        rear.append(blk((0.03, 0.2, 0.2), (x, DEPTH - 0.11, 1.205), 0, 0.006))
    for index, x in enumerate((-2.38, -2.12, -1.6)):
        rear.append(blk((0.22, 0.18, 0.16 + 0.03 * (index % 2)), (x, DEPTH - 0.13, 1.3375 + (0.16 + 0.03 * (index % 2)) / 2), 1, 0.006))
    stage.part('RearShelf', rear, ['oak', 'bench_dark'])
    px, ph = 0.55, 1.78
    frame = [
        blk((0.5, 0.022, 0.03), (px, DEPTH - 0.011, ph + 0.1635), 0, 0.004),
        blk((0.5, 0.022, 0.03), (px, DEPTH - 0.011, ph - 0.1635), 0, 0.004),
        blk((0.03, 0.022, 0.297), (px - 0.235, DEPTH - 0.011, ph), 0, 0.004),
        blk((0.03, 0.022, 0.297), (px + 0.235, DEPTH - 0.011, ph), 0, 0.004),
        blk((0.44, 0.004, 0.297), (px, DEPTH - 0.004, ph), 1),
    ]
    stage.part('PortraitFrame', frame, ['oak', 'card'])
    stage.sheet('PortraitPrint', (px, DEPTH - 0.0068, ph), (-0.21, 0, 0), (0, 0, 0.142), 'portrait')
    stage.sheet('PortraitPlate', (px, DEPTH - 0.001, ph - 0.215), (-0.1, 0, 0), (0, 0, 0.015), 'caption', 'plate_print')


def build_bench(stage):
    top, front, back, half = BENCH['top'], BENCH['front'], BENCH['back'], BENCH['halfWidth']
    mid = (front + back) / 2
    span = back - front
    # The legacy node name is kept: the runtime and the bake know the bench top by it.
    stage.part('StageShell_Retained_oak_·_#302B25', [
        blk((2 * half, span, 0.048), (0, mid, top - 0.024), 0, 0.004),
        blk((2 * half, 0.02, 0.05), (0, front - 0.01, top - 0.025), 1, 0.006),
    ], ['bench_top', 'bench_dark'])
    frame = []
    for x in (-(half - 0.075), half - 0.075):
        for depth in (front + 0.06, back - 0.06):
            frame.append(blk((0.075, 0.075, top - 0.048), (x, depth, (top - 0.048) / 2), 0, 0.006))
        frame.append(blk((0.03, span - 0.19, 0.15), (x, mid, top - 0.123), 0, 0.003))
        frame.append(blk((0.03, span - 0.19, 0.06), (x, mid, 0.18), 0, 0.003))
    frame.append(blk((2 * half - 0.22, 0.03, 0.15), (0, back - 0.06, top - 0.123), 0, 0.003))
    frame.append(blk((2 * half - 0.22, 0.03, 0.06), (0, back - 0.06, 0.18), 0, 0.003))
    # The front apron stops short of the service drawer's opening at the visitor's right.
    drawer_left, drawer_right = DRAWER['x'] + 0.235, DRAWER['x'] - 0.235
    apron_h = top - 0.123
    frame.append(blk((half - 0.075 - drawer_left, 0.022, 0.15), ((half - 0.075 + drawer_left) / 2, front + 0.02, apron_h), 0, 0.003))
    frame.append(blk((drawer_right + half - 0.075, 0.022, 0.15), ((drawer_right - half + 0.075) / 2, front + 0.02, apron_h), 0, 0.003))
    for x in (0.68, -0.12):
        frame.append(blk((0.5, 0.016, 0.118), (x, front + 0.008, apron_h), 0, 0.003))
        frame.append(spun([(0.0, 0.0), (0.016, 0.0), (0.02, 0.012), (0.012, 0.022), (0.0, 0.024)], (x, front, apron_h), (0, -1, 0), 1, 12))
    # Runners carry the service drawer under the top.
    for x in (drawer_left + 0.012, drawer_right - 0.012):
        frame.append(blk((0.02, 0.5, 0.03), (x, front + 0.27, top - 0.185), 0))
    stage.part('Static_Blackened_cast_iron_·_warm_rubbed_edges', frame, ['oak', 'brass'])

    # The maker's plate: aged brass on the apron, 140 by 45 mm, two screws.
    plate_x = 0.28
    plate = [blk((0.14, 0.003, 0.045), (plate_x, front + 0.0075, apron_h), 0, 0.0008)]
    for sx in (-0.062, 0.062):
        plate.append(spun([(0.0, 0.0), (0.0032, 0.0), (0.0028, 0.0014), (0.0, 0.0018)], (plate_x + sx, front + 0.006, apron_h), (0, -1, 0), 1, 8))
    node = stage.part('ProvenancePlate', plate, ['brass', 'brass_bright'], pivot=(plate_x, front + 0.0075, apron_h))
    stage.sheet('ProvenancePrint', (plate_x, front + 0.0058, apron_h), (-0.066, 0, 0), (0, 0, 0.0212), 'maker', 'plate_print', pivot=(plate_x, front + 0.0075, apron_h), parent=node, depth=0.0003)

    # A three-legged stool, pushed aside to the visitor's left, clear of the lamp's pool.
    sx, sd = 1.55, 3.3
    stool = [spun([(0.0, 0.0), (0.168, 0.0), (0.17, 0.006), (0.17, 0.03), (0.16, 0.038), (0.0, 0.04)], (sx, sd, 0.585), (0, 0, 1), 0, 24)]
    for index in range(3):
        angle = math.radians(90 + index * 120)
        stool.append(rod(0.017, (sx + math.cos(angle) * 0.1, sd + math.sin(angle) * 0.1, 0.59), (sx + math.cos(angle) * 0.19, sd + math.sin(angle) * 0.19, 0.0), 1, 10))
    stool.append(spun([(0.138, 0.0), (0.15, 0.0), (0.15, 0.012), (0.138, 0.012)], (sx, sd, 0.2), (0, 0, 1), 2, 24))
    stage.part('Stool', stool, ['bench_top', 'oak', 'brass'])

    # Working litter, each piece where a hand left it.
    litter = [
        blk((0.3, 0.21, 0.0012), (0.86, front + 0.2, top + 0.0006), 0),
        blk((0.15, 0.017, 0.0012), (0.84, front + 0.09, top + 0.0018), 1, 0.0003),
        rod(0.0036, (0.98, front + 0.3, top + 0.0048), (0.83, front + 0.34, top + 0.0048), 2, 6),
        spun([(0.0, 0.0), (0.0225, 0.0), (0.0225, 0.03), (0.012, 0.04), (0.012, 0.05), (0.0, 0.05)], (-0.98, front + 0.62, top), (0, 0, 1), 3, 14),
    ]
    stage.part('BenchLitter', litter, ['card', 'steel_bright', 'bench_dark', 'iron'])


def build_pantograph(stage):
    top = BENCH['top']
    bed_top = top + BED['thickness']
    bed_mid = (BED['front'] + BED['back']) / 2
    stage.part('PantographBed', [blk((2 * BED['halfWidth'], BED['back'] - BED['front'], BED['thickness']), (0, bed_mid, top + BED['thickness'] / 2), 0, 0.004)], ['iron'])
    stage.sheet('RatioPlate', (0.36, BED['front'] + 0.06, bed_top + 0.0016), (-0.06, 0, 0), (0, 0.02, 0), 'ratio', 'plate_print', depth=0.0016)
    stage.sheet('SpecimenCard', (-0.36, BED['front'] + 0.05, bed_top + 0.0006), (-0.07, 0, 0), (0, 0.01, 0), 'specimen', depth=0.0004)

    # The post carries the shoulder bearing above the leaves; the linkage hangs from it.
    sx, sd, sh = PANTO['shoulder']
    post = [
        spun([(0.0, 0.0), (0.05, 0.0), (0.05, 0.012), (0.024, 0.03), (0.0, 0.03)], (sx, sd + 0.03, top), (0, 0, 1), 0, 20),
        rod(0.012, (sx, sd + 0.03, top + 0.03), (sx, sd + 0.03, sh + 0.02), 0, 12),
        rod(0.017, (sx, sd + 0.034, sh), (sx, sd - 0.016, sh), 1, 16),
    ]
    stage.part('PantographPost', post, ['iron', 'brass'])
    px, ph = PANTO['parked']
    rest = [
        blk((0.07, 0.03, 0.014), (px, sd + 0.006, ph - 0.03), 0, 0.004),
        blk((0.012, 0.03, 0.03), (px - 0.026, sd + 0.006, ph - 0.012), 0, 0.004),
        blk((0.012, 0.03, 0.03), (px + 0.026, sd + 0.006, ph - 0.012), 0, 0.004),
    ]
    stage.part('PencilRest', rest, ['brass'])

    def bar(length):
        """A machined bar along +x from its pivot, with a bearing at each end."""
        return [
            blk((length, 0.006, 0.026), (length / 2, 0.0, 0.0), 0, 0.0015),
            rod(0.016, (0.0, 0.006, 0.0), (0.0, -0.008, 0.0), 1, 14),
            rod(0.016, (length, 0.006, 0.0), (length, -0.008, 0.0), 1, 14),
            rod(0.006, (0.0, -0.008, 0.0), (0.0, -0.011, 0.0), 2, 8),
            rod(0.006, (length, -0.008, 0.0), (length, -0.011, 0.0), 2, 8),
        ]

    # Both bars are authored lying along +x from the model origin: the runtime places and turns them.
    upper = stage.part('PantographArmUpper', bar(PANTO['upperArm']), ['iron', 'brass', 'steel_bright'])
    upper.location = Vector(P(sx, sd, sh))
    stage.origin['PantographArmUpper'] = Vector(P(sx, sd, sh))
    fore = stage.part('PantographArmFore', bar(PANTO['foreArm']), ['iron', 'brass', 'steel_bright'])
    fore.location = Vector(P(sx + PANTO['upperArm'], sd + PANTO['foreOffset'], sh))

    # The follower: a tracing stylus. A knurled brass barrel with a turned finial toward the hand, a
    # dark collar in the arm's eye, a steel ferrule and a fine tapered point carrying the wax.
    reach = PANTO['pencilReach']
    barrel = [(0.0, 0.0), (0.004, 0.0), (0.0062, 0.003), (0.0062, 0.007), (0.0045, 0.009), (0.0045, 0.012), (0.0056, 0.014)]
    barrel += [(0.0056 + (0.0005 if index % 2 else 0.0), 0.014 + index * 0.0026) for index in range(1, 22)]
    barrel += [(0.0056, 0.071), (0.0072, 0.074), (0.0072, 0.078), (0.0, 0.078)]
    follower = [
        spun(barrel, (0.0, -0.092, 0.0), (0, 1, 0), 0, 12),
        rod(0.0125, (0.0, -0.014, 0.0), (0.0, 0.012, 0.0), 1, 14),
        spun([(0.0, 0.0), (0.0068, 0.0), (0.0068, 0.008), (0.005, 0.014), (0.0034, 0.018), (0.0, 0.018)], (0.0, 0.012, 0.0), (0, 1, 0), 2, 10),
        spun([(0.0, 0.0), (0.0032, 0.0), (0.0026, reach - 0.05), (0.0007, reach - 0.036), (0.0, reach - 0.036)], (0.0, 0.03, 0.0), (0, 1, 0), 2, 8),
        spun([(0.0, 0.0), (0.0008, 0.0), (0.0005, 0.006), (0.0, 0.006)], (0.0, reach - 0.006, 0.0), (0, 1, 0), 3, 6),
    ]
    node = stage.part('PantographFollower', follower, ['brass_bright', 'iron', 'steel_bright', 'ink'])
    ex, eh = PANTO['engaged']
    node.location = Vector(P(ex, sd, eh))

    # An ordinary wing nut, 44 mm across its ears, held in a small vice on the bed.
    wx, wd = -0.36, BED['front'] + 0.14
    vice = [
        blk((0.07, 0.05, 0.022), (wx, wd, bed_top + 0.011), 0, 0.003),
        blk((0.014, 0.05, 0.03), (wx - 0.028, wd, bed_top + 0.037), 0, 0.002),
        blk((0.014, 0.05, 0.03), (wx + 0.028, wd, bed_top + 0.037), 0, 0.002),
        rod(0.004, (wx + 0.035, wd, bed_top + 0.036), (wx + 0.075, wd, bed_top + 0.036), 2, 8),
        spun([(0.0, 0.0), (0.009, 0.0), (0.0075, 0.012), (0.0, 0.012)], (wx, wd, bed_top + 0.03), (0, 0, 1), 1, 12),
    ]
    for side in (-1, 1):
        ear = geo.box((0.016, 0.003, 0.014), center=(0.0, 0.0, 0.0), bevel=0.0012, segs=2)
        geo.rotate(ear, (0.0, side * -28.0, 0.0))
        geo.translate(ear, P(wx + side * 0.014, wd, bed_top + 0.046))
        geo.set_material(ear, 1)
        vice.append(ear)
    stage.part('WingNut', vice, ['iron', 'brass', 'steel_bright'])


def build_leaves(stage):
    top = BENCH['top']
    width, height, centre, thick = LEAVES['width'], LEAVES['height'], LEAVES['centreHeight'], LEAVES['thickness']
    low = centre - height / 2
    # Two brass tracks, one for each leaf, so the leaves pass in front of one another.
    track = []
    for key in ('left', 'right'):
        depth = LEAVES[key]['depth']
        track.append(blk((1.74, 0.012, 0.01), (0, depth, top + 0.005), 0, 0.002))
    for x in (-0.86, 0.86):
        track.append(blk((0.02, 0.05, 0.016), (x, (LEAVES['left']['depth'] + LEAVES['right']['depth']) / 2, top + 0.008), 0, 0.003))
    stage.part('Glass leaf brass rail', track, ['brass'])

    for key, name, lines in (('left', 'Left ground-glass leaf', ('WaxLine_TinA', 'WaxLine_Wingnut')), ('right', 'Right ground-glass leaf', ('WaxLine_TinB',))):
        x, depth = LEAVES[key]['x'], LEAVES[key]['depth']
        channel = 0.012
        pieces = [
            blk((channel, 0.014, height + 2 * channel), (x - width / 2 - channel / 2, depth, centre), 0, 0.002),
            blk((channel, 0.014, height + 2 * channel), (x + width / 2 + channel / 2, depth, centre), 0, 0.002),
            blk((width, 0.014, channel), (x, depth, centre + height / 2 + channel / 2), 0, 0.002),
            blk((width, 0.014, channel), (x, depth, low - channel / 2), 0, 0.002),
        ]
        # Two feet ride the track, and four small screws hold the channels.
        for dx in (-width / 2 + 0.04, width / 2 - 0.04):
            pieces.append(blk((0.03, 0.016, low - channel - top - 0.01), (x + dx, depth, (low - channel + top + 0.01) / 2), 0, 0.002))
        for dx in (-width / 2 - channel / 2, width / 2 + channel / 2):
            for dh in (-height / 2 + 0.03, height / 2 - 0.03):
                pieces.append(spun([(0.0, 0.0), (0.003, 0.0), (0.0026, 0.0012), (0.0, 0.0016)], (x + dx, depth - 0.007, centre + dh), (0, -1, 0), 0, 8))
        leaf = stage.part(name, pieces, ['brass'], pivot=(x, depth, centre))
        stage.part('LeafGlass_' + key.capitalize(), [blk((width, thick, height), (x, depth, centre), 0)], ['glass'], pivot=(x, depth, centre), parent=leaf)
        face = depth - thick / 2 - OUTLINE['proud']
        for line in lines:
            if line == 'WaxLine_Wingnut':
                path = [tuple(point) for point in DATA['wingOutline']]
            else:
                path = rounded_outline(OUTLINE['width'], OUTLINE['height'], OUTLINE['radius'])
            points = [(x + dx, face, centre + dh) for dx, dh in path]
            stage.part(line, [stroke(points, OUTLINE['thickness'], (0, -1, 0))], ['wax'], pivot=(x, depth, centre), parent=leaf)
        haze = card((x, face + 0.0003, centre), (-width / 2, 0, 0), (0, 0, height / 2))
        stage.part('GlassHaze_Left' if key == 'left' else 'GlassHaze_Right', [haze], ['wax'], pivot=(x, depth, centre), parent=leaf)

    # The wiper: a felt pad hung from a carriage on its own rail above the leaves.
    rail_h, rail_d = SLED['railHeight'], SLED['depth']
    rail = [rod(0.006, (-0.86, rail_d, rail_h), (0.86, rail_d, rail_h), 0, 10)]
    for x in (-0.86, 0.86):
        rail.append(rod(0.008, (x, rail_d, top), (x, rail_d, rail_h + 0.012), 0, 10))
    stage.part('SledRail', rail, ['brass'])
    pad_low = centre - height / 2 - 0.004
    sled = [
        blk((0.07, 0.022, 0.026), (SLED['park'], rail_d, rail_h), 0, 0.004),
        blk((0.012, 0.006, rail_h - 0.013 - pad_low), (SLED['park'], rail_d + 0.006, (rail_h - 0.013 + pad_low) / 2), 1),
        blk((SLED['padWidth'], 0.01, height + 0.012), (SLED['park'], rail_d + 0.014, centre), 2, 0.003),
    ]
    stage.part('EraserSled', sled, ['bench_dark', 'brass', 'felt'], pivot=(SLED['park'], rail_d, rail_h))


def build_hood(stage):
    shelf = TINS['base']
    depth = TINS['depth']
    front, back = depth - 0.23, depth + 0.23
    half = 0.68
    canopy_low, canopy_top = shelf + 0.55, shelf + 0.6
    body = [
        # The riser stands behind the bench and carries the working shelf.
        blk((2 * half + 0.1, 0.5, shelf - 0.02), (0, depth, (shelf - 0.02) / 2), 0, 0.004),
        blk((2 * half + 0.14, 0.52, 0.02), (0, depth, shelf - 0.01), 1, 0.004),
        # Narrow uprights and a dark back panel.
        blk((0.03, 0.46, canopy_low - shelf), (-half + 0.015, depth, (shelf + canopy_low) / 2), 0, 0.003),
        blk((0.03, 0.46, canopy_low - shelf), (half - 0.015, depth, (shelf + canopy_low) / 2), 0, 0.003),
        blk((2 * half, 0.012, canopy_top - shelf), (0, back - 0.006, (shelf + canopy_top) / 2), 2),
        # A folded canopy with a rolled front edge.
        blk((2 * half, 0.46, 0.012), (0, depth, canopy_top - 0.006), 0, 0.002),
        blk((2 * half, 0.012, 0.05), (0, front + 0.006, canopy_low + 0.025), 0, 0.002),
        rod(0.009, (-half, front + 0.004, canopy_low), (half, front + 0.004, canopy_low), 0, 10),
    ]
    stage.part('ComparisonHood', body, ['enamel', 'oak', 'iron'])
    stage.part('HoodReflector', [blk((2 * half - 0.08, 0.36, 0.006), (0, depth + 0.02, canopy_low + 0.035))], ['reflector'])
    # Two practicals: small opal bulbs in enamel shades hung under the canopy, one over each tin.
    bulbs, shades = [], []
    for key in ('a', 'b'):
        at = (TINS[key], depth - 0.19, canopy_low + 0.03)
        shades.append(rod(0.005, at, (at[0], at[1], at[2] - 0.05), 1, 8))
        shell = geo.lathe(geo.shell_profile([(0.012, 0.0), (0.016, 0.012), (0.046, 0.05), (0.052, 0.068)], 0.002, lip_segs=3)[:-1], segments=20)
        geo.set_material(shell, 0)
        geo.place(shell, P(at[0], at[1], at[2] - 0.05), z_axis=(0.0, 0.0, -1.0))
        shades.append(shell)
        bulbs.append(spun([(0.0, 0.0), (0.012, 0.004), (0.017, 0.016), (0.012, 0.03), (0.0, 0.034)], (at[0], at[1], at[2] - 0.062), (0, 0, -1), 0, 12))
    stage.part('HoodLampShades', shades, ['enamel', 'brass'])
    stage.part('HoodLampGlass', bulbs, ['hood_glass'])
    stage.sheet('Comparison label', (0, front - 0.0002, canopy_low + 0.025), (-0.21, 0, 0), (0, 0, 0.0175), 'hood_label', depth=0.0012)
    # The A and B markers are small bone tags on the shelf's front lip, below each tin.
    for key in ('a', 'b'):
        stage.sheet('HoodMarker' + key.upper(), (TINS[key], depth - 0.2602, shelf - 0.012), (-0.0325, 0, 0), (0, 0, 0.025 * 0.65), 'marker_' + key, depth=0.001)

    # The sight rail carries the rim feeler: a carriage along it, an arm reaching in depth.
    rail_h = STYLUS['railHeight']
    rail = [rod(0.007, (-half + 0.03, depth, rail_h), (half - 0.03, depth, rail_h), 0, 10)]
    for x in (-half + 0.03, half - 0.03):
        rail.append(blk((0.02, 0.03, 0.03), (x, depth, rail_h), 0, 0.003))
    stage.part('HoodSightRail', rail, ['brass'])
    park = STYLUS['park']
    carriage = stage.part('StylusCarriage', [
        blk((0.05, 0.026, 0.03), (park, depth, rail_h), 0, 0.004),
        rod(0.004, (park, depth - 0.11, rail_h - 0.02), (park, depth + 0.11, rail_h - 0.02), 1, 8),
    ], ['brass', 'steel_bright'], pivot=(park, depth, rail_h))
    tip = STYLUS['tipHeight']
    stage.part('StylusArm', [
        blk((0.016, 0.02, 0.014), (park, depth, rail_h - 0.02), 0, 0.003),
        rod(0.003, (park, depth, rail_h - 0.02), (park, depth, tip + 0.012), 1, 8),
        spun([(0.0, 0.0), (0.0008, 0.0), (0.004, 0.012), (0.0, 0.012)], (park, depth, tip), (0, 0, 1), 1, 8),
    ], ['brass', 'steel_bright'], pivot=(park, depth, rail_h - 0.02), parent=carriage)


def tin_shell(x, material=0):
    """A pressed tin: thin walls, a floor, and a rolled rim round its top."""
    sx, sd, sh = TINS['size']
    depth, base = TINS['depth'], TINS['base']
    pieces = tray((sx, sd, sh), (x, depth, base + sh / 2), 0.002, material)
    rim = sh + base
    for dx, dd, lx, ld in ((0, -sd / 2, sx, 0), (0, sd / 2, sx, 0), (-sx / 2, 0, 0, sd), (sx / 2, 0, 0, sd)):
        start = (x + dx - lx / 2, depth + dd - ld / 2, rim)
        end = (x + dx + lx / 2, depth + dd + ld / 2, rim)
        pieces.append(rod(0.003, start, end, material, 8))
    return pieces


def build_tins(stage):
    sx, sd, sh = TINS['size']
    depth, base = TINS['depth'], TINS['base']
    rim = base + sh
    hinge_d, hinge_h = TINS['hinge']['depth'], TINS['hinge']['height']
    lid_front = depth - sd / 2 - 0.003
    nodes = {}
    for key, name, title, lid in (('a', 'TinA', 'TIN A enamel body', 'TinA_Lid'), ('b', 'TinB', 'TIN B enamel body', 'TinB_Lid')):
        x = TINS[key]
        group = stage.empty(name, (x, depth, base))
        nodes[key] = group
        band = blk((sx + 0.001, 0.0006, 0.022), (x, depth - sd / 2 - 0.0003, base + 0.045), 1)
        body = stage.part(title, tin_shell(x) + [band], ['nickel', 'enamel'], pivot=(x, depth, base), parent=group)
        stage.sheet(name + 'Label', (x, depth - sd / 2 - 0.0008, base + 0.045), (-0.056, 0, 0), (0, 0, 0.008), 'tin_' + key, pivot=(x, depth, base), parent=body, depth=0.0003)
        # The lid: a flat top with a folded skirt, hung from two knuckles on the rear edge.
        lid_pieces = [
            blk((sx + 0.006, hinge_d - lid_front, 0.0016), (x, (hinge_d + lid_front) / 2, rim + 0.0038), 0),
            blk((sx + 0.006, 0.0016, 0.01), (x, lid_front + 0.0008, rim - 0.0006), 0),
            blk((0.0016, hinge_d - lid_front - 0.006, 0.01), (x - sx / 2 - 0.0022, (hinge_d + lid_front) / 2 - 0.003, rim - 0.0006), 0),
            blk((0.0016, hinge_d - lid_front - 0.006, 0.01), (x + sx / 2 + 0.0022, (hinge_d + lid_front) / 2 - 0.003, rim - 0.0006), 0),
        ]
        for dx in (-0.07, 0.07):
            lid_pieces.append(rod(0.004, (x + dx - 0.015, hinge_d, hinge_h), (x + dx + 0.015, hinge_d, hinge_h), 1, 8))
        lid_node = stage.part(lid, lid_pieces, ['nickel', 'steel_bright'], pivot=(x, hinge_d, hinge_h), parent=group)
        # The rail's line is printed inside each lid: it shows only once the lids stand open.
        stage.sheet('InnerRail' if key == 'a' else 'InnerRailB', (x, (hinge_d + lid_front) / 2, rim + 0.0029), (-(sx / 2 - 0.02), 0, 0), (0, -(sd / 2 - 0.022), 0),
                    'rail_' + key, pivot=(x, hinge_d, hinge_h), parent=lid_node, depth=0.0004)

    # One handle works both lids: a cross-shaft on the hinge line, two links and a bar at the front.
    handle = [
        rod(0.0035, (TINS['b'] + sx / 2 + 0.004, hinge_d, hinge_h), (TINS['a'] - sx / 2 - 0.004, hinge_d, hinge_h), 0, 8),
        rod(0.005, (TINS['b'] + sx / 2 - 0.01, lid_front - 0.012, rim + 0.012), (TINS['a'] - sx / 2 + 0.01, lid_front - 0.012, rim + 0.012), 1, 10),
    ]
    for x in (TINS['b'] + sx / 2 - 0.006, TINS['a'] - sx / 2 + 0.006):
        handle.append(blk((0.004, hinge_d - lid_front + 0.012, 0.01), (x, (hinge_d + lid_front - 0.012) / 2, rim + 0.011), 0))
    stage.part('LidHandle', handle, ['steel_bright', 'brass'], pivot=(0, hinge_d, hinge_h))
    cx, cd, ch = CATCH['at']
    stage.part('LidCatchSleeve', [
        blk((0.02, 0.02, 0.012), (cx, cd, ch + 0.03), 0, 0.003),
        blk((0.006, 0.02, ch + 0.03 - base), (cx, cd + 0.016, (ch + 0.03 + base) / 2), 0),
        blk((0.02, 0.022, 0.006), (cx, cd + 0.008, ch + 0.03), 0),
    ], ['brass'])
    stage.part('LidCatch', [
        rod(0.004, (cx, cd, ch - 0.012), (cx, cd, ch + 0.05), 0, 8),
        spun([(0.0, 0.0), (0.008, 0.0), (0.008, 0.006), (0.0, 0.008)], (cx, cd, ch + 0.05), (0, 0, 1), 0, 10),
    ], ['brass_bright'], pivot=(cx, cd, ch))

    # Tin A: a carved boat, about 175 mm, with a mast that folds on a brass hinge.
    bx, bd, bh = BOAT['rest']
    hull = []
    sections = ((-0.0875, 0.004, 0.012), (-0.06, 0.022, 0.03), (-0.01, 0.03, 0.036), (0.05, 0.028, 0.034), (0.0875, 0.022, 0.03))
    ring_bm = bmesh.new()
    geo._layers(ring_bm, True)
    rings = []
    for along, half_width, deep in sections:
        ring = []
        for step in range(7):
            angle = math.pi * step / 6
            ring.append(ring_bm.verts.new(P(bx + along, bd - math.cos(angle) * half_width, bh + 0.012 - math.sin(angle) * deep)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for step in range(6):
            ring_bm.faces.new((a[step], a[step + 1], b[step + 1], b[step]))
        ring_bm.faces.new((a[0], b[0], b[6], a[6]))
    ring_bm.faces.new(rings[0])
    ring_bm.faces.new(rings[-1][::-1])
    bmesh.ops.recalc_face_normals(ring_bm, faces=list(ring_bm.faces))
    geo.mark_auto(ring_bm)
    geo.set_material(ring_bm, 0)
    hull.append(ring_bm)
    boat = stage.part('WoodenBoat', hull, ['boat'], pivot=(bx, bd, bh), parent=nodes['a'])
    mx, md, mh = BOAT['mastHinge']
    stage.part('BoatMast', [
        rod(0.003, (mx, md, mh), (mx, md, mh + 0.07), 0, 8),
        rod(0.0045, (mx - 0.006, md, mh), (mx + 0.006, md, mh), 1, 8),
    ], ['boat', 'brass_bright'], pivot=(mx, md, mh), parent=boat)

    # Tin B: a thrown bowl on folded cotton, one flap of the cloth lying over its near side.
    tx = TINS['b']
    outer = [(0.0, 0.0), (0.026, 0.0), (0.028, 0.004), (0.05, 0.03), (0.0625, 0.058)]
    bowl = geo.lathe(geo.shell_profile(outer, 0.0035, lip_segs=4, floor_z=0.006), segments=28)
    geo.set_material(bowl, 0)
    geo.place(bowl, P(tx, depth, base + 0.016))
    stage.part('Blue ceramic bowl', [bowl], ['glaze'], pivot=(tx, depth, base), parent=nodes['b'])
    stage.part('Folded cotton cloth', [
        blk((sx - 0.012, sd - 0.012, 0.012), (tx, depth, base + 0.008), 0, 0.004),
        blk((sx - 0.03, 0.03, 0.02), (tx, depth + sd / 2 - 0.024, base + 0.024), 0, 0.006),
    ], ['cotton'], pivot=(tx, depth, base), parent=nodes['b'])
    fx, fd, fh = CLOTH['fold']
    stage.part('Liftable cloth edge', [blk((sx - 0.03, 0.055, 0.006), (fx, fd + 0.0275, fh + 0.003), 0, 0.002)], ['cotton'], pivot=(fx, fd, fh), parent=nodes['b'])


def build_drawer(stage):
    x, front, height, travel = DRAWER['x'], DRAWER['front'], DRAWER['height'], DRAWER['travel']
    carcass = [
        # An inset oak front with a narrow edge moulding.
        blk((0.46, 0.019, 0.15), (x, front + 0.0095, height), 0, 0.002),
        blk((0.44, 0.004, 0.13), (x, front - 0.002, height), 0, 0.0015),
    ]
    carcass += tray((0.43, 0.42, 0.13), (x, front + 0.019 + 0.21, height), 0.011, 1, floor=0.008)
    # A pressed cup pull with a hollow underside, and a label holder with its slip.
    # The upper half of a spun shell, open underneath where the fingers go, on a flanged back plate.
    cup = geo.lathe(geo.shell_profile([(0.048, 0.0), (0.047, 0.01), (0.04, 0.022), (0.026, 0.028), (0.008, 0.029)], 0.0016, lip_segs=3)[:-1],
                    segments=22, sweep_deg=180.0)
    geo.set_material(cup, 2)
    geo.place(cup, P(x, front - 0.0045, height - 0.03), z_axis=axis((0, -1, 0)), roll_deg=180.0)
    carcass.append(cup)
    carcass.append(blk((0.112, 0.0016, 0.03), (x, front - 0.0048, height - 0.016), 2, 0.0006))
    for dx in (-0.048, 0.048):
        carcass.append(spun([(0.0, 0.0), (0.004, 0.0), (0.0034, 0.0018), (0.0, 0.0022)], (x + dx, front - 0.0056, height - 0.012), (0, -1, 0), 2, 8))
    for dh in (-0.019, 0.019):
        carcass.append(blk((0.092, 0.004, 0.004), (x, front - 0.006, height + 0.038 + dh), 2, 0.001))
    for dx in (-0.044, 0.044):
        carcass.append(blk((0.004, 0.004, 0.042), (x + dx, front - 0.006, height + 0.038), 2, 0.001))
    # The lining: worn baize in a removable tray, 38 mm below the top edge.
    carcass.append(blk((0.404, 0.394, 0.003), (x, front + 0.229, height + 0.027), 4))
    drawer = stage.part('ServiceDrawer', carcass, ['bench_top', 'bench_dark', 'brass', 'card', 'baize'], pivot=(x, front, height))
    stage.sheet('ServiceSlip', (x, front - 0.0046, height + 0.038), (-0.042, 0, 0), (0, 0, 0.017), 'slip', pivot=(x, front, height), parent=drawer, depth=0.0006)
    floor = height + 0.0285

    # The trial record: thin stock under a folded spring clip.
    rx, rd = x - 0.09, front + 0.25
    stage.sheet('TrialRecord', (rx, rd, floor + 0.0007), (-0.0825, 0, 0), (0, 0.0575, 0), 'record', pivot=(rx, rd, floor), parent=drawer, depth=0.0006)
    # A folded spring clip: an upper jaw over the sheet, a lower jaw under it, a rolled back.
    clip = [
        blk((0.03, 0.024, 0.0008), (rx, rd + 0.048, floor + 0.0019), 0),
        blk((0.03, 0.02, 0.0008), (rx, rd + 0.05, floor - 0.0002), 0),
        rod(0.0026, (rx - 0.015, rd + 0.061, floor + 0.0012), (rx + 0.015, rd + 0.061, floor + 0.0012), 0, 8),
    ]
    stage.part('TrialRecordClip', clip, ['steel_bright'], pivot=(rx, rd, floor), parent=drawer)

    # The small glass, the spare socket and its pin, and the guide shoe in its recess.
    gx, gd = x + 0.1, front + 0.12
    stage.part('ServiceGlass', [blk((0.1, 0.08, 0.004), (gx, gd, floor + 0.002), 0)], ['glass'], pivot=(x, front, height), parent=drawer)
    fittings = [
        spun([(0.0, 0.0), (0.014, 0.0), (0.014, 0.01), (0.008, 0.01), (0.008, 0.004), (0.0, 0.004)], (DRAWER['shoeSocket'][0], DRAWER['shoeSocket'][1], floor), (0, 0, 1), 0, 14),
        rod(0.003, (x + 0.16, front + 0.1, floor + 0.003), (x + 0.16, front + 0.155, floor + 0.003), 1, 8),
    ]
    stage.part('ServiceFittings', fittings, ['brass', 'steel_bright'], pivot=(x, front, height), parent=drawer)
    path = rounded_outline(0.06, 0.04, 0.006)
    points = [(gx + dx, gd + dd, floor + 0.0045) for dx, dd in path]
    stage.part('WaxLine_Service', [stroke(points, 0.0022, (0, 0, 1))], ['wax'], pivot=(x, front, height), parent=drawer)
    ax, ad, ah = DRAWER['shoeArm']
    shoe = [
        blk((0.07, 0.045, 0.018), (ax, ad, ah + 0.009), 0, 0.003),
        spun([(0.0, 0.0), (0.008, 0.0), (0.008, 0.002), (0.0, 0.002)], (ax, ad, ah + 0.018), (0, 0, 1), 1, 10),
    ]
    for dx in (-0.024, 0.024):
        shoe.append(spun([(0.0, 0.0), (0.004, 0.0), (0.0034, 0.0016), (0.0, 0.002)], (ax + dx, ad, ah + 0.018), (0, 0, 1), 1, 8))
    stage.part('GuideShoe', shoe, ['brass', 'iron'], pivot=(ax, ad, ah), parent=drawer)
    assert travel > 0


def sag(start, end, drop, steps=8):
    """Points along a slack run from `start` to `end`, hanging `drop` below the chord at its middle."""
    a, b = Vector(start), Vector(end)
    return [tuple(a.lerp(b, t / steps) - Vector((0.0, 0.0, drop * 4 * (t / steps) * (1 - t / steps)))) for t in range(steps + 1)]


def build_lamp(stage):
    """The articulated task lamp: clamped to the bench's left rear corner, two arms on a knuckle, and
    a deep bell shade hung over the bed on a hinge. The shade is near-black outside with a rolled
    rim; its off-white interior and the bulb show only through the mouth, which is turned down and
    a little away from the visitor."""
    lx, ld, lh = LAMP['at']
    ax, ad, ah = LAMP['aim']
    aim = Vector((ax - lx, ad - ld, ah - lh)).normalized()
    clamp, elbow = tuple(LAMP['clamp']), tuple(LAMP['elbow'])
    deep = 0.15
    neck = Vector((lx, ld, lh)) - aim * deep
    side = aim.cross(neck - Vector(elbow)).normalized()
    along = lambda distance: tuple(neck + aim * distance)  # noqa: E731
    arm = [
        blk((0.07, 0.06, 0.05), (clamp[0] + 0.02, clamp[1], clamp[2] - 0.02), 0, 0.006),
        blk((0.05, 0.06, 0.012), (clamp[0] + 0.02, clamp[1], clamp[2] + 0.006), 0, 0.003),
        spun([(0.0, 0.0), (0.022, 0.0), (0.022, 0.03), (0.012, 0.04), (0.0, 0.04)], (clamp[0], clamp[1], clamp[2] + 0.012), (0, 0, 1), 0, 14),
        rod(0.007, (clamp[0], clamp[1], clamp[2] + 0.05), elbow, 1, 10),
        rod(0.007, elbow, tuple(neck), 1, 10),
        rod(0.014, (elbow[0], elbow[1] - 0.016, elbow[2]), (elbow[0], elbow[1] + 0.016, elbow[2]), 0, 12),
        # The hinge: a knuckle across the arm's end, a thumb screw through it, and a stem into the shade's cap.
        rod(0.0135, tuple(neck - side * 0.016), tuple(neck + side * 0.016), 0, 14),
        rod(0.004, tuple(neck + side * 0.016), tuple(neck + side * 0.027), 1, 8),
        spun([(0.0, 0.0), (0.011, 0.0), (0.011, 0.004), (0.0, 0.004)], tuple(neck + side * 0.027), tuple(side), 1, 10),
        rod(0.008, tuple(neck), along(0.026), 1, 10),
    ]
    # The flex leaves the cap, hangs slack to the elbow, follows the lower arm to the clamp and drops behind the bench.
    foot = (clamp[0] + 0.1, clamp[1] + 0.02, clamp[2] - 0.06)
    flex = sag(along(0.03) , (elbow[0], elbow[1] + 0.02, elbow[2] - 0.01), 0.09, 10)
    flex += sag((elbow[0], elbow[1] + 0.02, elbow[2] - 0.01), foot, 0.0, 6)[1:]
    flex += [(foot[0] + 0.03, foot[1] + 0.03, foot[2] - 0.3), (foot[0] + 0.04, foot[1] + 0.05, 0.02), (foot[0] + 0.3, foot[1] + 0.2, 0.006)]
    arm.append(tube(flex, 0.0032, 2, 6))
    stage.part('TaskLampArm', arm, ['iron', 'brass', 'cord'])

    shell = [(0.0, 0.022), (0.02, 0.022), (0.027, 0.028), (0.031, 0.045), (0.036, 0.062), (0.05, 0.082), (0.072, 0.108), (0.092, 0.132), (0.101, deep)]
    shade = geo.lathe(shell, segments=32)
    geo.set_material(shade, 0)
    geo.place(shade, P(*neck), z_axis=axis(tuple(aim)))
    roll = [(0.1015 + 0.004 * math.cos(math.radians(turn)), deep + 0.004 * math.sin(math.radians(turn))) for turn in range(0, 361, 45)]
    rim = geo.lathe(roll, segments=32)
    geo.set_material(rim, 0)
    geo.place(rim, P(*neck), z_axis=axis(tuple(aim)))
    # A brass lampholder inside the cap carries the bulb.
    holder = spun([(0.0, 0.0), (0.013, 0.0), (0.013, 0.042), (0.0105, 0.046), (0.0, 0.046)], along(0.024), tuple(aim), 1, 12)
    stage.part('TaskLampShade', [shade, rim, holder], ['lamp_black', 'brass'])
    # The lining sits just inside the shell, in bands that dim from the bulb toward the rim.
    inner = [(0.0245, 0.03), (0.0285, 0.046), (0.0335, 0.063), (0.0475, 0.0835), (0.0695, 0.1095), (0.0895, 0.1335), (0.0985, deep - 0.001)]
    cuts = (0, 2, 3, 4, 5, 6)
    lining = []
    for index in range(len(LINING_BANDS)):
        band = geo.lathe(inner[cuts[index]:cuts[index + 1] + 1], segments=32)
        geo.set_material(band, index)
        geo.place(band, P(*neck), z_axis=axis(tuple(aim)))
        lining.append(band)
    stage.part('TaskLampLining', lining, [f'lamp_lining_{index}' for index in range(len(LINING_BANDS))])
    bulb = spun([(0.0, 0.0), (0.009, 0.0), (0.012, 0.01), (0.02, 0.028), (0.021, 0.038), (0.016, 0.052), (0.0, 0.058)], along(0.07), tuple(aim), 0, 14)
    stage.part('TaskLampGlass', [bulb], ['lamp_glass'])


def build_pilot(stage):
    """A switch box on the visitor's right wall, between the filing cabinet and the cupboard: conduit down to
    it from above the dado, a toggle, and one small pilot jewel that stays lit."""
    x, depth, h = -(HALF - 0.03), 2.55, 1.42
    box = [
        blk((0.06, 0.1, 0.15), (x, depth, h), 0, 0.006),
        blk((0.008, 0.086, 0.136), (x + 0.034, depth, h), 0, 0.002),
        rod(0.009, (x, depth, h + 0.075), (x, depth, 2.3), 0, 8),
        rod(0.0035, (x + 0.038, depth, h - 0.03), (x + 0.058, depth, h - 0.044), 1, 8),
        spun([(0.0, 0.0), (0.011, 0.0), (0.011, 0.004), (0.008, 0.006), (0.0, 0.006)], (x + 0.038, depth, h + 0.035), (1, 0, 0), 1, 12),
    ]
    stage.part('PilotBox', box, ['iron', 'brass'])
    stage.part('PilotJewel', [spun([(0.0, 0.0), (0.0065, 0.0), (0.0055, 0.004), (0.0, 0.006)], (x + 0.044, depth, h + 0.035), (1, 0, 0), 0, 10)], ['pilot'])


def build_door(stage):
    """The entry wall's door. No view shows the entry wall; the leaf closes the room for the bake."""
    stage.part('EntryDoor', [blk((1.1, 0.05, 2.1), (0, ROOM['entryWall'] + 0.025, 1.05), 0, 0.004)], ['oak_arch'])


REQUIRED = [
    'TinA', 'TinB', 'TIN A enamel body', 'TIN B enamel body', 'TinA_Lid', 'TinB_Lid', 'LidHandle', 'LidCatch',
    'Left ground-glass leaf', 'Right ground-glass leaf', 'Glass leaf brass rail',
    'WaxLine_TinA', 'WaxLine_Wingnut', 'WaxLine_TinB', 'WaxLine_Service', 'GlassHaze_Left', 'GlassHaze_Right',
    'PantographArmUpper', 'PantographArmFore', 'PantographFollower', 'PencilRest', 'WingNut',
    'StylusCarriage', 'StylusArm', 'EraserSled', 'ServiceDrawer', 'TrialRecord', 'GuideShoe',
    'WoodenBoat', 'BoatMast', 'Blue ceramic bowl', 'Folded cotton cloth', 'Liftable cloth edge',
    'RatioPlate', 'PortraitPlate', 'Comparison label', 'InnerRail', 'InnerRailB', 'ProvenancePlate',
    'TaskLampGlass', 'TaskLampLining', 'HoodLampGlass',
]


def export(root, parts, path):
    bpy.ops.object.select_all(action='DESELECT')
    root.select_set(True)
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
        export_materials='EXPORT', export_image_format='WEBP', export_image_quality=int(os.environ.get('OUTLINE_WEBP_QUALITY', '82')),
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color='NONE',
        export_cameras=False, export_lights=False, export_animations=False, export_extras=False,
        export_copyright=kit.COPYRIGHT,
    )


def unwrap_and_pack(parts, size, margin_px, island_margin=0.004):
    """Projects every face of each part, then gives each part an area-weighted cell of one shared
    atlas, as propkit does. propkit's own unwrap also evens the scale of a part's islands; with
    small bevelled fittings in the same part as broad boards, one sliver of an island with next to
    no area in the map is then scaled past everything else and the boards shrink to a point. A
    projection already keeps one scale across a part, so that step is left out here."""
    settings = bpy.context.scene.tool_settings
    settings.use_uv_select_sync = True
    cells = []
    for obj in parts:
        layer = obj.data.uv_layers.get('UVMap') or obj.data.uv_layers.new(name='UVMap')
        obj.data.uv_layers.active = layer
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=island_margin, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
        bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(rotate=True, margin_method='FRACTION', margin=0.03, shape_method='AABB')
        bpy.ops.object.mode_set(mode='OBJECT')
        # Leaving edit mode rebuilds the mesh's layers: read the map afresh, never through the old handle.
        layer = obj.data.uv_layers['UVMap']
        coords = [loop.uv.copy() for loop in layer.data]
        lo_u, hi_u = min(v.x for v in coords), max(v.x for v in coords)
        lo_v, hi_v = min(v.y for v in coords), max(v.y for v in coords)
        if hi_u - lo_u < 1e-8 or hi_v - lo_v < 1e-8:
            raise RuntimeError(f'UV pack produced a degenerate chart on {obj.name}')
        cells.append((obj, None, coords, lo_u, hi_u, lo_v, hi_v, max(sum(polygon.area for polygon in obj.data.polygons), 1e-8)))

    total = sum(cell[7] for cell in cells)
    minimum = max(16 / size, margin_px / size * 2.0)
    gap = max(2 / size, margin_px / size)
    cells.sort(key=lambda cell: cell[7], reverse=True)

    def arrange(scale):
        x = y = row = 0.0
        placed = []
        for cell in cells:
            side = max(minimum, math.sqrt(cell[7] / total * 0.7) * scale)
            if x + side > 1.0 + 1e-8:
                x, y, row = 0.0, y + row + gap, 0.0
            if y + side > 1.0 + 1e-8:
                return None
            placed.append((cell, x, y, side))
            x += side + gap
            row = max(row, side)
        return placed

    placed = next((layout for factor in (1.0, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82, 0.79, 0.76, 0.73, 0.7, 0.66, 0.62)
                   if (layout := arrange(factor)) is not None), None)
    if placed is None:
        raise RuntimeError('Could not fit the parts in the shared atlas')
    inset = max(2 / size, min(margin_px, max(4, size // 128)) / size)
    for (obj, _layer, coords, lo_u, hi_u, lo_v, hi_v, _area), x, y, side in placed:
        layer = obj.data.uv_layers['UVMap']
        span = side - 2 * inset
        # One scale along both axes, so a board's grain is not stretched to fill a square cell.
        scale = span / max(hi_u - lo_u, hi_v - lo_v)
        for item, value in zip(layer.data, coords):
            item.uv = (x + inset + (value.x - lo_u) * scale, y + inset + (value.y - lo_v) * scale)
        # A broad face must come out broad in the map: a board crushed to a texel bakes black.
        flat = 0
        for polygon in obj.data.polygons:
            if polygon.area < 0.004:
                continue
            points = [layer.data[loop].uv for loop in polygon.loop_indices]
            flat += max((a - b).length for a in points for b in points) < 2.0 / size
        if flat:
            raise RuntimeError(f'{obj.name} has {flat} faces with no room in the atlas')


def bake_atlases(stage, work):
    """Bakes the propkit recipes into two shared atlases and swaps each part to its shipping material."""
    groups = dict(fittings=[], furniture=[])
    for obj in stage.parts:
        kind, _keys = stage.keys.get(obj.name, ('empty', []))
        if kind == 'atlas':
            groups['furniture' if obj.name in FURNITURE else 'fittings'].append(obj)
    for name, parts in groups.items():
        size = ATLAS_SIZE[name]
        unwrap_and_pack(parts, size, margin_px=2 * max(4, size // 128) + 2)
        maps = bakemod.bake_atlas(parts, size, work, 'outline-' + name, ao_distance=0.2, samples=32, ao_samples=96, floor=False)
        paths = bakemod.save_textures(maps, work, 'outline-' + name, ao_strength=0.4)
        bakemod.assign_single_material(parts, bakemod.build_shipping_material('outline-' + name, paths))
        area = sum(polygon.area for obj in parts for polygon in obj.data.polygons)
        print(f'ATLAS {name} {size}px parts={len(parts)} area={area:.2f}m2 about {size * math.sqrt(0.7 / max(area, 1e-6)):.0f} texels/m', flush=True)


def build(output):
    kit.reset_scene()
    work = os.path.join(os.path.dirname(os.path.abspath(output)), 'outline-build')
    os.makedirs(work, exist_ok=True)
    root = kit.make_root('outline-room')
    atlas = None if VALUE_STUDY else make_print_atlas(os.path.join(work, 'outline.print.png'))
    stage = Stage(root, make_materials(atlas))
    build_shell(stage)
    build_vent(stage)
    build_furniture(stage)
    build_bench(stage)
    build_pantograph(stage)
    build_leaves(stage)
    build_hood(stage)
    build_tins(stage)
    build_drawer(stage)
    build_lamp(stage)
    build_pilot(stage)
    build_door(stage)
    bpy.context.view_layer.update()

    names = {obj.name for obj in stage.parts}
    missing = [name for name in REQUIRED if name not in names]
    if missing:
        raise RuntimeError('The Outline Room build dropped nodes: ' + ', '.join(missing))
    for obj in stage.parts:
        # No negative scale and no mirroring anywhere: lettering and handed parts read as authored.
        if obj.matrix_world.determinant() <= 0:
            raise RuntimeError(obj.name + ' is mirrored')
        if stage.keys.get(obj.name, ('', []))[0] == 'scan':
            metre_uv(obj)
    triangles = sum(geo.triangle_count(obj) for obj in stage.parts)
    if not VALUE_STUDY:
        bake_atlases(stage, work)
    export(root, stage.parts, os.path.abspath(output))
    print('ROOM_SOURCE', os.path.abspath(output), flush=True)
    print('ROOM_OBJECTS', len(stage.parts), 'TRIANGLES', triangles, 'VALUE_STUDY', VALUE_STUDY, flush=True)


args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if not args:
    raise RuntimeError('Usage: build.py -- <source.glb>')
os.makedirs(os.path.dirname(os.path.abspath(args[0])), exist_ok=True)
build(args[0])
