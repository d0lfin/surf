"""Bake the clothed surfers. Only needed to regenerate data/people/surf.bin.

python scripts/people/build.py [source-cache]  # NumPy, SciPy, curl
Source meshes, joint definitions, weights and target shapes: MakeHuman CC0.
The cache is separate from the site. No external files are loaded by the player.
"""

import gzip
import json
import struct
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy.sparse import coo_matrix
from scipy.spatial import ConvexHull

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '.cache/people'
REVISION = 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482'
SOURCE = f'https://raw.githubusercontent.com/makehumancommunity/makehuman/{REVISION}/makehuman/data/'
SKIN, FABRIC, HAIR, EYE, BROW, IRIS = range(6)
HEAD = 4
STRIDE = 11
# Middle knuckle and thumb root are also contact joints in the main rig.
# Store the remaining phalanges after the two main limb chains.
FINGERS = [
    'finger2-1',
    'finger2-2',
    'finger2-3',
    'finger3-2',
    'finger3-3',
    'finger4-1',
    'finger4-2',
    'finger4-3',
    'finger5-1',
    'finger5-2',
    'finger5-3',
    'finger1-3',
]
LIMBS = 5 + 2 * STRIDE
BONES = LIMBS + 2 * len(FINGERS)


def get(path):
    dest = CACHE / path.split('/')[-1]
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        # A partial response must not be reused as a cached mesh on the next bake.
        with TemporaryDirectory(dir=dest.parent) as tmp:
            part = Path(tmp) / dest.name
            subprocess.run(['curl', '-fsSL', '--retry', '3', SOURCE + path, '-o', str(part)], check=True)
            part.replace(dest)
    return dest


def read_base():
    groups = defaultdict(list)
    points = []
    with get('3dobjs/base.obj').open() as f:
        for line in f:
            if line.startswith('v '):
                points.append(list(map(float, line.split()[1:])))
            if line.startswith('g '):
                group = line.split()[1]
            if line.startswith('f '):
                i, j, k, l = (int(v.split('/')[0]) - 1 for v in line.split()[1:])
                groups[group].extend(((i, j, k), (k, l, i)))
    return np.array(points), {name: np.array(tri) for name, tri in groups.items()}


def unit(v):
    return v / np.maximum(1e-10, np.linalg.norm(v, axis=-1, keepdims=True))


def blend(a, b, x):
    s = np.clip((x - a) / (b - a), 0, 1)
    return s * s * (3 - 2 * s)


def gauss(x, width):
    return np.exp(-((x / width) ** 2))


def frames(points):
    """Fit the bind matrices to the two adult morphs. +X left, +Y up, +Z forward.
    Each limb aims along local -Y. Local +Z points into knee flexion / towards
    the inside of the elbow. This convention is shared with the IK solver.
    """
    joints = json.loads(get('rigs/default.mhskel').read_text())['joints']
    bones = []
    weights = np.zeros((len(points), BONES))

    def pivot(bone, end='head'):
        return points[joints[bone + '____' + end]].mean(axis=0)

    def bind(pos, down=(0, -1, 0), forward=(0, 0, 1)):
        y = -unit(down)
        x = unit(np.cross(y, forward))
        t = np.eye(4)
        t[:3, :3] = np.stack((x, y, np.cross(x, y)), axis=1)
        t[:3, 3] = pos
        bones.append(np.linalg.inv(t).T.flatten())

    hip = pivot('upperleg01.L') * [0, 1, 1]
    for h in (0, 0.14, 0.29):
        bind(hip + [0, h, 0])
    bind(pivot('neck01'))
    bind(pivot('head'))
    for side in ['.L', '.R']:
        shoulder, elbow, wrist, knuckle, femur, knee, ankle, toe = (
            pivot(bone + side)
            for bone in (
                'upperarm01',
                'lowerarm01',
                'wrist',
                'finger3-1',
                'upperleg01',
                'lowerleg01',
                'foot',
                'toe2-1',
            )
        )
        bind(pivot('clavicle' + side))
        upper, lower = elbow - shoulder, wrist - elbow
        axis = unit(np.cross(lower, upper))
        bind(shoulder, upper, np.cross(axis, -upper))
        bind(elbow, lower, np.cross(axis, -lower))
        bind((wrist + elbow) / 2, lower, np.cross(axis, -lower))
        thumb = pivot('finger1-2' + side)
        palm = pivot('finger2-1' + side) - pivot('finger5-1' + side)
        fingers = pivot('finger3-3' + side, 'tail') - wrist
        for p in (wrist, knuckle, thumb):
            bind(p, fingers, palm)
        bind(femur, knee - femur)
        bind(knee, ankle - knee)
        bind(ankle)
        bind(toe)

    for side in ['.L', '.R']:
        fingers = pivot('finger3-3' + side, 'tail') - pivot('wrist' + side)
        palm = pivot('finger2-1' + side) - pivot('finger5-1' + side)
        for bone in FINGERS:
            bind(pivot(bone + side), fingers, palm)

    source = json.loads(get('rigs/default_weights.mhw').read_text())['weights']
    for name, values in source.items():
        bone, _, side = name.partition('.')
        base = 5 if side == 'L' else 5 + STRIDE
        index = HEAD
        if bone in ['root', 'pelvis', 'spine05', 'spine04']:
            index = 0
        elif bone in ['spine03', 'spine02']:
            index = 1
        elif bone in ['breast', 'spine01']:
            index = 2
        elif bone.startswith('neck'):
            index = 3
        elif bone in FINGERS:
            index = LIMBS + (0 if side == 'L' else len(FINGERS)) + FINGERS.index(bone)
        else:
            for i, prefix in enumerate(
                [
                    'clavicle',
                    'upperarm',
                    'lowerarm01',
                    'lowerarm02',
                    'wrist',
                    'finger',
                    'finger1-',
                    'upperleg',
                    'lowerleg',
                    'foot',
                    'toe',
                ]
            ):
                if bone.startswith(prefix):
                    index = base + i
            if bone == 'shoulder01':
                index = base
            if bone.startswith('metacarpal') or bone == 'finger1-1':
                index = base + 4
        ids, weight = np.array(values).T
        weights[ids.astype(int), index] += weight
    weights /= np.maximum(1e-8, weights.sum(axis=1, keepdims=True))
    return np.array(bones), weights


def adjacent(vertices, tri):
    a, b = tri.ravel(), np.roll(tri, 1, axis=1).ravel()
    shape = (len(vertices), len(vertices))
    links = coo_matrix((np.ones(len(a)), (a, b)), shape=shape).tocsr()
    links = links + links.T
    return links.multiply(1 / np.maximum(1, links.sum(axis=1))).tocsr()


def normals(vertices, tri):
    a, b, c = vertices[tri].transpose((1, 0, 2))
    n = np.zeros_like(vertices)
    face = np.cross(b - a, c - a)
    for i in tri.T:
        np.add.at(n, i, face)
    return unit(n)


class Model:
    def __init__(self):
        self.parts = []
        self.tri = []
        self.count = 0

    def add(self, vertices, faces, kind, shade=1.0, blush=0.0, edge=0.0, weights=None):
        p = np.asarray(vertices).reshape(-1, 3)
        if weights is None:
            weights = np.zeros((len(p), BONES))
            weights[:, HEAD] = 1
        parts = np.column_stack(
            (
                p,
                np.broadcast_to([kind], (len(p), 1)),
                *[np.broadcast_to(v, len(p)) for v in (shade, blush, edge)],
                weights,
            )
        )
        self.parts.append(parts)
        self.tri.append(np.array(faces, dtype=int).reshape(-1, 3) + self.count)
        self.count += len(p)

    def tube(self, curve, widths, kind, tone, n=6):
        p = np.array(curve)
        tangent = unit(np.gradient(p, axis=0))
        start = np.eye(3)[np.argmin(np.abs(tangent[0]))]
        axes = []
        for t in tangent:
            start = unit(start - t * t.dot(start))
            axes.append(start)
        x = np.array(axes)
        y = np.cross(tangent, x)
        a = np.arange(n) * 2 * np.pi / n
        offset = x[:, None, :] * np.cos(a)[None, :, None] + y[:, None, :] * np.sin(a)[None, :, None]
        v = p[:, None, :] + offset * np.array(widths)[:, None, None]
        i = np.arange((len(p) - 1) * n)
        j = i // n * n + (i + 1) % n
        faces = np.stack((i, j, i + n, i + n, j, j + n), axis=1)
        self.add(v, faces, kind, tone)

    def ball(self, center, size, kind, shade, steps=14):
        a, b = np.meshgrid(np.arange(steps) * 2 * np.pi / steps, np.linspace(0, np.pi, steps // 2 + 1))
        x = np.sin(b) * np.sin(a)
        y = np.cos(b)
        z = np.sin(b) * np.cos(a)
        v = np.stack((x, y, z), axis=2).reshape(-1, 3)
        i = np.arange(len(v) - steps)
        j = i // steps * steps + (i + 1) % steps
        self.add(
            center + size * v, np.stack((i, i + steps, j, j, i + steps, j + steps), axis=1), kind, shade
        )


def clip(v, faces, weights, distance):
    """Clip the shell on the garment boundaries. Reuse shared intersections
    and interpolate the skin weights, including on the sleeve cuffs."""
    edges, added, result = {}, [], []

    def crossing(a, b):
        key = (min(a, b), max(a, b))
        if key not in edges:
            edges[key] = len(v) + len(added)
            added.append((a, b, distance[a] / (distance[a] - distance[b])))
        return edges[key]

    for f in faces:
        polygon = []
        prev = f[-1]
        for i in f:
            if (distance[prev] < 0) != (distance[i] < 0):
                polygon.append(crossing(prev, i))
            if distance[i] < 0:
                polygon.append(i)
            prev = i
        for j in range(2, len(polygon)):
            result.append((polygon[0], polygon[j - 1], polygon[j]))

    def interpolate(a):
        return np.vstack((a, [a[i] + t * (a[j] - a[i]) for i, j, t in added]))

    return interpolate(v), np.asarray(result), interpolate(weights), np.r_[distance, np.zeros(len(added))]


def garment(m, v, w, tri, female):
    # Tailor a separate shell from the garment helper. Project the open
    # edge onto each cutting plane to give the hems a clean silhouette.
    ids, faces = np.unique(tri, return_inverse=True)
    faces = faces.reshape(-1, 3)
    p = v[ids].copy()
    skin = w[ids]
    x, y, z = p.T
    extent = np.abs(x)
    neck = y - 1.516 + 0.19 * z
    hem = (0.696 if female else 0.608) - y
    arm = (
        0.61 * (extent - 0.43) - 0.45 * (y - 1.11) + 0.66 * (z - 0.15)
        if female
        else 0.65 * (extent - 0.29) - 0.75 * (y - 1.275)
    )
    arm = np.where((extent > 0.22) & (y > 0.98), arm, -0.15)
    cut = np.maximum.reduce([hem, neck, arm])
    p, faces, skin, cut = clip(p, faces, skin, cut)
    x, y, z = p.T
    extent = np.abs(x)
    boundary = cut >= 0
    # Boardshorts flare over the thighs, a little extra ease below the
    # waistband. Smooth the fabric separately from the exposed skin.
    adj = adjacent(p, faces)
    valid = np.zeros(len(p), dtype=bool)
    valid[faces.ravel()] = True
    loose = blend(1.055, 0.85, y)
    for _ in range(3):
        p += (adj @ p - p) * ((0.09 + 0.13 * loose) * valid * ~boundary)[:, None]
    n = normals(p, faces)
    n = unit(n + adj @ n)
    folds = 0.0022 * np.sin(104 * y + 19 * x + 7 * np.sin(z * 12)) * blend(1.38, 1.15, y)
    amount = 0.003 + loose * (0.011 if female else 0.017) + folds
    amount += 0.002 * gauss(cut, 0.015) + 0.003 * gauss(y - 1.034, 0.022)
    amount *= 1 - 0.89 * loose * blend(0.079, 0.008, extent)
    n[:, 1] *= 1 - 0.95 * loose
    p += n * amount[:, None]
    # Keep the collar and both leg openings just outside the corresponding skin.
    light = np.clip(0.99 + folds * 36 - 0.24 * gauss(y - 1.02, 0.014), 0.62, 1.17)
    m.add(p, faces, FABRIC, light, 0, np.clip(-cut / 0.15, 0, 1), skin)


def eyelids(v, eye, female):
    """Signed eyelid travel in metres, encoded alongside vertex colours.
    Keep the corners of the eyes fixed and close against the lower lid.
    Both meshes and the eyelashes follow their own eye sockets.
    """
    x, y, z = v.T
    u = np.abs(x) - eye[0]
    h = y - eye[1] - 0.11 * u
    seam = (-0.0038 if female else -0.0045) + 0.0021 * (u / 0.014) ** 2
    mask = blend(0.017, 0.011, np.abs(u)) * blend(0.011, 0.004, np.abs(h))
    mask *= blend(0.004, 0.011, z - eye[2])
    return np.clip(0.25 + (h - seam) * mask * 1.08 / 0.016, 0, 1)


def skin(m, v, w, body, female, eye_center):
    x, y, z = v.T
    arm = (
        0.61 * (np.abs(x) - 0.43) - 0.45 * (y - 1.11) + 0.66 * (z - 0.15)
        if female
        else 0.65 * (np.abs(x) - 0.29) - 0.75 * (y - 1.275)
    )
    visible = (y > 1.477) | (y < (0.728 if female else 0.64)) | ((np.abs(x) > 0.235) & (arm > -0.043))
    faces = body[visible[body].any(axis=1)]
    n = normals(v, faces)
    a = adjacent(v, faces)
    shade = np.clip(1.0 - np.sum((a @ v - v) * n, axis=1) / (0.005 + 0.019 * (y < 1.48)), 0.46, 1.14)
    # Detail smaller than a texel at normal camera distances: orbital
    # shadow, lips, cheek colour and the sun-facing side of the hands.
    eye = gauss(y - 1.638, 0.015) * gauss(np.abs(x) - 0.031, 0.021) * blend(0.108, 0.134, z)
    cheek = gauss(y - 1.607, 0.018) * gauss(np.abs(x) - 0.039, 0.026) * blend(0.104, 0.134, z)
    shade *= 1 - 0.16 * eye
    flush = 0.08 + 0.62 * cheek + 0.6 * gauss(y - 1.60, 0.013) * blend(0.15, 0.16, z)
    flush += 0.47 * gauss(y - 0.503, 0.055) + 0.38 * gauss(y - 0.068, 0.024)
    lips = gauss(y - (1.569 if female else 1.565), 0.009) * gauss(x, 0.024) * blend(0.14, 0.153, z)
    flush += lips * 1.6
    shade *= 1 - 0.4 * lips
    shade *= 1 - 0.19 * gauss(y - 1.583, 0.006) * blend(0.137, 0.151, z) * gauss(np.abs(x) - 0.011, 0.005)
    # Subtle variation in sun-exposed skin, fixed in bind space.
    rng = np.random.default_rng(413)
    shade *= rng.uniform(0.965, 1.035, len(y))
    blush = np.minimum(1, flush + 0.065 * rng.random(len(y)))
    m.add(v, faces, SKIN, shade, blush, eyelids(v, eye_center, female), w)


def face(m, v, groups, female):
    # Fit brows to the actual forehead, not a bounding sphere.
    face = v[groups['body']]
    face = face[(face[:, :, 1].min(1) > 1.617) & (face[:, :, 2].min(1) > 0.09)]
    a, b, c = face.transpose(1, 0, 2)
    e, r = b - a, c - a
    denom = e[:, 0] * r[:, 1] - r[:, 0] * e[:, 1]

    def depth(px, py):
        dx, dy = px - a[:, 0], py - a[:, 1]
        t = (dx * r[:, 1] - r[:, 0] * dy) / (denom + 1e-14)
        k = (e[:, 0] * dy - dx * e[:, 1]) / (denom + 1e-14)
        at = a[:, 2] + e[:, 2] * t + r[:, 2] * k
        return at[(t >= 0) & (k >= 0) & (t + k <= 1)].max()

    for s, name in [(1, 'l'), (-1, 'r')]:
        eye = v[np.unique(groups[f'helper-{name}-eye'])].mean(axis=0)
        m.ball(eye, [0.0154, 0.0142, 0.0167], EYE, 0.88, 20)
        iris = eye + [0, -0.001 if female else -0.0021, 0.0155]
        m.ball(iris, [0.0061, 0.006, 0.0017], IRIS, 1)
        m.ball(iris + [0, 0, 0.0013], [0.0029, 0.0031, 0.0008], BROW, 0.1)
        m.ball(iris + [-0.0019, 0.0026, 0.0019], [0.0009] * 3, EYE, 1.4, 8)
        u = np.linspace(0, 1, 13)
        x = s * (0.012 + u * 0.043)
        y = eye[1] + 0.011 + 0.005 * np.sin(np.pi * u) - 0.0009 * u * u
        z = [depth(a, b) + 0.00045 for a, b in zip(x, y)]
        m.tube(
            np.column_stack((x, y, z)),
            (0.0023 if female else 0.003) * np.sin(0.24 + 2.88 * u) ** 0.62,
            BROW,
            1.34,
        )
        m.add(v, groups[f'helper-{name}-eyelashes-2'], BROW, 1.1, edge=eyelids(v, np.abs(eye), female))


def hair(m, v, faces, female):
    # Ray intersections with a convex hull follow the two different skulls.
    # Layered tapered locks follow the hairline, sweeping up into a bun
    # or across the crown. Individual strands are only in the close mesh.
    rng = np.random.default_rng(814)
    c = np.array([0, 1.645, 0.048])
    p = v[np.unique(faces)]
    p = p[(p[:, 1] > 1.53) & (np.abs(p[:, 0]) < 0.077) & ((p[:, 2] < 0.11) | (p[:, 1] > 1.65))]
    eq = ConvexHull(p - c).equations
    normals = eq[:, :3] / -eq[:, 3:4]

    def surface(angle, arc, lift=0.0):
        d = np.column_stack((np.sin(angle) * np.sin(arc), np.cos(arc), np.cos(angle) * np.sin(arc)))
        r = 1 / (normals @ d.T).max(axis=0)
        distance = 0.007 + (0.004 if female else 0.012) * blend(1.6, 0.2, np.abs(arc))
        distance += (0.002 * np.sin(17 * angle + arc * 5) + 0.002 * np.cos(8 * angle + arc)) * np.sin(arc)
        return c + d * (r + distance + lift)[:, None]

    def edge(a):
        u = np.cos(a)
        return (
            1.05
            + 0.53 * blend(0.95, 0.04, u)
            + 0.15 * gauss(u - 0.35, 0.13)
            + 0.64 * blend(-0.12, -0.64, u)
            + 0.03 * np.cos(7 * a)
        )

    steps, layers = 54, 17
    angle = np.arange(steps) * 2 * np.pi / steps
    a = np.tile(angle, layers)
    row = np.repeat(np.linspace(0, 1, layers), steps)
    arc = edge(a) * np.minimum(1, row * 1.07)
    scalp = surface(a, arc, -0.017 * blend(0.92, 1, row))
    i = np.arange((layers - 1) * steps)
    j = i // steps * steps + (i + 1) % steps
    m.add(
        scalp,
        np.stack((i, i + steps, j, j, i + steps, j + steps), axis=1),
        HAIR,
        0.71 + 0.17 * np.sin(18 * a + arc) + 0.1 * np.cos(12 * a),
    )

    u = np.linspace(0, 1, 13)
    for a0 in np.linspace(-np.pi, np.pi, 83, endpoint=False):
        a0 += rng.uniform(-0.05, 0.05)
        theta = a0 + (0.53 if not female else np.sign(a0) * 0.64) * np.sin(u * 1.5)
        phi = edge(a0) * (1.04 - u * 0.91)
        if not female:
            phi += 0.061 * np.sin(u * 10 + a0 * 8)
        arc = surface(theta, phi, -0.009 * blend(0.2, 0, u))
        widths = rng.uniform(0.0024, 0.0082) * np.maximum(0, np.sin(u * np.pi)) ** 0.61
        m.tube(arc, widths, HAIR, rng.uniform(0.75, 1.48), 5)
    if female:
        center = c + [0, 0.068, -0.108]
        m.ball(center, [0.053, 0.049, 0.052], HAIR, 0.72)
        for a in np.linspace(0, 2 * np.pi, 19, endpoint=False):
            theta = np.pi * u
            b = a + 0.68 * np.sin(theta) - u * 1.1
            r = 0.049 + rng.uniform(-0.003, 0.005)
            arc = center + r * np.column_stack(
                (np.cos(b) * np.sin(theta), np.sin(b) * np.sin(theta), np.cos(theta))
            )
            m.tube(arc, 0.012 * np.sin(theta) ** 0.56, HAIR, rng.uniform(0.81, 1.36), 6)
        for s in (-1, 1):
            arc = c + np.column_stack(
                (s * (0.074 + 0.014 * np.sin(3 * u)), 0.012 - 0.107 * u, 0.027 - 0.049 * u**2)
            )
            m.tube(arc, 0.004 * (1 - u), HAIR, 0.94)


def compact(parts, tri, grid):
    # Spatial clustering produces two inexpensive levels of detail. Keep
    # clothing boundaries and left/right limbs separate even near contact.
    used, idx = np.unique(tri, return_inverse=True)
    data = parts[used]
    tri = idx.reshape(-1, 3)
    if grid:
        keep = data[tri[:, 0], 3] <= HAIR
        tri = tri[keep]
        keys = np.column_stack((data[:, 3], np.round(data[:, :3] / grid)))
        _, cell, counts = np.unique(keys, axis=0, return_inverse=True, return_counts=True)
        cell = cell.ravel()
        result = np.zeros((len(counts), data.shape[1]))
        np.add.at(result, cell, data)
        data = result / counts[:, None]
        tri = cell[tri]
        _, unique = np.unique(np.sort(tri, axis=1), axis=0, return_index=True)
        tri = tri[unique]
    good = np.all(tri != np.roll(tri, 1, axis=1), axis=1)
    used, idx = np.unique(tri[good], return_inverse=True)
    return data[used], idx.ravel()


def pack(model, grid):
    points, idx = compact(np.concatenate(model.parts), np.concatenate(model.tri), grid)
    weights = points[:, 7:]
    ids = np.argsort(-weights, axis=1, kind='stable')[:, :4]
    w = np.take_along_axis(weights, ids, axis=1)
    assert w.sum(axis=1).min() > 0.001
    w = np.rint(255 * w / w.sum(axis=1, keepdims=True))
    w[:, 0] += 255 - w.sum(axis=1)
    assert len(points) < 65535
    print('  ', len(points), 'vertices,', len(idx) // 3, 'triangles')
    pigment = np.clip(np.round(points[:, 3:7] * [1, 159, 255, 255]), 0, 255)
    return b''.join(
        [
            struct.pack('<II', len(points), len(idx)),
            np.round(points[:, :3] * 16000).astype('<i2').tobytes(),
            ids.astype('u1').tobytes(),
            w.astype('u1').tobytes(),
            pigment.astype('u1').tobytes(),
            idx.astype('<u2').tobytes(),
        ]
    )


def build(base, groups, female):
    v = base.copy()
    gender = 'female' if female else 'male'
    print(gender)
    factors = [0.53, 0.24, 0.23, 0.62] if female else [0.23, 0.5, 0.27, 0.79]
    names = [f'{t}-{gender}-young' for t in ['asian', 'african', 'caucasian']]
    names.append(f'universal-{gender}-young-maxmuscle-averageweight')
    for name, factor in zip(names, factors):
        a = np.loadtxt(get('targets/macrodetails/' + name + '.target'))
        v[a[:, 0].astype(int)] += factor * a[:, 1:]
    body = groups['body']
    v[:, 1] -= v[body, 1].min()
    v *= 1.75 / v[body, 1].max()
    bones, weights = frames(v)
    model = Model()
    eye = v[np.unique(groups['helper-l-eye'])].mean(axis=0)
    skin(model, v, weights, body, female, eye)
    garment(model, v, weights, groups['helper-tights'], female)
    face(model, v, groups, female)
    hair(model, v, body, female)
    return bones.astype('<f4').tobytes() + b''.join(pack(model, g) for g in (0, 0.031, 0.067))


if __name__ == '__main__':
    source = read_base()
    payload = b'SRF2' + b''.join(build(*source, gender) for gender in [False, True])
    out = ROOT / 'data/people/surf.bin'
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out.parent) as tmp:
        part = Path(tmp) / out.name
        with part.open('wb') as f, gzip.GzipFile(filename='', fileobj=f, mode='wb', mtime=0) as stream:
            stream.write(payload)
        part.replace(out)
    print(out, out.stat().st_size, 'bytes')
