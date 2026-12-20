"""Bake Apartment static indirect receivers. Usage: blender -b --python bake.py -- <capture-dir>."""
import bpy
import bmesh
import json
import math
import os
import sys
from mathutils import Vector


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if os.environ.get('TQW_BAKE_HELPERS_DIR'):
    sys.path.insert(0, os.environ['TQW_BAKE_HELPERS_DIR'])
else:
    sys.path.insert(0, os.path.abspath(os.path.join(SCRIPT_DIR, '../../../bake')))
from denoise import denoise
from uv import allocate
from seams import mark_seams
from encode import encode


if bpy.app.version[:3] != (5, 2, 2):
    raise RuntimeError('Apartment bake requires Blender 5.2.2 LTS')
arguments = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(arguments) != 1:
    raise SystemExit('Usage: blender -b --factory-startup --python bake.py -- <capture-dir>')
directory = os.path.abspath(arguments[0])
with open(os.path.join(directory, 'source.json'), 'r', encoding='utf-8') as handle:
    manifest = json.load(handle)
if manifest.get('space') != 'apartment':
    raise RuntimeError('Apartment bake received a different space manifest')
with open(os.path.join(SCRIPT_DIR, '../../../../apps/web/src/chambers/apartment/rig.json'), 'r', encoding='utf-8') as handle:
    rig = json.load(handle)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.gltf(filepath=os.path.join(directory, 'source.glb'), merge_vertices=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 64
scene.cycles.seed = 17
scene.cycles.use_denoising = True
scene.cycles.diffuse_bounces = 4
scene.cycles.max_bounces = 6
preferences = bpy.context.preferences.addons['cycles'].preferences
preferences.compute_device_type = 'METAL'
preferences.get_devices()
for device in preferences.devices:
    device.use = device.type == 'METAL'
if not any(device.use for device in preferences.devices):
    raise RuntimeError('Metal GPU unavailable')
scene.cycles.device = os.environ.get('BAKE_DEVICE', 'CPU')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0
receivers = [obj for obj in scene.objects if obj.type == 'MESH' and obj.get('bakeRole') == 'receiver']
if not receivers:
    raise RuntimeError('Apartment capture has no static bake receivers')


def blender_point(values):
    """Convert a glTF Y-up point back to Blender's Z-up coordinates once."""
    return Vector((values[0], -values[2], values[1]))


if len(manifest['lights']) != len(rig['runtimeLights']) or len(rig['bakeLights']) != 1:
    raise RuntimeError('Apartment bake expects two runtime lights and one bake-only window contribution')
expected_types = {item['type'] for item in rig['runtimeLights']}
if {item['type'] for item in manifest['lights']} != expected_types:
    raise RuntimeError('Apartment capture runtime light types differ from rig.json')

def add_light(index, light, source):
    kind = light['type']
    light_type = 'SPOT' if kind == 'SpotLight' else 'POINT'
    data = bpy.data.lights.new(f'apartment_source_{index}', light_type)
    data.color = light['colour']
    data.energy = light.get('power', source.get('power', 0))
    if light_type == 'SPOT':
        data.normalize = False
    data.use_shadow = True
    if light.get('distance', source.get('distance', 0)) > 0:
        data.use_custom_distance = True
        data.cutoff_distance = light.get('distance', source.get('distance', 0))
    if light_type != 'SUN':
        data.shadow_soft_size = 0.02
    if light_type == 'SPOT':
        # Bake-light rig records use full cone degrees; runtime manifest angles use radians.
        if source is light:
            data.spot_size = math.radians(light.get('angle', 1.2))
        else:
            data.spot_size = light.get('angle', source.get('angle', 1.2)) * 2
        data.spot_blend = light.get('penumbra', source.get('penumbra', 1.0))
    obj = bpy.data.objects.new(data.name, data)
    scene.collection.objects.link(obj)
    obj.location = blender_point(light['position'])
    target = light.get('target')
    if target:
        direction = blender_point(target) - blender_point(light['position'])
        obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    elif 'direction' in light:
        obj.rotation_euler = blender_point(light['direction']).to_track_quat('-Z', 'Y').to_euler()

for index, light in enumerate(manifest['lights']):
    add_light(index, light, {})
for index, light in enumerate(rig['bakeLights'], start=len(manifest['lights'])):
    add_light(index, light, light)
scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0

atlas_width = 2048
atlas_height = 2048
image = bpy.data.images.new('apartment_irradiance', atlas_width, atlas_height, float_buffer=True)
image.colorspace_settings.name = 'Non-Color'
for obj in receivers:
    obj['atlas'] = 0
    if not obj.data.uv_layers:
        obj.data.uv_layers.new(name='UV0')
    uv = obj.data.uv_layers.new(name='Lightmap', do_init=False)
    obj.data.uv_layers.active = uv
    for slot in obj.material_slots:
        copy = slot.material.copy()
        slot.material = copy
        copy.use_nodes = True
        target = copy.node_tree.nodes.new('ShaderNodeTexImage')
        target.image = image
        copy.node_tree.nodes.active = target

bpy.ops.object.select_all(action='DESELECT')
for obj in receivers:
    obj.select_set(True)
bpy.context.view_layer.objects.active = receivers[0]
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=0.000001)
mark_seams(receivers)
bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.008)
bpy.ops.uv.average_islands_scale()
density = allocate(receivers, atlas_width, atlas_height, 'apartment')
bpy.ops.object.mode_set(mode='OBJECT')
scene.render.bake.margin = 4
scene.render.bake.use_clear = True
scene.render.bake.use_pass_direct = False
scene.render.bake.use_pass_indirect = True
print('STAGE: Apartment indirect bake', flush=True)
bpy.ops.object.bake(type='DIFFUSE', pass_filter={'INDIRECT'}, use_clear=True, margin=scene.render.bake.margin)
import numpy as np

radiance = denoise(image)
irradiance = np.maximum(0, radiance * math.pi)
# The atlas is eight bits over its own peak. A few texels in crevices beside a lamp reach fifty
# times the light on the walls and floor and would leave those two or three levels, so the peak is
# held at a ceiling the open surfaces never reach.
INDIRECT_CEILING = 12.0
print('APARTMENT_INDIRECT peak', float(irradiance.max()), 'above ceiling', float((irradiance.max(axis=2) > INDIRECT_CEILING).mean()), flush=True)
irradiance = np.minimum(irradiance, INDIRECT_CEILING)
# Bounce light is broad, and in a hall lit by a few small lamps it is faint: its sample noise would
# otherwise be most of the atlas's bytes. Each texel is averaged with its neighbours four times,
# inside the four-texel bake margin.
height, width = irradiance.shape[:2]
for _ in range(4):
    padded = np.pad(irradiance, ((1, 1), (1, 1), (0, 0)), mode='edge')
    irradiance = sum(padded[row:row + height, column:column + width] for row in range(3) for column in range(3)) / 9
# The shared encoder writes eight bits over the atlas's peak with the sRGB transfer. Holding every
# texel to an even code (the peak keeps its own) costs half a level of broad bounce light and keeps
# the atlas inside the room's lightmap budget.
peak = float(irradiance.max())
if peak > 0:
    linear = np.clip(irradiance / peak, 0, 1)
    code = np.where(linear <= .0031308, linear * 12.92, 1.055 * np.power(linear, 1 / 2.4) - .055) * 255
    # The atlas's own peak is low now that no lamp floods the hall, so its codes are fine steps of
    # faint light: four codes to a step, and eight below a quarter of the range.
    step = np.where(code < 64, 8, 4)
    even = np.where(code >= 254.5, 255, np.minimum(254, np.round(code / step) * step)) / 255
    irradiance = np.where(even <= .04045, even / 12.92, np.power((even + .055) / 1.055, 2.4)) * peak
scale = encode(irradiance, os.path.join(directory, 'apartment-0.png'))
manifest['atlases'] = [{
    'file': 'apartment-0.webp',
    'width': atlas_width,
    'height': atlas_height,
    'scale': scale,
    'encoding': 'srgb-scale',
    'bytes': 0,
    'density': density,
}]

neutral = bpy.data.materials.new('apartment_runtime_rebind')
neutral.use_nodes = True
vertex_colour = neutral.node_tree.nodes.new('ShaderNodeVertexColor')
neutral.node_tree.links.new(vertex_colour.outputs['Color'], neutral.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
for obj in receivers:
    obj.data.materials.clear()
    obj.data.materials.append(neutral)
    obj.data.uv_layers.active_index = 0

bpy.ops.object.select_all(action='DESELECT')
for obj in receivers:
    obj.select_set(True)
bpy.context.view_layer.objects.active = receivers[0]
bpy.ops.export_scene.gltf(
    filepath=os.path.join(directory, 'baked.glb'),
    export_format='GLB',
    use_selection=True,
    export_extras=True,
    export_texcoords=True,
    export_normals=True,
    export_materials='EXPORT',
)
with open(os.path.join(directory, 'manifest.json'), 'w', encoding='utf-8') as handle:
    json.dump(manifest, handle, indent=2)
    handle.write('\n')
print(f'APARTMENT_BAKE_RECEIVERS {len(receivers)}', flush=True)
