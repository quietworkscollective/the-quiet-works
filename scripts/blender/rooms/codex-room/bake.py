"""Bake Codex Room direct and indirect static diffuse lighting.

Usage in the room runner: blender -b --python bake.py -- <capture-directory>.
The directory contains source.glb and source.json from the bake workbench. Moving fitting meshes
arrive as occluders and are hidden from this permanent bake. Their pose atlas stays a separate pass.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
RIG_PATH = ROOT / "apps/web/src/chambers/codex-room/rig.json"
# Irradiance above this already displays as white on any surface in the room (albedo / pi * 8 at
# exposure 1), so the 8-bit atlases spend their range below it.
ENCODE_CEILING = 8.0
sys.path.insert(0, str(ROOT / "scripts/bake"))
from denoise import denoise  # noqa: E402
from encode import encode  # noqa: E402
from seams import mark_seams  # noqa: E402
from uv import charts, metric_projection  # noqa: E402


def blender_point(value):
    return Vector((value[0], -value[2], value[1]))


# The practicals' colours and lamp size in the approved review frames (build.py add_lights).
SPOT_COLOUR = (1.0, 0.78, 0.56)
AREA_COLOUR = (1.0, 0.86, 0.68)
SPOT_SOFT_SIZE = 0.12


def add_lights(scene, recipe):
    for source in recipe["sources"]:
        kind = "SPOT" if source["type"] == "spot" else "AREA"
        data = bpy.data.lights.new(source["id"], kind)
        data.energy = source["power"]
        data.color = SPOT_COLOUR if kind == "SPOT" else AREA_COLOUR
        data.use_shadow = True
        if kind == "SPOT":
            data.spot_size = math.radians(source["angleDegrees"])
            data.spot_blend = source.get("softness", 0.9)
            data.shadow_soft_size = SPOT_SOFT_SIZE
        else:
            data.shape = "RECTANGLE"
            data.size = source["sizeMeters"][0]
            data.size_y = source["sizeMeters"][1]
            data.shadow_soft_size = min(data.size, data.size_y) * 0.5
            # A hooded strip throws a bounded beam; an unhooded one lights the wall and bench around it.
            if source.get("spreadDegrees"):
                data.spread = math.radians(source["spreadDegrees"])
        if source.get("distance", 0) > 0:
            data.use_custom_distance = True
            data.cutoff_distance = source["distance"]
        obj = bpy.data.objects.new(source["id"], data)
        scene.collection.objects.link(obj)
        obj.location = blender_point(source["position"])
        direction = blender_point(source["target"]) - obj.location
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def receivers_and_occluders(scene, captured: bool):
    receivers, occluders = [], []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        role = obj.get("bakeRole", "static")
        if role == "occluder" or role == "dynamic":
            obj.hide_render = True
            occluders.append(obj)
        else:
            receivers.append(obj)
    if not receivers:
        raise RuntimeError("Codex Room capture has no static diffuse receivers")
    if not captured and occluders:
        print(f"CODEX_ROOM_STATIC_EXCLUDED {len(occluders)} moving meshes", flush=True)
    return receivers, occluders


# Relative texel density by material: visitors read the bench fittings from under half a metre, while
# the shell is large, distant and dark.
CHART_WEIGHT = (("architecture", 80), ("dark window glass", 80), ("bench", 256))
CLOSE_WEIGHT = 512
MINIMUM_DENSITY = 32


def pack_by_importance(receivers, width, height):
    """Fill the atlas, sharing its texels by how closely each surface is seen."""
    weights = {}
    for obj in receivers:
        name = " ".join(slot.material.name.lower() for slot in obj.material_slots)
        weights[obj.name] = next((weight for key, weight in CHART_WEIGHT if key in name), CLOSE_WEIGHT)
    weighted = [(uvs, loops, region, weights[obj.name], density, area, obj)
                for uvs, loops, region, _target, density, area, obj in charts(receivers, width, height, "codex-room")]
    metric_projection(weighted, width, height)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=8 / min(width, height), margin_method="ADD", scale=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    report, used = {}, 0.0
    for _uvs, _loops, _region, _target, density, area, obj in charts(receivers, width, height, "codex-room"):
        entry = report.setdefault(str(weights[obj.name]), {"min": density, "max": density, "area": 0.0})
        entry["min"] = min(entry["min"], density)
        entry["max"] = max(entry["max"], density)
        entry["area"] += area
        used += area * density * density
    print(f"CODEX_ROOM_DENSITY used={used / (width * height):.3f} {report}", flush=True)
    if min(entry["min"] for entry in report.values()) < MINIMUM_DENSITY * 0.99:
        raise RuntimeError(f"Codex Room lightmap density below {MINIMUM_DENSITY} texels/m: {report}")
    return report


def prepare_receivers(receivers, image):
    for obj in receivers:
        if not obj.data.uv_layers:
            obj.data.uv_layers.new(name="UV0")
        # The runtime reads the lightmap from the second coordinate set. Any other set captured after
        # the first would take that place on export and scatter the light over the wrong surfaces.
        while len(obj.data.uv_layers) > 1:
            obj.data.uv_layers.remove(obj.data.uv_layers[-1])
        lightmap = obj.data.uv_layers.new(name="Lightmap", do_init=False)
        obj.data.uv_layers.active = lightmap
        obj["atlas"] = 0
        for slot in obj.material_slots:
            material = slot.material.copy()
            slot.material = material
            material.use_nodes = True
            target = material.node_tree.nodes.new("ShaderNodeTexImage")
            target.image = image
            target.select = True
            material.node_tree.nodes.active = target

    bpy.ops.object.select_all(action="DESELECT")
    for obj in receivers:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = receivers[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.000001)
    mark_seams(receivers)
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.008)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    density = pack_by_importance(receivers, 2048, 2048)
    for obj in receivers:
        if [layer.name for layer in obj.data.uv_layers][1:] != ["Lightmap"]:
            raise RuntimeError(f"{obj.name} lightmap is not its second coordinate set")
    return density


# glTF is Y-up and Blender Z-up: the importer maps (x, y, z) to (x, -z, y).
THREE_TO_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
MOVING_ORDER = ("indexBoard", "registerCover", "leaf1974", "leaf1972", "leaf1976", "duplicateCard", "clothGuard")


def three_matrix(values):
    """A three.js Matrix4.toArray() (column-major) as a mathutils Matrix."""
    return Matrix([values[0:4], values[4:8], values[8:12], values[12:16]]).transposed()


def moving_chart(local_points):
    lo = [min(point[axis] for point in local_points) for axis in range(3)]
    hi = [max(point[axis] for point in local_points) for axis in range(3)]
    extent = [hi[axis] - lo[axis] for axis in range(3)]
    u, v, normal = sorted(range(3), key=lambda axis: -extent[axis])
    if extent[v] <= 0:
        raise RuntimeError("Moving mesh chart is degenerate")
    return (u, v, normal), lo, extent


def surface_layers(objs, local, rotation, normal_axis, depth=0.004):
    """Sort a node's faces into the outer surface and surfaces that may lie under it.

    Layered parts put several faces on the same chart texels. A face whose outward ray meets the
    underside of another layer is buried, and a face edge-on to the chart only grazes it: neither
    is returned. A lining or print facing the same way may cover all of the face below it or only
    part, which a single ray cannot tell, so the lower face is returned separately as covered.
    """
    vertices, polygons, faces = [], [], []
    for obj in objs:
        base = len(vertices)
        vertices.extend(local[obj])
        for polygon in obj.data.polygons:
            polygons.append([base + index for index in polygon.vertices])
            faces.append((obj.name, polygon.index, (rotation @ polygon.normal).normalized()))
    tree = BVHTree.FromPolygons(vertices, polygons)
    outer, covered = set(), set()
    for (name, index, normal), corners in zip(faces, polygons):
        if abs(normal[normal_axis]) < 0.5:
            continue
        centre = sum((vertices[corner] for corner in corners), Vector()) / len(corners)
        _location, hit_normal, _index, _distance = tree.ray_cast(centre + normal * 1e-5, normal, depth)
        if hit_normal is None:
            outer.add((name, index))
        elif hit_normal.dot(normal) > 0:
            covered.add((name, index))
    return outer, covered


def add_guard_reflections(scene, recipe, objs, local, placement):
    """The rig's two reflections onto the lifted guard's note, placed as build.py's review frames do."""
    note = [point for obj in objs for point in local[obj]]
    low = min(point.y for point in note)
    face = [point for point in note if point.y < low + 0.00005]
    centre = placement @ (sum(face, Vector()) / len(face))
    normal = (placement.to_3x3() @ Vector((0.0, -1.0, 0.0))).normalized()
    front, bench = recipe["clothGuardReflectionEnergy"]
    created = []
    for energy, position in ((front, centre + normal * 0.110),
                             (bench, centre + normal * 0.140 - Vector((0.0, 0.0, 0.040)))):
        data = bpy.data.lights.new("Codex guard reflection", "AREA")
        data.shape = "RECTANGLE"
        data.energy = float(energy)
        data.color = (1.0, 0.88, 0.72)
        data.size = 0.090
        data.size_y = 0.024
        data.use_custom_distance = True
        data.cutoff_distance = 0.280
        light = bpy.data.objects.new(data.name, data)
        scene.collection.objects.link(light)
        light.location = position
        light.rotation_euler = (centre - position).to_track_quat("-Z", "Y").to_euler()
        created.append(light)
    return created


def smooth_charts(radiance, passes):
    """Average away sampling noise inside the charts without drawing in the black between them."""
    def box(values):
        padded = np.pad(values, ((1, 1), (1, 1), (0, 0)), mode="edge")
        height, width = values.shape[:2]
        return sum(padded[row:row + height, column:column + width] for row in range(3) for column in range(3)) / 9
    lit = (radiance.max(axis=2, keepdims=True) > 1e-6).astype(np.float32)
    values, weight = radiance * lit, lit
    for _ in range(passes):
        values, weight = box(values), box(weight)
    return np.where(lit > 0, values / np.maximum(weight, 1e-6), 0.0)


def bake_moving(scene, rig, poses, directory):
    """Bake each moving node at each pose sample into its own cell of the moving atlas.

    The chart is a planar projection in the node's own frame, front faces in the left half of the
    cell and reverse faces in the right half, so the runtime can rebuild the same coordinates from
    mesh positions. Every other moving mesh stays hidden while a node is baked.
    """
    recipe = rig["lighting"]["movingAtlas"]
    width, height = recipe["size"]
    cell_width, cell_height = recipe["cellSize"]
    padding = 4
    columns = width // cell_width
    groups = {}
    for obj in scene.objects:
        if obj.type == "MESH" and obj.get("bakeNode") in poses:
            groups.setdefault(obj["bakeNode"], []).append(obj)
    image = bpy.data.images.new("Codex Room moving irradiance", width, height, alpha=False, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    under = bpy.data.images.new("Codex Room moving covered layers", width, height, alpha=False, float_buffer=True)
    under.colorspace_settings.name = "Non-Color"
    targets = []
    cleared = set()
    to_blender = THREE_TO_BLENDER
    to_three = THREE_TO_BLENDER.inverted()
    for objs in groups.values():
        for obj in objs:
            for slot in obj.material_slots:
                material = slot.material.copy()
                slot.material = material
                material.use_nodes = True
                target = material.node_tree.nodes.new("ShaderNodeTexImage")
                target.image = image
                target.select = True
                material.node_tree.nodes.active = target
                targets.append(target)
            layer = obj.data.uv_layers.new(name="Moving", do_init=False)
            obj.data.uv_layers.active = layer
    # The turn-limit edge lights pick out furniture from centimetres away. On a page passing beside
    # them they burn a round spot no lamp in the room could make, so they skip the moving parts.
    grazing = [light for light in scene.objects if light.type == "LIGHT" and light.name.startswith("turn-edge-")]
    for light in grazing:
        light.hide_render = True
    nodes = {}
    cell = 0
    for name in MOVING_ORDER:
        objs = groups.get(name)
        if not objs:
            continue
        capture_inverse = three_matrix(poses[name]["capture"]).inverted()
        local = {obj: [capture_inverse @ (to_three @ vertex.co) for vertex in obj.data.vertices] for obj in objs}
        axes, lo, extent = moving_chart([point for points in local.values() for point in points])
        u_axis, v_axis, normal_axis = axes
        rotation = capture_inverse.to_3x3() @ to_three.to_3x3()
        layers = surface_layers(objs, local, rotation, normal_axis)
        samples = []
        for sample in poses[name]["samples"]:
            if cell >= recipe["capacity"]:
                raise RuntimeError("Moving atlas capacity exceeded")
            column, row = cell % columns, cell // columns
            cell += 1
            for obj in objs:
                obj.matrix_world = to_blender @ three_matrix(sample["matrix"]) @ capture_inverse @ to_three
                obj.hide_render = False
            bpy.ops.object.select_all(action="DESELECT")
            for obj in objs:
                obj.select_set(True)
            bpy.context.view_layer.objects.active = objs[0]
            # The reflections exist only at the lifted stop; the runtime eases them in from the last sample.
            reflections = []
            if name == "clothGuard" and sample["amount"] == max(entry["amount"] for entry in poses[name]["samples"]):
                placement = to_blender @ three_matrix(sample["matrix"])
                reflections = add_guard_reflections(scene, recipe, objs, local, placement)
            for destination, baked in zip((image, under), layers):
                if not baked:
                    continue
                for obj in objs:
                    layer = obj.data.uv_layers["Moving"]
                    for polygon in obj.data.polygons:
                        side = 0 if (rotation @ polygon.normal)[normal_axis] >= 0 else 1
                        for loop_index in polygon.loop_indices:
                            if (obj.name, polygon.index) not in baked:
                                # A zero-area chart writes no texels.
                                layer.data[loop_index].uv = (0.0, 0.0)
                                continue
                            point = local[obj][obj.data.loops[loop_index].vertex_index]
                            u = (point[u_axis] - lo[u_axis]) / extent[u_axis]
                            v = (point[v_axis] - lo[v_axis]) / extent[v_axis]
                            x = column * cell_width + side * cell_width / 2 + padding + u * (cell_width / 2 - 2 * padding)
                            y = row * cell_height + padding + v * (cell_height - 2 * padding)
                            # Rows are counted from the top of the image, the runtime's unflipped texture.
                            layer.data[loop_index].uv = (x / width, 1 - y / height)
                for target in targets:
                    target.image = destination
                bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"},
                                    use_clear=destination.name not in cleared, margin=2)
                cleared.add(destination.name)
            for light in reflections:
                bpy.data.objects.remove(light, do_unlink=True)
            for obj in objs:
                obj.hide_render = True
                obj.matrix_world = Matrix.Identity(4)
            samples.append({"amount": sample["amount"], "cell": [column, row]})
        nodes[name] = {"axes": list(axes), "min": list(lo), "extent": list(extent), "samples": samples}
        print(f"CODEX_ROOM_MOVING {name} meshes={len(objs)} samples={len(samples)} axes={axes} outer={len(layers[0])} covered={len(layers[1])}", flush=True)
    if not nodes:
        return None
    # A covered surface is darker than the layer lying on it, so the brighter value is the visible one.
    if under.name in cleared:
        pixels = [np.empty(width * height * 4, dtype=np.float32) for _ in range(2)]
        image.pixels.foreach_get(pixels[0])
        under.pixels.foreach_get(pixels[1])
        image.pixels.foreach_set(np.maximum(*pixels))
        image.update()
    radiance = np.maximum(0.0, denoise(image)[..., :3] * math.pi)
    radiance = smooth_charts(radiance, 2)
    np.save(directory / "codex-room-moving-radiance.npy", radiance.astype(np.float32))
    scale = encode(np.minimum(radiance, ENCODE_CEILING), str(directory / "codex-room-1.png"))
    print(f"CODEX_ROOM_MOVING_ATLAS max={float(radiance.max()):.4f}", flush=True)
    atlas = {"file": "codex-room-1.webp", "width": width, "height": height, "scale": scale,
             "encoding": "srgb-scale", "bytes": 0, "density": cell}
    meta = {"atlas": 1, "size": [width, height], "cellSize": [cell_width, cell_height],
            "padding": padding, "nodes": nodes}
    return atlas, meta


def main():
    if bpy.app.version[:3] != (5, 2, 2):
        raise RuntimeError(f"Codex Room bake requires Blender 5.2.2 LTS, found {bpy.app.version_string}")
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(args) != 1:
        raise SystemExit("Usage: blender -b --factory-startup --python bake.py -- <capture-directory>")
    directory = Path(args[0]).resolve()
    source_path = directory / "source.glb"
    source_manifest_path = directory / "source.json"
    if not source_path.is_file():
        raise FileNotFoundError(f"Missing Codex Room capture: {source_path}")
    rig = json.loads(RIG_PATH.read_text(encoding="utf-8"))
    captured = source_manifest_path.is_file()
    source_manifest = json.loads(source_manifest_path.read_text(encoding="utf-8")) if captured else None

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source_path), merge_vertices=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.seed = 1706
    scene.cycles.use_denoising = True
    scene.cycles.diffuse_bounces = 4
    scene.cycles.max_bounces = 6
    scene.cycles.device = "CPU"
    scene.render.bake.margin = 8
    scene.render.bake.use_clear = True
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    scene.world = scene.world or bpy.data.worlds.new("Codex Room black bake world")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (1, 1, 1, 1)
    background.inputs["Strength"].default_value = rig["lighting"]["environmentIntensity"]

    receivers, occluders = receivers_and_occluders(scene, captured)
    add_lights(scene, rig["lighting"])
    image = bpy.data.images.new("Codex Room static irradiance", 2048, 2048, alpha=False, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    density = prepare_receivers(receivers, image)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in receivers:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = receivers[0]
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, use_clear=True, margin=8)
    radiance = np.maximum(0.0, denoise(image)[..., :3] * math.pi)
    height, width = radiance.shape[:2]
    for _ in range(3):
        padded = np.pad(radiance, ((1, 1), (1, 1), (0, 0)), mode="edge")
        radiance = sum(padded[row:row + height, column:column + width] for row in range(3) for column in range(3)) / 9
    atlas_png = directory / "codex-room-0.png"
    np.save(directory / "codex-room-radiance.npy", radiance.astype(np.float32))
    scale = encode(np.minimum(radiance, ENCODE_CEILING), str(atlas_png))
    print(f"CODEX_ROOM_ATLAS max={float(radiance.max()):.4f} clipped={float((radiance.max(axis=2) > ENCODE_CEILING).mean()):.5f}", flush=True)
    moving = None
    if captured and source_manifest.get("movingPoses"):
        moving = bake_moving(scene, rig, source_manifest["movingPoses"], directory)

    # The workbench capture is the source of static mesh identities and the runtime light set.
    # A direct source build still writes the measured atlas and a small provenance manifest.
    manifest = dict(source_manifest or {})
    manifest.pop("movingPoses", None)
    if captured:
        manifest["atlases"] = [{
            "file": "codex-room-0.webp", "width": 2048, "height": 2048,
            "scale": scale, "encoding": "srgb-scale", "bytes": 0, "density": density,
        }]
        if moving:
            atlas, meta = moving
            manifest["atlases"].append(atlas)
            manifest["moving"] = meta
    else:
        manifest = {
            "version": 1,
            "space": "codex-room",
            "sourceHash": hashlib.sha256(source_path.read_bytes()).hexdigest(),
            "runtimeLights": [],
            "atlas": {"file": "codex-room-0.png", "width": 2048, "height": 2048,
                      "scale": scale, "encoding": "srgb-scale", "density": density},
            "excludedMovingMeshes": len(occluders),
            "poseSamples": rig["lighting"]["poseSamples"],
            "contactMasks": rig["lighting"]["contactMasks"],
        }
    manifest_path = directory / ("manifest.json" if captured else "codex-room-bake.json")
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    if captured:
        # The runtime keeps each mesh's own material, and refuses baked geometry that carries images.
        neutral = bpy.data.materials.new("codex_room_runtime_rebind")
        for obj in receivers:
            obj.data.materials.clear()
            obj.data.materials.append(neutral)
            obj.data.uv_layers.active_index = 0
        bpy.ops.object.select_all(action="DESELECT")
        for obj in receivers:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = receivers[0]
        bpy.ops.export_scene.gltf(
            filepath=str(directory / "baked.glb"), export_format="GLB", use_selection=True,
            export_extras=True, export_texcoords=True, export_normals=True, export_materials="EXPORT",
        )
        exported = (directory / "baked.glb").read_bytes()
        document = json.loads(exported[20:20 + int.from_bytes(exported[12:16], "little")])
        if document.get("images"):
            raise RuntimeError("Codex Room baked geometry must not embed images")
        print(f"CODEX_ROOM_BAKE_RECEIVERS {len(receivers)} scale={scale:.6f} triangles={sum(len(poly.vertices) - 2 for obj in receivers for poly in obj.data.polygons)}", flush=True)
    else:
        print(f"CODEX_ROOM_STATIC_ATLAS {atlas_png.stat().st_size} bytes scale={scale:.6f} receivers={len(receivers)}", flush=True)


if __name__ == "__main__":
    main()
