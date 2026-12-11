import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The themed piece models made in Blender (tools/models/build_models.py).
const MODEL_FILES = [
  'anatolia-outpost.glb',
  'anatolia-keep.glb',
  'archipelago-outpost.glb',
  'archipelago-keep.glb',
  'space-outpost.glb',
  'space-keep.glb',
  'space-dock.glb',
  'anatolia-ship.glb',
  'archipelago-ship.glb',
  'space-ship.glb',
  'pirate-ship.glb',
  'gold-deco.glb',
];
// Ships sit on sea edges; the pirate and the gold deco have fixed colours (no `player`).
const SHIPS = ['anatolia-ship.glb', 'archipelago-ship.glb', 'space-ship.glb', 'pirate-ship.glb'];
const NO_PLAYER = ['space-dock.glb', 'pirate-ship.glb', 'gold-deco.glb'];
const budget = (f: string) => (f === 'space-dock.glb' ? 1200 : SHIPS.includes(f) ? 500 : 600);

interface Accessor { count: number; min?: number[]; max?: number[] }
interface Primitive { attributes: Record<string, number>; indices?: number; mode?: number }
interface Gltf {
  scenes: { nodes: number[] }[];
  scene?: number;
  nodes: { mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes: { primitives: Primitive[] }[];
  accessors: Accessor[];
  materials: { name: string }[];
}

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** Reads a binary glTF: checks the 12-byte header and returns the parsed JSON chunk. */
function readGlb(path: string): { json: Gltf; bytes: number } {
  const buf = readFileSync(ROOT + path);
  expect(buf.readUInt32LE(0)).toBe(0x46546c67); // 'glTF'
  expect(buf.readUInt32LE(4)).toBe(2);
  expect(buf.readUInt32LE(8)).toBe(buf.length);
  const jsonLength = buf.readUInt32LE(12);
  expect(buf.readUInt32LE(16)).toBe(0x4e4f534a); // 'JSON'
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8')) as Gltf;
  return { json, bytes: buf.length };
}

/** Triangles drawn by every primitive (all are triangle lists, mode 4). */
function triangleCount(json: Gltf): number {
  let n = 0;
  for (const mesh of json.meshes) {
    for (const p of mesh.primitives) {
      expect(p.mode ?? 4).toBe(4);
      n += json.accessors[p.indices ?? p.attributes.POSITION].count / 3;
    }
  }
  return n;
}

describe('themed piece models', () => {
  it.each(MODEL_FILES)('%s is a small glTF within its triangle budget', (f) => {
    const { json, bytes } = readGlb(`apps/client/public/models/${f}`);
    expect(bytes).toBeLessThan(60_000);
    expect(json.materials.length).toBeGreaterThan(0);
    expect(triangleCount(json)).toBeLessThanOrEqual(budget(f));
  });

  it.each(MODEL_FILES)('%s is one untransformed root mesh standing on y = 0 at the origin', (f) => {
    const { json } = readGlb(`apps/client/public/models/${f}`);
    const roots = json.scenes[json.scene ?? 0].nodes;
    expect(roots).toHaveLength(1);
    const node = json.nodes[roots[0]];
    expect(node.mesh).toBeDefined();
    expect(node.children ?? []).toHaveLength(0);
    expect(node.rotation ?? [0, 0, 0, 1]).toEqual([0, 0, 0, 1]);
    expect(node.scale ?? [1, 1, 1]).toEqual([1, 1, 1]);
    for (const v of node.translation ?? [0, 0, 0]) expect(Math.abs(v)).toBeLessThan(1e-6);
    const pos = json.meshes[node.mesh!].primitives.map((p) => json.accessors[p.attributes.POSITION]);
    const min = [0, 1, 2].map((i) => Math.min(...pos.map((a) => a.min![i])));
    const max = [0, 1, 2].map((i) => Math.max(...pos.map((a) => a.max![i])));
    expect(Math.abs(min[1])).toBeLessThan(0.002); // base on the ground, +Y up
    expect(Math.abs(min[0] + max[0]) / 2).toBeLessThan(0.03); // centred on x
    expect(max[1]).toBeGreaterThan(0.1);
  });

  it('pieces use the material names the client recolours', () => {
    for (const f of MODEL_FILES.filter((m) => !NO_PLAYER.includes(m))) {
      const names = readGlb(`apps/client/public/models/${f}`).json.materials.map((m) => m.name);
      expect(names).toEqual(expect.arrayContaining(['player', 'accent', 'dark']));
      if (f.startsWith('space-')) expect(names).toContain('glass');
    }
    const dock = readGlb('apps/client/public/models/space-dock.glb').json.materials.map((m) => m.name);
    expect(dock).not.toContain('player');
    expect(dock).toContain('accent');
  });

  it('the pirate ship and the gold deco keep their own colours', () => {
    const pirate = readGlb('apps/client/public/models/pirate-ship.glb').json.materials.map((m) => m.name);
    expect(pirate).not.toContain('player');
    expect(pirate).toEqual(expect.arrayContaining(['hull', 'dark']));
    const gold = readGlb('apps/client/public/models/gold-deco.glb').json.materials.map((m) => m.name);
    expect(gold).not.toContain('player');
    expect(gold).toContain('gold');
  });

  // The bow's direction (+Z) cannot be read from bounds (the canoe is double-ended); it is fixed by construction
  // in tools/models/build_models.py. Here: the hull lies along Z and is centred on it, so the client can turn it
  // along an edge about the edge's midpoint.
  it.each(SHIPS)('%s lies along Z (longer than it is wide) and is centred on z', (f) => {
    const { json } = readGlb(`apps/client/public/models/${f}`);
    const pos = json.meshes[0].primitives.map((p) => json.accessors[p.attributes.POSITION]);
    const lo = [0, 2].map((i) => Math.min(...pos.map((a) => a.min![i])));
    const hi = [0, 2].map((i) => Math.max(...pos.map((a) => a.max![i])));
    expect(hi[1] - lo[1]).toBeGreaterThan((hi[0] - lo[0]) * 1.3);
    expect(Math.abs(lo[1] + hi[1]) / 2).toBeLessThan(0.03);
  });
});
