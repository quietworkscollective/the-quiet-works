"""Build the Outline Room source stage. Usage: blender -b --python build.py -- <source.glb>."""
import bpy
import math
import os
import random
import sys
from mathutils import Vector


def pos(x, z, y):
    return (x, -z, y)


def material(name, colour, roughness=0.65, metallic=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*colour, alpha)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*colour, alpha)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if alpha < 1:
        m.surface_render_method = 'DITHERED'
        bsdf.inputs['Alpha'].default_value = alpha
    return m


def soften(obj, angle=38.0):
    """Shade curved runs smooth and keep every edge sharper than `angle` crisp."""
    mesh = obj.data
    for face in mesh.polygons:
        face.use_smooth = True
    mesh.set_sharp_from_angle(angle=math.radians(angle))


def cube(name, size, at, mat, bevel=0.0, parent=None, target=None, dynamic=False, stage=False, rotation_z=0.0, segments=2):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos(*at))
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler.z = math.radians(rotation_z)
    if bevel > 0:
        mod = obj.modifiers.new('Soft machined edge', 'BEVEL')
        mod.width = min(bevel, min(size) * 0.3)
        mod.segments = segments
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
        # Smooth across the bevel only; the weighted normals keep the broad faces flat.
        soften(obj, 60.0)
        normal = obj.modifiers.new('Corner normals', 'WEIGHTED_NORMAL')
        normal.keep_sharp = True
        bpy.ops.object.modifier_apply(modifier=normal.name)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    if target:
        obj['actionTarget'] = target
    if dynamic:
        obj['bake'] = 'dynamic'
    if stage:
        obj['stageSurface'] = 'structure'
    return obj


def cylinder(name, radius, depth, at, mat, vertices=32, direction=None, parent=None, target=None, top_radius=None, stage=False):
    if top_radius is None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=pos(*at))
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=vertices, radius1=radius, radius2=top_radius, depth=depth, location=pos(*at))
    obj = bpy.context.object
    obj.name = name
    if direction:
        start = Vector(pos(*at))
        end = Vector(pos(at[0] + direction[0], at[1] + direction[1], at[2] + direction[2]))
        obj.rotation_euler = (end - start).to_track_quat('Z', 'Y').to_euler()
    obj.data.materials.append(mat)
    # A turned part reads as round only with smooth sides and crisp end faces.
    soften(obj)
    if parent:
        obj.parent = parent
    if target:
        obj['actionTarget'] = target
    if stage:
        obj['stageSurface'] = 'structure'
    return obj


def sphere(name, radius, at, mat, scale=(1, 1, 1), segments=16, rings=10, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=radius, location=pos(*at))
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    for face in obj.data.polygons:
        face.use_smooth = True
    return obj


def adopt(child, parent):
    """Parent one placed mesh to another without moving it."""
    bpy.context.view_layer.update()
    child.parent = parent
    child.matrix_parent_inverse = parent.matrix_world.inverted()
    return child


def empty(name, target=None, dynamic=False, stage=False):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.empty_display_type = 'PLAIN_AXES'
    obj.empty_display_size = 0.035
    if target:
        obj['actionTarget'] = target
    if dynamic:
        obj['bake'] = 'dynamic'
    if stage:
        obj['stageSurface'] = 'structure'
    return obj


def text(name, value, at, size, mat, rotation=(math.pi / 2, 0, math.pi), align='CENTER', parent=None):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.ops.object.text_add(location=pos(*at), rotation=rotation)
    obj = bpy.context.object
    obj.name = name
    obj.data.body = value
    obj.data.size = size
    # Keep the many small etched labels crisp at room scale without exporting Blender's
    # oversized default curve tessellation into the lazy glTF.
    obj.data.resolution_u = 6
    obj.data.align_x = align
    obj.data.align_y = 'CENTER'
    obj.data.extrude = 0.0008
    obj.data.bevel_depth = 0.00025
    obj.data.bevel_resolution = 1
    obj.data.materials.append(mat)
    bpy.ops.object.convert(target='MESH')
    obj = bpy.context.object
    if parent:
        obj.parent = parent
    return obj


def rod(name, start, end, radius, mat, parent=None):
    a = Vector(start)
    b = Vector(end)
    delta = b - a
    # `cylinder` accepts authored room coordinates and performs the one required conversion.
    # Converting endpoints here as well placed every rod at a mirrored depth outside the stage.
    return cylinder(name, radius, delta.length, tuple((a + b) / 2), mat, 12, direction=tuple(delta.normalized()), parent=parent)


def plate_beam(name, start, end, width, thickness, centre_height, mat, parent=None, bevel=0.001):
    """A pressed linkage plate with real overlap and a one-millimetre softened edge."""
    ax, ay = start[0], start[1]
    bx, by = end[0], end[1]
    dx, dy = bx - ax, by - ay
    length = math.hypot(dx, dy)
    if length < 0.0001:
        raise ValueError(f'{name} must span two distinct pivots')
    nx, ny = -dy / length * width / 2, dx / length * width / 2
    outline = ((ax + nx, ay + ny), (bx + nx, by + ny), (bx - nx, by - ny), (ax - nx, ay - ny))
    low, high = centre_height - thickness / 2, centre_height + thickness / 2
    vertices = [pos(x, y, z) for z in (low, high) for x, y in outline]
    faces = [
        (0, 3, 2, 1), (4, 5, 6, 7),
        (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7),
    ]
    mesh = bpy.data.meshes.new(name + ' pressed plate')
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(mat)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    mod = obj.modifiers.new('One millimetre machined arris', 'BEVEL')
    mod.width = bevel
    mod.segments = 2
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    normal = obj.modifiers.new('Pressed plate normals', 'WEIGHTED_NORMAL')
    bpy.ops.object.modifier_apply(modifier=normal.name)
    obj.select_set(False)
    return obj


def curve_line(name, points, mat, bevel, parent=None):
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '3D'
    curve.resolution_u = 1
    curve.bevel_depth = bevel
    curve.bevel_resolution = 2
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for point, co in zip(spline.points, points):
        point.co = (*pos(*co), 1)
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target='MESH')
    obj = bpy.context.object
    obj.select_set(False)
    return obj


def texture(name, pattern):
    """Small tileable colour maps. One UV unit is one metre (see `unwrap`), so 128 px span a metre."""
    width, height = (256, 64) if pattern == 'oak' else (128, 128)
    image = bpy.data.images.new(name, width=width, height=height, alpha=False)
    rng = random.Random(1406)
    tau = math.pi * 2
    chips = []
    if pattern == 'terrazzo':
        tints = [(0.62, 0.62, 0.57), (0.3, 0.33, 0.31), (0.56, 0.5, 0.42), (0.36, 0.2, 0.2), (0.7, 0.69, 0.63)]
        for _ in range(210):
            chips.append((rng.randrange(width), rng.randrange(height), rng.choice([0.9, 1.2, 1.6, 2.1]), rng.choice(tints)))
    streaks = [(rng.randrange(height), rng.uniform(0.82, 1.08), rng.choice([1, 1, 2])) for _ in range(22)] if pattern == 'oak' else []
    rows = [1.0] * height
    for row, gain, thickness in streaks:
        for offset in range(thickness):
            rows[(row + offset) % height] = gain
    pixels = []
    for y in range(height):
        for x in range(width):
            u, v = x / width * tau, y / height * tau
            if pattern == 'terrazzo':
                colour = (0.44, 0.47, 0.44)
                for cx, cy, radius, tint in chips:
                    dx = min(abs(x - cx), width - abs(x - cx))
                    dy = min(abs(y - cy), height - abs(y - cy))
                    if dx * dx + dy * dy < radius * radius:
                        colour = tint
                pixels.extend((*colour, 1))
            elif pattern == 'oak':
                # Long grain along U with a slow figure, quantised so the map stays small.
                figure = math.sin(v * 3 + math.sin(u) * 1.6) * 0.035 + math.sin(u * 2 + v * 5) * 0.02
                gain = round((rows[y] + figure) * 24) / 24
                pixels.extend((0.44 * gain, 0.31 * gain, 0.2 * gain, 1))
            else:
                mottle = math.sin(u + math.sin(v * 2) * 1.3) * 0.009 + math.sin(v * 3 + math.sin(u * 2)) * 0.006
                gain = round((1 + mottle) * 96) / 96
                pixels.extend((0.62 * gain, 0.55 * gain, 0.45 * gain, 1))
    image.pixels.foreach_set(pixels)
    image.pack()
    return image


def texture_material(mat, image):
    nodes = mat.node_tree.nodes
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = image
    coord = nodes.new('ShaderNodeTexCoord')
    mat.node_tree.links.new(coord.outputs['UV'], tex.inputs['Vector'])
    mat.node_tree.links.new(tex.outputs['Color'], nodes.get('Principled BSDF').inputs['Base Color'])
    nodes.active = tex


def join_static():
    by_material = {}
    for obj in list(bpy.context.scene.objects):
        dynamic = False
        parent = obj
        while parent:
            if parent.get('bake') == 'dynamic':
                dynamic = True
                break
            parent = parent.parent
        if obj.type != 'MESH' or obj.get('actionTarget') or dynamic:
            continue
        role = 'StageShell' if obj.get('stageSurface') == 'structure' else 'Static'
        material_name = obj.data.materials[0].name if obj.data.materials else 'unassigned'
        key = f'{role}_{material_name.replace(" ", "_")}'
        by_material.setdefault(key, []).append(obj)
    for key, objects in by_material.items():
        bpy.ops.object.select_all(action='DESELECT')
        for obj in objects:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = objects[0]
        if len(objects) > 1:
            bpy.ops.object.join()
        bpy.context.object.name = key


def unwrap():
    """Box-map every mesh at one UV unit per metre so the tileable maps keep a real-world scale."""
    for obj in [o for o in bpy.context.scene.objects if o.type == 'MESH']:
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.cube_project(cube_size=1.0, correct_aspect=False, clip_to_bounds=False, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        # Grain follows the length of an upright member: turn its map a quarter.
        if obj.dimensions.z > max(obj.dimensions.x, obj.dimensions.y) * 1.5:
            for loop in obj.data.uv_layers.active.data:
                loop.uv = (loop.uv[1], loop.uv[0])
    bpy.ops.object.select_all(action='DESELECT')


def world_box(objects):
    low = Vector((1e9, 1e9, 1e9))
    high = Vector((-1e9, -1e9, -1e9))
    for obj in objects:
        if obj.type != 'MESH':
            continue
        for corner in obj.bound_box:
            point = obj.matrix_world @ Vector(corner)
            low = Vector(map(min, low, point))
            high = Vector(map(max, high, point))
    return low, high


def subtree(name):
    root = bpy.data.objects[name]
    return [root, *root.children_recursive]


def report_frames():
    """Print the bind-pose centres the runtime's camera frames aim at, as (x, height, 4 - depth)."""
    import json
    bpy.context.view_layer.update()

    def centre(objects):
        low, high = world_box(objects)
        mid = (low + high) / 2
        return [round(mid.x, 7), round(mid.z, 7), round(4 + mid.y, 7)]

    front_low, front_high = world_box([bpy.data.objects['Service drawer oxblood front']])
    pull_low, pull_high = world_box([bpy.data.objects['Service drawer brass pull']])
    frames = {
        'pantograph': centre([bpy.data.objects['Static_Blackened_cast_iron_·_warm_rubbed_edges'],
                              bpy.data.objects['TIN A enamel body'], bpy.data.objects['TIN B enamel body']]),
        'specimen-hood': centre(subtree('ComparisonHood')),
        'hood-and-tins': centre([*subtree('ComparisonHood'), bpy.data.objects['TIN A enamel body'], bpy.data.objects['TIN B enamel body']]),
        'service-drawer': [round((front_low.x + front_high.x) / 2, 7), round(front_low.z + 0.025, 7),
                           round(4 + (pull_low.y + pull_high.y) / 2, 7)],
        'boat-close': centre(subtree('WoodenBoat')),
        'shoe-close': centre(subtree('GuideShoe')),
    }
    print('ROOM_FRAMES ' + json.dumps(frames), flush=True)


def build(output):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 32
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0

    plaster_image = texture('Lime plaster, quiet trowel', 'plaster')
    floor_image = texture('Small terrazzo chips', 'terrazzo')
    oak_image = texture('Quarter-sawn oak grain', 'oak')
    # Colours are linear. Metals carry little metalness: the room has no reflection probe, and a
    # full metal would read black wherever no lamp glances off it.
    plaster = material('Lime plaster · #C6C0B0', (0.62, 0.58, 0.47), 0.93)
    bone = material('Ivory ceramic · #DDD5C8', (0.82, 0.77, 0.7), 0.36)
    paper = material('Muted warm label stock', (0.62, 0.56, 0.44), 0.86)
    red = material('Repaired oxblood enamel · #743E49', (0.2, 0.05, 0.068), 0.34, 0.04)
    red_repair = material('Hand repaired oxblood enamel', (0.24, 0.07, 0.085), 0.5, 0.02)
    coal = material('Coal wax · #151A20', (0.018, 0.024, 0.032), 0.56)
    glass = material('Ground glass · cool pale smoke with cut edges', (0.6, 0.69, 0.69), 0.32, 0.0, alpha=0.5)
    brass = material('Satin brass · #897044', (0.56, 0.38, 0.13), 0.36, 0.35)
    cast_iron = material('Blackened cast iron · warm rubbed edges', (0.045, 0.043, 0.042), 0.5, 0.25)
    dark_joint = material('Darkened pantograph joints', (0.03, 0.029, 0.027), 0.55, 0.2)
    japanned = material('Japanned steel fittings', (0.02, 0.021, 0.024), 0.38, 0.2)
    oxblood_wood = material('Worn oxblood grip wood', (0.15, 0.036, 0.05), 0.6, 0.02)
    oak = material('Retained oak · #302B25', (0.15, 0.085, 0.04), 0.58)
    end_grain = material('Oiled beech bench top', (0.26, 0.15, 0.065), 0.5)
    floor_mat = material('Terrazzo · #535954', (0.22, 0.25, 0.23), 0.36)
    floor_cloth = material('Woven floor cloth', (0.035, 0.05, 0.046), 0.97)
    cloth_border = material('Floor cloth oxblood border', (0.13, 0.035, 0.045), 0.97)
    lamp_diffuser = material('Ivory ceramic task-lamp diffuser', (0.9, 0.82, 0.66), 0.7)
    lamp_bsdf = lamp_diffuser.node_tree.nodes.get('Principled BSDF')
    lamp_bsdf.inputs['Emission Color'].default_value = (1.0, 0.78, 0.5, 1)
    lamp_bsdf.inputs['Emission Strength'].default_value = 2.4
    hood_glass = material('Hood lamp opal glass', (0.9, 0.82, 0.66), 0.7)
    hood_bsdf = hood_glass.node_tree.nodes.get('Principled BSDF')
    hood_bsdf.inputs['Emission Color'].default_value = (1.0, 0.78, 0.5, 1)
    hood_bsdf.inputs['Emission Strength'].default_value = 0.5
    boat_wood = material('Boat wood · #A77D55', (0.4, 0.22, 0.1), 0.4)
    bowl_glaze = material('Bowl glaze · #667E95', (0.1, 0.27, 0.6), 0.22, 0.0)
    bowl_inner = material('Bowl inner glaze', (0.34, 0.56, 0.84), 0.2, 0.0)
    felt = material('Eraser felt', (0.1, 0.16, 0.13), 0.96)
    cloth = material('Cotton cloth', (0.78, 0.75, 0.68), 0.98)
    drafting_card = material('Warm drafting card', (0.66, 0.6, 0.47), 0.94)
    haze = material('Restrained white-grey workshop air', (0.71, 0.73, 0.7), 0.98, alpha=0.045)
    texture_material(plaster, plaster_image)
    texture_material(floor_mat, floor_image)
    texture_material(oak, oak_image)

    # A closed workshop stage with a centred, framed entry. Inner faces: side walls at x = 3.24,
    # the rear wall at depth 7.44, the entry wall at depth 0.10, the ceiling at 3.34.
    cube('Stage floor', (6.8, 7.6, 0.12), (0, 3.8, -0.06), floor_mat, stage=True)
    cube('Rear stage wall', (6.8, 0.16, 3.4), (0, 7.52, 1.7), plaster, stage=True)
    cube('West stage wall', (0.16, 7.6, 3.4), (-3.32, 3.8, 1.7), plaster, stage=True)
    cube('East stage wall', (0.16, 7.6, 3.4), (3.32, 3.8, 1.7), plaster, stage=True)
    cube('Stage ceiling', (6.8, 7.6, 0.12), (0, 3.8, 3.4), plaster, stage=True)
    for x in (-1.985, 1.985):
        cube('Entry plaster return', (2.67, 0.16, 3.4), (x, 0.02, 1.7), plaster, stage=True)
        cube('Entry oak skirting return', (2.52, 0.03, 0.16), (x, 0.115, 0.08), oak, 0.008, stage=True, segments=1)
        cube('Entry oak dado return', (2.52, 0.02, 0.76), (x, 0.11, 0.54), oak, stage=True)
        cube('Entry oak dado cap return', (2.52, 0.045, 0.05), (x, 0.122, 0.945), oak, 0.012, stage=True, segments=1)
    cube('Entry plaster head', (1.3, 0.16, 0.84), (0, 0.02, 2.98), plaster, stage=True)
    # Oak wainscot on the three long walls: skirting, panel, raised stiles and a cap rail.
    for side, name in ((-1, 'West'), (1, 'East')):
        cube(name + ' oak skirting', (0.03, 7.34, 0.16), (side * 3.225, 3.77, 0.08), oak, 0.008, stage=True, segments=1)
        cube(name + ' retained oak dado', (0.02, 7.34, 0.76), (side * 3.23, 3.77, 0.54), oak, stage=True)
        cube(name + ' oak dado cap', (0.045, 7.34, 0.05), (side * 3.218, 3.77, 0.945), oak, 0.012, stage=True, segments=1)
        for index in range(13):
            cube(name + ' dado stile', (0.012, 0.07, 0.76), (side * 3.214, 0.4 + index * 0.565, 0.54), oak, stage=True)
    cube('Rear oak skirting', (6.48, 0.03, 0.16), (0, 7.425, 0.08), oak, 0.008, stage=True, segments=1)
    cube('Rear retained oak dado', (6.48, 0.02, 0.76), (0, 7.43, 0.54), oak, stage=True)
    cube('Rear oak dado cap', (6.48, 0.045, 0.05), (0, 7.418, 0.945), oak, 0.012, stage=True, segments=1)
    for index in range(11):
        cube('Rear dado stile', (0.07, 0.012, 0.76), (-2.9 + index * 0.58, 7.414, 0.54), oak, stage=True)
    for x in (-2.85, 2.85):
        cube('Ceiling oak cross rail', (0.13, 7.3, 0.11), (x, 3.77, 3.285), oak, 0.02, stage=True, segments=1)
    for depth in (1.55, 3.75, 5.95):
        cube('Ceiling oak beam', (6.48, 0.16, 0.14), (0, depth, 3.27), oak, 0.02, stage=True, segments=1)
    for x in (-3.18, 3.18):
        cube('Warm plaster stop', (0.12, 0.2, 2.34), (x, 7.34, 2.14), plaster, 0.03, stage=True, segments=1)

    def drawer_bank(name, x, depth, width, deep, height, drawers, facing, stage=True):
        """A floor-standing oak carcass with enamel drawer fronts, brass label frames and cup pulls.
        `facing` is the unit direction (x, depth) its drawers face."""
        fx, fd = facing
        size = (deep, width, height) if fx else (width, deep, height)
        base = (size[0] - 0.04, size[1] - 0.04, 0.07)
        cube(name + ' plinth', base, (x, depth, 0.035), japanned, stage=stage)
        cube(name, size, (x, depth, 0.07 + height / 2), oak, 0.012, stage=stage, segments=1)
        cap = (size[0] + 0.05, size[1] + 0.05, 0.035)
        cube(name + ' cap', cap, (x, depth, 0.07 + height + 0.0175), oak, 0.012, stage=stage, segments=1)
        face_x, face_d = x + fx * deep / 2, depth + fd * deep / 2
        pitch = (height - 0.08) / drawers
        for index in range(drawers):
            centre = 0.07 + 0.04 + pitch * (index + 0.5)
            def part(label, across, proud, tall, mat, lift=0.0, bevel=0.006):
                thick = proud
                dims = (thick, across, tall) if fx else (across, thick, tall)
                at = (face_x + fx * proud / 2, face_d + fd * proud / 2, centre + lift)
                return cube(name + ' ' + label, dims, at, mat, bevel, stage=stage, segments=1)
            part('enamel drawer', width - 0.09, 0.022, pitch - 0.035, red, bevel=0.008)
            part('brass label frame', 0.17, 0.03, 0.07, brass, lift=pitch * 0.17, bevel=0.004)
            part('paper label', 0.14, 0.033, 0.045, paper, lift=pitch * 0.17, bevel=0.0)
            part('brass cup pull', 0.12, 0.05, 0.035, brass, lift=-pitch * 0.2, bevel=0.012)

    for side, name in ((-1, 'West'), (1, 'East')):
        drawer_bank(name + ' entry guide cabinet', side * 3.03, 0.62, 0.62, 0.42, 1.86, 4, (-side, 0))
        for depth in (2.1, 4.15):
            drawer_bank(name + ' side guide cabinet', side * 3.03, depth, 0.82, 0.42, 1.9, 4, (-side, 0))
        drawer_bank('Edge cabinet oak carcass', side * 2.83, 7.165, 0.66, 0.55, 2.2, 5, (0, -1), stage=False)
        # Shallow wall-hung parts fixtures beside the door.
        entry_x = side * 1.32
        cube(name + ' entry parts fixture', (0.5, 0.3, 1.26), (entry_x, 0.25, 1.62), oak, 0.012, stage=True, segments=1)
        for height in (1.18, 1.6, 2.02):
            cube('Entry fixture oxblood drawer', (0.44, 0.022, 0.32), (entry_x, 0.411, height), red, 0.008, stage=True, segments=1)
            cube('Entry fixture brass pull', (0.1, 0.04, 0.03), (entry_x, 0.43, height - 0.07), brass, 0.01, stage=True, segments=1)
    # Rolled drawings and a parts box give the plan chests a used top.
    for side in (-1, 1):
        for index, (offset, length) in enumerate(((-0.1, 0.62), (0.0, 0.7), (0.09, 0.56))):
            rod('Rolled drawing', (side * (3.0 + offset * 0.9), 1.8, 2.04 + (0.0 if index != 1 else 0.055)),
                (side * (3.0 + offset * 0.9), 1.8 + length, 2.04 + (0.0 if index != 1 else 0.055)), 0.034, drafting_card)
        cube('Plan chest parts box', (0.26, 0.34, 0.16), (side * 3.02, 4.2, 2.085), oak, 0.012, segments=1)
        cube('Plan chest parts box enamel lid', (0.27, 0.35, 0.03), (side * 3.02, 4.2, 2.18), red, 0.01, segments=1)

    # Entrance, shown from the rear inspection station and operable from the object list.
    doorway = empty('RoomDoor', 'door', True, stage=True)
    cube('Entry oak lining', (1.3, 0.12, 2.56), (0, 0.02, 1.28), oak, 0.025, doorway)
    cube('Entry leaf oxblood', (1.28, 0.07, 2.54), (0, 0.13, 1.28), red, 0.018, doorway)
    cube('Entry ground-glass field', (0.75, 0.018, 0.72), (0, 0.083, 1.71), glass, 0.007, doorway)
    for x in (-0.4, 0, 0.4):
        cube('Entry glazing bead', (0.018, 0.025, 0.75), (x, 0.06, 1.71), brass, 0.004, doorway)
    cube('Door plaque enamel', (0.52, 0.026, 0.13), (0, 0.06, 2.22), red, 0.012, doorway)
    text('Door plaque lettering', 'THE OUTLINE ROOM', (0, 0.035, 2.22), 0.049, paper, rotation=(math.pi / 2, 0, 0), parent=doorway)
    cylinder('Brass lever rose', 0.035, 0.018, (0.38, 0.13, 1.02), brass, 20, direction=(0, 0, 1), parent=doorway)
    rod('Brass lever', (0.32, 0.12, 1.02), (0.48, 0.12, 1.02), 0.012, brass, doorway)
    for x in (-0.48, 0.48):
        for z in (0.22, 1.9, 2.28):
            cylinder('Bead repair fastener', 0.012, 0.006, (x, 0.09, z), brass, 10, direction=(0, 1, 0), parent=doorway)

    # The reverse face carries the same workshop joinery, so the leaf never reads as a blank slab.
    for x in (-0.57, 0.57):
        cube('Entry reverse door stile', (0.064, 0.025, 2.38), (x, 0.174, 1.28), oak, 0.01, doorway)
    for height in (0.19, 1.28, 2.37):
        cube('Entry reverse cross rail', (1.14, 0.028, 0.07), (0, 0.174, height), oak, 0.01, doorway)
    cube('Entry reverse panel upper', (0.86, 0.018, 0.86), (0, 0.174, 1.91), red_repair, 0.014, doorway)
    cube('Entry reverse panel lower', (0.86, 0.018, 0.94), (0, 0.174, 0.68), red_repair, 0.014, doorway)
    cube('Entry reverse upper glass field', (0.74, 0.018, 0.68), (0, 0.193, 1.92), glass, 0.008, doorway)
    for x in (-0.38, 0, 0.38):
        cube('Entry reverse glazing bead', (0.016, 0.026, 0.7), (x, 0.194, 1.92), brass, 0.004, doorway)
    cube('Entry reverse lower panel inset', (0.68, 0.02, 0.72), (0, 0.194, 0.68), red, 0.012, doorway)
    for x in (-0.41, 0.41):
        for height in (0.32, 0.99):
            cylinder('Entry reverse panel pin', 0.009, 0.009, (x, 0.211, height), brass, 10, direction=(0, 1, 0), parent=doorway)
    cube('Entry reverse handle backing', (0.075, 0.026, 0.16), (0.43, 0.195, 1.0), oak, 0.01, doorway)
    rod('Entry reverse brass lever', (0.36, 0.212, 1.0), (0.5, 0.212, 1.0), 0.011, brass, doorway)

    # One woven cloth under both pieces gathers the room on the bench.
    cube('Floor cloth oxblood border', (4.3, 4.0, 0.006), (0, 4.25, 0.003), cloth_border)
    cube('Woven floor cloth', (4.1, 3.8, 0.006), (0, 4.25, 0.008), floor_cloth)

    # The drafting bench. Its top carries the instrument; the right of its frame holds a bank of
    # drawers, and the left is an open bay with the service till at its back.
    cube('Bench oak top', (3.2, 1.4, 0.05), (0, 3.63, 0.905), end_grain, 0.012)
    cube('Bench top front nosing', (3.2, 0.03, 0.065), (0, 2.925, 0.8975), oak, 0.012, segments=1)
    for x in (-1.5, 1.5):
        for z in (3.03, 4.23):
            cube('Bench oak leg', (0.1, 0.1, 0.88), (x, z, 0.44), oak, 0.014, segments=1)
        cube('Bench side rail', (0.05, 1.1, 0.1), (x, 3.63, 0.83), oak, 0.01, segments=1)
        cube('Bench side stretcher', (0.05, 1.1, 0.07), (x, 3.63, 0.2), oak, 0.01, segments=1)
    cube('Bench rear rail', (2.9, 0.05, 0.1), (0, 4.23, 0.83), oak, 0.01, segments=1)
    cube('Bench foot shelf', (2.9, 0.9, 0.035), (0, 3.68, 0.2), oak, 0.01, segments=1)
    cube('Bench enamel apron', (2.34, 1.28, 0.3), (0.28, 3.6, 0.73), red, 0.012, segments=1)
    for x in (-0.5, 0.28, 1.06):
        cube('Bench drawer front', (0.7, 0.018, 0.16), (x, 2.951, 0.675), red_repair, 0.008, segments=1)
        cube('Bench drawer brass cup pull', (0.14, 0.04, 0.035), (x, 2.932, 0.67), brass, 0.012, segments=1)
    cube('Bench label brass plate', (0.8, 0.008, 0.06), (0.28, 2.956, 0.805), brass, 0.003, segments=1)
    text('Bench instrument label', 'PANTOGRAPH / FIXED RATIO', (0.28, 2.9515, 0.805), 0.04, coal)
    for x in (-1.45, -0.72, 0, 0.72, 1.45):
        for z in (3.03, 4.23):
            cylinder('Brass bench screw', 0.012, 0.006, (x, z, 0.932), brass, 10)

    # The specimen plinth stands behind the bench and carries the hood and both tins.
    cube('Specimen plinth base', (2.66, 1.3, 0.14), (0, 5.01, 0.07), japanned)
    cube('Specimen plinth enamel body', (2.6, 1.24, 0.74), (0, 5.01, 0.51), red, 0.012, segments=1)
    cube('Specimen plinth oak top', (2.72, 1.34, 0.04), (0, 5.01, 0.9), oak, 0.012)
    for x in (-0.87, 0, 0.87):
        cube('Specimen plinth panel', (0.78, 0.014, 0.56), (x, 4.385, 0.5), red_repair, 0.008, segments=1)

    # A low cast-iron bed gives the articulated brass work a grounded, readable base.
    cube('Pantograph cast-iron base plate', (1.58, 0.92, 0.065), (0, 3.67, 0.9625), cast_iron, 0.02)
    cube('Glass leaf brass track', (2.3, 0.04, 0.012), (0, 4.18, 0.936), brass, 0.004, segments=1)

    # One shallow tray keeps the drafting tools beside the machine rather than across its leaves.
    tray_x, tray_y = 1.02, 3.66
    cube('Shallow oxblood drawing-tool tray', (0.38, 0.32, 0.028), (tray_x, tray_y, 0.944), oxblood_wood, 0.012)
    cube('Drawing-tool tray dark felt', (0.32, 0.26, 0.008), (tray_x, tray_y, 0.964), felt, 0.004)
    for x in (tray_x - 0.185, tray_x + 0.185):
        cube('Drawing-tool tray brass rim', (0.012, 0.32, 0.035), (x, tray_y, 0.972), brass, 0.004)
    for y in (tray_y - 0.155, tray_y + 0.155):
        cube('Drawing-tool tray brass rim', (0.38, 0.012, 0.035), (tray_x, y, 0.972), brass, 0.004)
    rod('Graphite pencil in tray', (tray_x - 0.13, tray_y - 0.06, 0.974), (tray_x + 0.12, tray_y - 0.06, 0.974), 0.006, coal)
    rod('Brass divider leg one', (tray_x - 0.11, tray_y + 0.04, 0.975), (tray_x + 0.01, tray_y + 0.13, 0.975), 0.007, brass)
    rod('Brass divider leg two', (tray_x - 0.11, tray_y + 0.04, 0.975), (tray_x + 0.02, tray_y - 0.07, 0.975), 0.007, brass)
    sphere('Brass divider hinge', 0.018, (tray_x - 0.11, tray_y + 0.04, 0.975), brass, segments=10, rings=6)

    # A turned stool in front of the bench is the arrival view's foreground.
    stool_x, stool_y = 1.3, 2.25
    cylinder('Stool oak seat', 0.17, 0.04, (stool_x, stool_y, 0.62), end_grain, 28)
    cylinder('Stool seat worn rim', 0.172, 0.012, (stool_x, stool_y, 0.598), oak, 28)
    cylinder('Stool brass foot ring', 0.155, 0.014, (stool_x, stool_y, 0.22), brass, 28)
    for index in range(3):
        angle = math.radians(90 + index * 120)
        rod('Stool oak leg', (stool_x + math.cos(angle) * 0.1, stool_y + math.sin(angle) * 0.1, 0.6),
            (stool_x + math.cos(angle) * 0.19, stool_y + math.sin(angle) * 0.19, 0.0), 0.02, oak)

    # Working litter where the cameras look: sheets, a rule, ink, a notebook and a cloth.
    cube('Bench drafting sheet', (0.3, 0.4, 0.002), (1.4, 3.52, 0.931), drafting_card, rotation_z=7)
    cube('Bench drafting sheet upper', (0.3, 0.4, 0.002), (1.36, 3.56, 0.933), bone, rotation_z=-5)
    curve_line('Bench sheet pencil study', [(1.46, 3.44, 0.9345), (1.4, 3.6, 0.9345), (1.28, 3.66, 0.9345), (1.27, 3.46, 0.9345), (1.46, 3.44, 0.9345)], coal, 0.002)
    cube('Bench brass rule', (0.34, 0.03, 0.004), (1.38, 3.33, 0.936), brass, 0.001, rotation_z=-12, segments=1)
    cylinder('Bench ink bottle', 0.03, 0.055, (1.47, 3.92, 0.9575), japanned, 16)
    cylinder('Bench ink bottle brass cap', 0.016, 0.018, (1.47, 3.92, 0.994), brass, 12)
    cube('Bench notebook', (0.17, 0.23, 0.022), (-1.42, 3.98, 0.941), red_repair, 0.004, rotation_z=9, segments=1)
    cube('Bench notebook pages', (0.16, 0.22, 0.016), (-1.418, 3.98, 0.941), bone, rotation_z=9)
    cube('Bench folded cloth', (0.2, 0.15, 0.022), (-1.4, 3.32, 0.941), cloth, 0.009, rotation_z=-14)
    for index, (width, tall, mat) in enumerate(((0.05, 0.26, red_repair), (0.04, 0.23, oak), (0.055, 0.28, japanned), (0.035, 0.22, red), (0.05, 0.25, oak))):
        cube('Rear shelf ledger', (width, 0.19, tall), (-0.13 + index * 0.062, 7.31, 1.2225 + tall / 2), mat, 0.004, segments=1)

    # The guide selector, three broad detents and the overbuilt wing-nut clamp.
    selector = empty('SpecimenSelector', 'selector')
    cube('Selector enamel base', (0.42, 0.26, 0.045), (-1.1, 3.2, 0.96), red, 0.018, selector)
    for index, (label, x) in enumerate((('NUT', -1.24), ('TIN A', -1.1), ('TIN B', -0.96))):
        cylinder('Selector detent', 0.033, 0.028, (x, 3.2, 1.004), brass, 16, parent=selector)
        text('Selector label ' + str(index + 1), label, (x, 3.12, 0.9835), 0.026, paper, rotation=(0, 0, math.pi), parent=selector)
    cube('SelectorPointer', (0.052, 0.035, 0.025), (-1.24, 3.2, 1.06), brass, 0.01, dynamic=True)
    wingnut = empty('WingNut', 'wingnut')
    cube('Pantograph anchor clamp foot', (0.3, 0.24, 0.08), (-0.55, 3.3, 1.0), cast_iron, 0.018, parent=wingnut)
    cube('Specimen clamp lower jaw', (0.22, 0.16, 0.035), (-0.55, 3.3, 1.075), brass, 0.012, parent=wingnut)
    cube('Specimen clamp upper jaw', (0.2, 0.14, 0.04), (-0.55, 3.3, 1.145), dark_joint, 0.012, parent=wingnut)
    cylinder('Wing nut collar', 0.065, 0.07, (-0.55, 3.3, 1.21), brass, 20, parent=wingnut)
    cylinder('Wing nut threaded stem', 0.024, 0.17, (-0.55, 3.3, 1.12), brass, 16, parent=wingnut)
    cube('Wing nut left ear', (0.22, 0.07, 0.045), (-0.66, 3.3, 1.29), brass, 0.018, wingnut)
    cube('Wing nut right ear', (0.22, 0.07, 0.045), (-0.44, 3.3, 1.29), brass, 0.018, wingnut)
    for x in (-0.74, -0.36):
        sphere('Wing nut ear cap', 0.032, (x, 3.3, 1.29), brass, (1.0, 0.8, 0.65), parent=wingnut)
    cube('Wing nut label card', (0.7, 0.07, 0.004), (-0.3, 3.14, 0.932), bone, parent=wingnut)
    text('Wing nut dry label', 'SPECIMEN HELD AT ONE CORNER', (-0.3, 3.14, 0.9345), 0.03, coal, rotation=(0, 0, math.pi), parent=wingnut)

    # Open pantograph: two real arms, paired pivots and an ivory follower grip.
    assembly = empty('PantographAssembly')
    follower = empty('PantographFollower', 'follower', True)
    pivot_a = (-0.55, 3.3, 1.04)
    pivot_b = (0.55, 3.3, 1.04)
    pivot_c = (-0.55, 4.04, 1.04)
    pivot_d = (0.55, 4.04, 1.04)
    linkage_plates = [
        ('Upper brass arm plate', pivot_a, pivot_d, 0.092, 1.024),
        ('Lower brass arm plate', pivot_b, pivot_c, 0.092, 1.057),
        ('Front linkage crossbar', pivot_a, pivot_b, 0.072, 1.015),
        ('Rear linkage crossbar', pivot_c, pivot_d, 0.072, 1.066),
    ]
    for name, a, b, width, height in linkage_plates:
        width *= 0.86
        plate_beam(name, a, b, width, 0.018, height, brass, assembly, 0.001)
        inlay_height = height + 0.013
        rod(name + ' brass inlay', (a[0], a[1], inlay_height), (b[0], b[1], inlay_height), 0.003, brass, assembly)
    for index, point in enumerate((pivot_a, pivot_b, pivot_c, pivot_d)):
        cylinder('Pantograph dark joint ' + str(index), 0.049, 0.066, (point[0], point[1], 1.047), dark_joint, 20, parent=assembly)
        cylinder('Pivot satin-brass bearing ' + str(index), 0.04, 0.018, (point[0], point[1], 1.086), brass, 20, parent=assembly)
        cylinder('Pivot dark thrust washer ' + str(index), 0.031, 0.009, (point[0], point[1], 1.1), cast_iron, 20, parent=assembly)
        cylinder('Pivot screw head ' + str(index), 0.018, 0.014, (point[0], point[1], 1.111), brass, 16, parent=assembly)
        cube('Pivot screw slot ' + str(index), (0.026, 0.005, 0.002), (point[0], point[1], 1.12), coal, 0.001, parent=assembly)
        for fastener_index, (dx, dy) in enumerate(((-0.052, 0), (0.052, 0), (0, -0.052), (0, 0.052))):
            cylinder(f'Bearing housing rivet {index}-{fastener_index}', 0.007, 0.006,
                     (point[0] + dx, point[1] + dy, 1.099), dark_joint, 8, parent=assembly)
    cylinder('Worn oxblood wood follower grip', 0.03, 0.13, (0.55, 4.04, 1.15), oxblood_wood, 18, direction=(0, 0, 1), parent=follower)
    cylinder('Follower dark bearing collar', 0.038, 0.03, (0.55, 4.04, 1.04), dark_joint, 20, parent=follower)
    cylinder('Black wax pencil', 0.014, 0.22, (0.55, 4.04, 0.99), coal, 12, direction=(0, 0, 1), parent=follower)
    cylinder('Brass follower nose', 0.019, 0.052, (0.55, 4.04, 0.87), brass, 16, parent=follower)
    cylinder('Pencil collet sleeve', 0.027, 0.032, (0.55, 4.04, 0.914), brass, 20, parent=follower)
    cylinder('Pencil collet shoulder', 0.026, 0.01, (0.55, 4.04, 0.937), brass, 18, parent=follower)
    for index in range(3):
        angle = math.radians(index * 120)
        x = 0.55 + math.cos(angle) * 0.027
        y = 4.04 + math.sin(angle) * 0.027
        rod('Pencil collet jaw ' + str(index), (x, y, 0.887), (x, y, 0.924), 0.0035, brass, follower)
    # The crossed arms meet at a visible bearing instead of stopping near one another.
    cylinder('Pantograph central dark joint', 0.048, 0.068, (0, 3.67, 1.08), dark_joint, 24, parent=assembly)
    cylinder('Central bearing brass race', 0.041, 0.021, (0, 3.67, 1.126), brass, 24, parent=assembly)
    cylinder('Pantograph central washer', 0.031, 0.012, (0, 3.67, 1.142), cast_iron, 20, parent=assembly)
    cylinder('Pantograph central rivet', 0.015, 0.016, (0, 3.67, 1.157), brass, 16, parent=assembly)
    for angle in range(0, 360, 60):
        a = math.radians(angle)
        sphere('Pivot knurl', 0.006, (0.55 + math.cos(a) * 0.038, 4.04 + math.sin(a) * 0.038, 1.04), brass, segments=8, rings=6, parent=assembly)

    # Captive display leaves, drawn outlines, and the shared comparison hood.
    leaves = empty('DrawingLeaves', 'leaves', True)
    cube('Left ground-glass leaf', (0.58, 0.018, 0.52), (0.77, 4.18, 1.11), glass, 0.006, leaves)
    cube('Right ground-glass leaf', (0.58, 0.018, 0.52), (-0.77, 4.18, 1.11), glass, 0.006, leaves)
    for x in (-1.07, -0.47, 0.47, 1.07):
        cube('Glass leaf brass rail', (0.018, 0.055, 0.57), (x, 4.18, 1.11), brass, 0.004, leaves)
    wax = material('Black wax line', (0.008, 0.012, 0.016), 0.74)
    guide_shapes = {
        'WaxLine_Wingnut': [(0.98, 4.05, 1.08), (0.96, 4.05, 1.2), (0.8, 4.05, 1.22), (0.76, 4.05, 1.16), (0.72, 4.05, 1.22), (0.56, 4.05, 1.2), (0.54, 4.05, 1.08), (0.98, 4.05, 1.08)],
        'WaxLine_TinA': [(0.48, 4.05, 0.99), (0.48, 4.05, 1.34), (1.06, 4.05, 1.34), (1.06, 4.05, 0.99), (0.48, 4.05, 0.99)],
        'WaxLine_TinB': [(-1.06, 4.05, 0.99), (-1.06, 4.05, 1.34), (-0.48, 4.05, 1.34), (-0.48, 4.05, 0.99), (-1.06, 4.05, 0.99)],
    }
    for name, points in guide_shapes.items():
        curve_line(name, points, wax, 0.006, leaves)

    hood = empty('ComparisonHood', 'hood', True)
    cube('Comparison ceramic hood frame', (2.4, 0.1, 0.12), (0, 5.15, 1.52), bone, 0.025, hood)
    cube('Comparison ceramic hood lintel', (0.08, 0.52, 0.62), (-1.16, 5.15, 1.2), bone, 0.018, hood)
    cube('Comparison ceramic hood lintel', (0.08, 0.52, 0.62), (1.16, 5.15, 1.2), bone, 0.018, hood)
    # An open canopy: a lettered header, a dark back panel and a lamp strip, so the tins stand
    # in a lit niche instead of behind a blank face.
    cube('Comparison ceramic hood face', (2.22, 0.035, 0.15), (0, 5.08, 1.385), bone, 0.01, hood)
    cube('Comparison hood enamel back', (2.24, 0.03, 0.6), (0, 5.385, 1.2), red, 0.008, hood, segments=1)
    rod('Comparison hood brass sight rail', (-1.12, 5.15, 1.235), (1.12, 5.15, 1.235), 0.008, brass, hood)
    cube('Comparison hood lamp strip', (1.7, 0.035, 0.02), (0, 5.14, 1.452), hood_glass, 0.006, hood, segments=1)
    for x, label in ((0.4, 'A'), (-0.4, 'B')):
        cube('Comparison hood ivory letter plate', (0.16, 0.012, 0.16), (x, 5.364, 1.26), bone, 0.006, hood, segments=1)
        text('Comparison hood letter ' + label, label, (x, 5.357, 1.26), 0.11, coal, parent=hood)
    for x in (-1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05):
        cylinder('Hood brass stud', 0.018, 0.012, (x, 5.096, 1.52), brass, 12, direction=(0, 1, 0), parent=hood)
    text('Comparison label', 'COMPARISON HOOD', (0, 5.0615, 1.385), 0.05, coal, parent=hood)

    # Two tins and deliberately ordinary, differently made contents.
    # The right-handed runtime frame turns model-local +X into visitor-left.
    # Move each complete tin assembly through its stable parent node.
    tin_a = empty('TinA', 'tin-a', True)
    tin_a.location.x = 0.8
    tin_b = empty('TinB', 'tin-b', True)
    tin_b.location.x = -0.8
    for root, x, title in ((tin_a, -0.4, 'TIN A'), (tin_b, 0.4, 'TIN B')):
        cube(title + ' enamel body', (0.3, 0.2, 0.12), (x, 5.15, 0.98), bone, 0.03, root, segments=3)
        cube(title + ' rolled rim', (0.314, 0.214, 0.012), (x, 5.15, 1.043), brass, 0.005, root, segments=1)
        cube(title + ' oxblood band', (0.31, 0.205, 0.025), (x, 5.15, 1.025), red, 0.008, root)
        cube(('TinA_Lid' if title == 'TIN A' else 'TinB_Lid'), (0.31, 0.205, 0.025), (x, 5.15, 1.06), brass, 0.009, root)
        text(title + ' lid label', title, (x, 5.049, 0.972), 0.034, coal, parent=root)
    # Boat hull, folded mast and a two-screw brass hinge.
    # The contents rest on the tins' rims, under the closed lids, and show only with the lids open.
    boat = empty('WoodenBoat', dynamic=True)
    boat.parent = tin_a
    cube('Wooden boat hull', (0.18, 0.06, 0.05), (-0.4, 5.15, 1.074), boat_wood, 0.02, boat)
    cube('Boat bow', (0.05, 0.05, 0.05), (-0.49, 5.15, 1.074), boat_wood, 0.012, boat, rotation_z=45)
    cube('Boat deck plank', (0.15, 0.036, 0.006), (-0.39, 5.15, 1.101), end_grain, parent=boat)
    cube('Boat stern board', (0.012, 0.062, 0.058), (-0.306, 5.15, 1.078), oak, 0.004, boat, segments=1)
    mast = empty('BoatMast', dynamic=True)
    mast.parent = boat
    rod('Folded mast', (-0.4, 5.15, 1.125), (-0.4, 5.28, 1.125), 0.009, oak, mast)
    rod('Raised mast', (-0.4, 5.15, 1.125), (-0.4, 5.15, 1.255), 0.009, oak, mast)
    cylinder('Brass mast hinge', 0.014, 0.024, (-0.4, 5.15, 1.115), brass, 12, parent=mast)
    for z in (1.105, 1.125):
        sphere('Hinge screw', 0.004, (-0.4, 5.123, z), brass, segments=8, rings=6, parent=mast)
    # Bowl and folded cotton surround. The bowl's inner glaze and the cloth's lifted edge belong
    # to their own nodes, so each hides and moves with the piece the runtime poses. An adopted
    # part is placed in world coordinates: Tin B's node already sits at x = -0.8.
    bowl = sphere('Blue ceramic bowl', 0.09, (0.4, 5.15, 1.097), bowl_glaze, (1.0, 0.55, 1.0), segments=20, rings=12, parent=tin_b)
    adopt(cylinder('Bowl rim', 0.068, 0.006, (-0.4, 5.15, 1.145), bowl_inner, 24), bowl)
    cotton = cube('Folded cotton cloth', (0.24, 0.18, 0.03), (0.4, 5.15, 1.064), cloth, 0.012, tin_b)
    adopt(cube('Liftable cloth edge', (0.08, 0.18, 0.03), (-0.31, 5.15, 1.082), cloth, 0.012), cotton)

    # Rest, eraser sled and an ordinary service drawer with the fourth contour.
    rest = empty('PencilRest', 'rest', True)
    cube('Ivory pencil rest', (0.15, 0.08, 0.045), (0.8, 3.2, 0.94), bone, 0.015, rest)
    cube('Ivory rest notch', (0.07, 0.04, 0.04), (0.8, 3.2, 0.985), bone, 0.014, rest)
    eraser = empty('EraserSled', 'eraser', True)
    cube('Oak eraser sled', (0.19, 0.1, 0.045), (-1.1, 3.8, 0.94), oak, 0.016, eraser)
    cube('Felt eraser face', (0.16, 0.08, 0.018), (-1.1, 3.8, 0.91), felt, 0.009, eraser)
    # The service drawer runs in the bench's open bay, its front flush under the top's nosing.
    # It slides 0.34 m toward the visitor; its tray then clears the top and shows what it holds.
    drawer = empty('ServiceDrawer', 'drawer', True)
    cube('Service drawer oxblood front', (0.46, 0.03, 0.26), (-1.2, 2.945, 0.7), red, 0.01, drawer)
    cube('Service drawer brass pull', (0.12, 0.035, 0.035), (-1.2, 2.915, 0.7), brass, 0.012, drawer)
    cube('Service drawer brass label frame', (0.16, 0.008, 0.05), (-1.2, 2.927, 0.78), brass, 0.003, drawer, segments=1)
    cube('Service drawer paper label', (0.14, 0.009, 0.034), (-1.2, 2.9265, 0.78), paper, parent=drawer)
    cube('Service drawer oak tray', (0.42, 0.42, 0.012), (-1.2, 3.17, 0.819), oak, parent=drawer)
    cube('Service drawer felt', (0.4, 0.4, 0.004), (-1.2, 3.17, 0.827), felt, parent=drawer)
    for x in (-1.416, -0.984):
        cube('Service drawer oak side', (0.012, 0.42, 0.24), (x, 3.17, 0.7), oak, parent=drawer)
    cube('Service drawer oak back', (0.42, 0.012, 0.24), (-1.2, 3.38, 0.7), oak, parent=drawer)
    record_parts = [cube('Trial record sheet', (0.17, 0.125, 0.003), (-1.31, 3.075, 0.8305), bone, parent=drawer)]
    for row in range(5):
        record_parts.append(cube('Trial record typed line', (0.13 if row else 0.08, 0.006, 0.0008), (-1.31 if row else -1.335, 3.045 + row * 0.014, 0.8325), coal, parent=drawer))
    record_parts.append(cube('Trial record brass clip', (0.06, 0.03, 0.012), (-1.31, 3.132, 0.836), brass, 0.004, drawer, segments=1))
    # A tap on the record selects the record, not the drawer that carries it.
    for part in record_parts:
        part['fitting'] = 'trial-record'
    cube('Service guide track', (0.1, 0.15, 0.008), (-1.14, 3.04, 0.833), glass, 0.003, drawer, segments=1)
    cylinder('Spare brass socket', 0.022, 0.02, (-1.045, 3.055, 0.839), brass, 16, parent=drawer)
    cylinder('Spare socket bore', 0.011, 0.004, (-1.045, 3.055, 0.8495), coal, 12, parent=drawer)
    rod('Spare steel pin', (-1.075, 3.13, 0.834), (-1.015, 3.13, 0.834), 0.005, cast_iron, drawer)
    for x in (-1.435, -0.965):
        cube('Service drawer oak runner', (0.02, 0.6, 0.04), (x, 3.25, 0.6), oak)
    # The shoe is authored where the open drawer shows it; the runtime shows it only then.
    shoe = empty('GuideShoe', dynamic=True)
    cube('Removable brass guide shoe', (0.07, 0.11, 0.035), (-1.14, 2.7, 0.8545), brass, 0.012, shoe)
    for x in (-1.16, -1.12):
        cylinder('Guide shoe screw', 0.006, 0.004, (x, 2.7, 0.873), brass, 8, parent=shoe)
    curve_line('WaxLine_Service', [(-1.19, 2.63, 0.8385), (-1.19, 2.77, 0.8385), (-1.09, 2.77, 0.8385), (-1.09, 2.63, 0.8385), (-1.19, 2.63, 0.8385)], wax, 0.0025, shoe)

    # The rear wall: a bracketed shelf with parts boxes, the instrument board and the portrait.
    cube('Rear oak shelf', (2.3, 0.28, 0.045), (0, 7.3, 1.2), oak, 0.012)
    cube('Rear red enamel shelf apron', (2.2, 0.02, 0.07), (0, 7.17, 1.165), red, 0.008, segments=1)
    for x in (-1.0, 0, 1.0):
        cube('Rear shelf brass bracket', (0.03, 0.24, 0.2), (x, 7.31, 1.08), brass, 0.01, segments=1)
    for x in (-0.95, -0.68, 0.68, 0.95):
        cube('Rear workshop box', (0.22, 0.18, 0.2), (x, 7.31, 1.3225), oak, 0.012, segments=1)
        text('Box stencilled label', 'PARTS', (x, 7.2185, 1.33), 0.03, paper)
    cube('Instrument board enamel', (1.5, 0.02, 0.34), (0, 7.43, 1.74), red, 0.01, segments=1)
    text('Machine inventory', 'INSTRUMENTS / 01–03', (0, 7.4185, 1.79), 0.065, paper)
    text('Rear label', 'DRAWN TO A FIXED SCALE', (0, 7.4185, 1.67), 0.035, paper)
    cube('Portrait caption enamel mount', (1.12, 0.03, 0.14), (0, 7.425, 2.12), red, 0.012)
    text('Wing nut portrait caption', 'PORTRAIT OF A FASTENER', (0, 7.4085, 2.12), 0.044, paper)
    cube('Portrait oak frame', (0.86, 0.035, 0.62), (0, 7.4225, 2.62), oak, 0.012, segments=1)
    cube('Portrait drafting card', (0.76, 0.012, 0.52), (0, 7.402, 2.62), drafting_card)
    curve_line('Portrait wing nut outline', [
        (0.25, 7.394, 2.5), (0.22, 7.394, 2.68), (0.05, 7.394, 2.72), (0, 7.394, 2.63), (-0.05, 7.394, 2.72),
        (-0.22, 7.394, 2.68), (-0.25, 7.394, 2.5), (0.25, 7.394, 2.5)], coal, 0.006)

    # Drafting boards hang above the plan chests on both side walls.
    side_boards = ((-1, 1.65, 2.6, 1.38, 0.96), (-1, 4.65, 2.56, 0.96, 0.86),
                   (1, 1.85, 2.6, 1.38, 0.96), (1, 5.0, 2.56, 0.94, 0.86))
    for side, depth, height, width, board_height in side_boards:
        face = side * 3.155
        line_x = side * 3.15
        cube('Side wall drafting board frame', (0.075, width, board_height), (side * 3.2, depth, height), oak, 0.014, segments=1)
        cube('Side wall drafting card', (0.02, width - 0.12, board_height - 0.12), (side * 3.165, depth, height), drafting_card)
        for edge_depth in (depth - width * 0.43, depth + width * 0.43):
            cube('Drafting board brass edge', (0.014, 0.014, board_height - 0.2), (face, edge_depth, height), brass)
        for edge_height in (height - board_height * 0.43, height + board_height * 0.43):
            cube('Drafting board brass edge', (0.014, width - 0.12, 0.014), (face, depth, edge_height), brass)
        orbit = [(line_x, depth + width * 0.17 * math.cos(index * math.pi / 8), height + board_height * 0.18 * math.sin(index * math.pi / 8))
                 for index in range(17)]
        curve_line('Drafting board pivot study', orbit, coal, 0.005)
        curve_line('Drafting board linkage study', [
            (line_x, depth - width * 0.31, height - board_height * 0.23),
            (line_x, depth - width * 0.12, height + board_height * 0.11),
            (line_x, depth + width * 0.21, height + board_height * 0.24),
            (line_x, depth + width * 0.34, height - board_height * 0.18),
        ], red_repair, 0.008)
        for index in range(7):
            tick_depth = depth - width * 0.32 + index * width * 0.107
            curve_line('Drafting board calibration tick', [
                (line_x, tick_depth, height - board_height * 0.32),
                (line_x, tick_depth, height - board_height * (0.25 if index % 2 == 0 else 0.28)),
            ], dark_joint, 0.003)

    # The task lamp hangs from the centre beam over the bench: the room's one warm pool.
    lamp_x, lamp_y = 0.0, 3.75
    cylinder('Task lamp ceiling rose', 0.06, 0.03, (lamp_x, lamp_y, 3.185), brass, 20)
    cylinder('Task lamp brass stem', 0.011, 0.36, (lamp_x, lamp_y, 3.0), brass, 12)
    cylinder('Task lamp brass collar', 0.05, 0.05, (lamp_x, lamp_y, 2.815), brass, 20)
    cylinder('Oxblood shaded task-lamp canopy', 0.3, 0.19, (lamp_x, lamp_y, 2.705), red, 36, top_radius=0.06)
    cylinder('Task lamp brass rim', 0.305, 0.014, (lamp_x, lamp_y, 2.607), brass, 36)
    cylinder('Ivory ceramic lamp diffuser', 0.27, 0.02, (lamp_x, lamp_y, 2.612), lamp_diffuser, 32)
    cube('Wall air grille', (0.42, 0.025, 0.22), (-2.2, 7.4275, 2.75), oak, 0.01, segments=1)
    for z in (2.68, 2.73, 2.78, 2.83):
        cube('Air grille slot', (0.34, 0.012, 0.012), (-2.2, 7.412, z), brass)
    # Static, soft-edged air shape: pale, open, and still; no autonomous scene motion.
    plume = empty('WarmWhiteGreySmoke')
    curve_line('Still warm white-grey air', [(-2.2, 7.36, 2.7), (-2.18, 7.35, 2.77), (-2.14, 7.34, 2.84), (-2.1, 7.33, 2.92), (-2.08, 7.32, 3.0), (-2.1, 7.31, 3.08), (-2.14, 7.3, 3.16), (-2.16, 7.29, 3.24)], haze, 0.026, plume)
    curve_line('Still warm white-grey air upper wisp', [(-2.14, 7.3, 2.9), (-2.11, 7.28, 2.98), (-2.12, 7.27, 3.06), (-2.16, 7.26, 3.13)], haze, 0.014, plume)

    # Provenance plate is the only machine-maker credit in the artwork (AGENTS.md #11, Commons provenance).
    # It lies flat on the west wall above the dado cap, lettering just proud of its face.
    plate = empty('ProvenancePlate', 'provenance')
    cube('Provenance enamel plate', (0.02, 0.4, 0.2), (-3.23, 1.55, 1.19), red, 0.008, plate, segments=1)
    text('Provenance mark', 'MACHINE-MADE', (-3.2185, 1.55, 1.25), 0.024, bone, rotation=(math.pi / 2, 0, math.pi / 2), parent=plate)
    text('Provenance credit', 'CODEX / OPENAI', (-3.2185, 1.55, 1.19), 0.02, bone, rotation=(math.pi / 2, 0, math.pi / 2), parent=plate)
    text('Provenance fiction line', 'A FICTIONAL MECHANICAL INSTALLATION', (-3.2185, 1.55, 1.13), 0.012, bone, rotation=(math.pi / 2, 0, math.pi / 2), parent=plate)

    # Ivory action tabs lie on the bench's front edge; their lettering reads from the visitor's side.
    for x, z, label in ((-0.95, 3.02, 'WING NUT'), (0.45, 3.02, 'TIN A'), (-0.45, 3.02, 'TIN B')):
        cube('Ivory action tab', (0.28 if label == 'WING NUT' else 0.19, 0.075, 0.03), (x, z, 0.945), bone, 0.01)
        text('Action tab lettering', label, (x, z, 0.9605), 0.025, coal, rotation=(0, 0, math.pi))

    unwrap()
    join_static()
    bpy.ops.object.select_all(action='SELECT')
    bpy.context.view_layer.objects.active = bpy.context.selected_objects[0]
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(output),
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_extras=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
        use_selection=False,
    )
    print('ROOM_SOURCE', os.path.abspath(output), flush=True)
    report_frames()
    print('ROOM_OBJECTS', len([o for o in scene.objects if o.type == 'MESH']), flush=True)


args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if not args:
    raise RuntimeError('Usage: build.py -- <source.glb>')
os.makedirs(os.path.dirname(os.path.abspath(args[0])), exist_ok=True)
build(args[0])
