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
  'anatolia-knight.glb',
  'archipelago-knight.glb',
  'space-knight.glb',
  'wall.glb',
  'metropolis-crown.glb',
  'merchant.glb',
  'anatolia-barbarian.glb',
  'archipelago-barbarian.glb',
  'space-barbarian.glb',
];
// Wardens: a knight shows its level with two child meshes the client toggles (strong: level2, mighty: level2 + level3).
const KNIGHTS = ['anatolia-knight.glb', 'archipelago-knight.glb', 'space-knight.glb'];
const BARBARIANS = ['anatolia-barbarian.glb', 'archipelago-barbarian.glb', 'space-barbarian.glb'];
// Ships sit on sea edges; the pirate and the gold deco have fixed colours (no `player`).
const SHIPS = ['anatolia-ship.glb', 'archipelago-ship.glb', 'space-ship.glb', 'pirate-ship.glb'];
const NO_PLAYER = ['space-dock.glb', 'pirate-ship.glb', 'gold-deco.glb', 'merchant.glb', ...BARBARIANS];
const budget = (f: string) => (f === 'space-dock.glb' ? 1200 : SHIPS.includes(f) ? 500 : 600);

interface Accessor { count: number; min?: number[]; max?: number[] }
interface Primitive { attributes: Record<string, number>; indices?: number; mode?: number }
interface Gltf {
  scenes: { nodes: number[] }[];
  scene?: number;
  nodes: { name?: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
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
    const children = (node.children ?? []).map((i) => json.nodes[i]);
    expect(children.map((c) => c.name)).toEqual(KNIGHTS.includes(f) ? ['level2', 'level3'] : []);
    for (const n of [node, ...children]) {
      expect(n.mesh).toBeDefined();
      expect(n.rotation ?? [0, 0, 0, 1]).toEqual([0, 0, 0, 1]);
      expect(n.scale ?? [1, 1, 1]).toEqual([1, 1, 1]);
      for (const v of n.translation ?? [0, 0, 0]) expect(Math.abs(v)).toBeLessThan(1e-6);
    }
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

  it('the merchant and the barbarians keep their own colours', () => {
    const merchant = readGlb('apps/client/public/models/merchant.glb').json.materials.map((m) => m.name);
    expect(merchant).not.toContain('player');
    expect(merchant).toEqual(expect.arrayContaining(['cloth', 'accent', 'dark']));
    for (const f of BARBARIANS) {
      const names = readGlb(`apps/client/public/models/${f}`).json.materials.map((m) => m.name);
      expect(names).not.toContain('player');
      expect(names).toContain('raider');
    }
  });

  // Level marks sit above the base figure, so the client can show them on their own (no extra transform).
  it.each(KNIGHTS)('%s has its level marks above the ground', (f) => {
    const { json } = readGlb(`apps/client/public/models/${f}`);
    const root = json.nodes[json.scenes[json.scene ?? 0].nodes[0]];
    for (const i of root.children ?? []) {
      const pos = json.meshes[json.nodes[i].mesh!].primitives.map((p) => json.accessors[p.attributes.POSITION]);
      expect(Math.min(...pos.map((a) => a.min![1]))).toBeGreaterThan(0.05);
    }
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
