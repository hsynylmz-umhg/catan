import { Component, Suspense, useMemo, type ReactNode } from 'react';
import { Outlines, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { BuildingKind, ThemeId } from '@kervan/shared';

const OUTLINE = '#0d1220';
const THEME_IDS: ThemeId[] = ['anatolia', 'archipelago', 'space'];
const KINDS: BuildingKind[] = ['outpost', 'keep'];
const pieceUrl = (theme: ThemeId, kind: BuildingKind | 'ship') => `/models/${theme}-${kind}.glb`;
const DOCK_URL = '/models/space-dock.glb';
const PIRATE_URL = '/models/pirate-ship.glb';
const GOLD_URL = '/models/gold-deco.glb';

for (const t of THEME_IDS) for (const k of KINDS) useGLTF.preload(pieceUrl(t, k));
useGLTF.preload(DOCK_URL);
// The sea models load on first use: only sea games need them.

/** Shows `fallback` if anything below throws (e.g. the .glb could not be fetched). */
class ModelBoundary extends Component<{ name: string; fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn(`3D model ${this.props.name} failed to load, using fallback shape:`, error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
  glass: boolean;
  /** Name of the nearest tagged ancestor node (`level2` / `level3` on knights), so parts can be toggled. */
  tag: string | null;
}

/** Material name -> colour to paint it (e.g. `{ player: '#c0392b' }`). */
type Recolor = Record<string, string> | null;

const TAG = /^level[23]/;
/** `o` or its nearest ancestor below `root` whose name is a level tag ('level2' / 'level3'), else null. */
function tagOf(o: THREE.Object3D, root: THREE.Object3D): string | null {
  for (let x: THREE.Object3D | null = o; x && x !== root; x = x.parent) if (TAG.test(x.name)) return x.name.slice(0, 6);
  return null;
}

/** Greys a colour out (inactive knights): most of the saturation gone, a bit darker. */
function dimColor(c: THREE.Color) {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s * 0.22, hsl.l * 0.62);
}

// One flattened part list per model + colours; geometry and materials are shared by every instance.
const partCache = new Map<string, Part[]>();
function partsOf(url: string, scene: THREE.Object3D, colors: Recolor, dim = false): Part[] {
  const key = `${url}|${colors ? JSON.stringify(colors) : ''}|${dim ? 'dim' : ''}`;
  const hit = partCache.get(key);
  if (hit) return hit;
  const mats = new Map<THREE.Material, THREE.Material>();
  const swap = (m: THREE.Material) => {
    let out = mats.get(m);
    if (!out) {
      out = m.clone();
      const std = out as THREE.MeshStandardMaterial;
      const c = colors?.[m.name];
      if (c) std.color.set(c);
      if (dim && std.color) {
        dimColor(std.color);
        if (std.emissive) std.emissive.multiplyScalar(0.25);
      }
      mats.set(m, out);
    }
    return out;
  };
  scene.updateMatrixWorld(true);
  const parts: Part[] = [];
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const material = swap(src);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    mesh.matrixWorld.decompose(p, q, s);
    parts.push({ geometry: mesh.geometry, material, position: p, quaternion: q, scale: s, glass: src.name === 'glass' || material.transparent, tag: tagOf(mesh, scene) });
  });
  partCache.set(key, parts);
  return parts;
}

function Model({ url, colors, hide, dim }: { url: string; colors: Recolor; hide?: readonly string[]; dim?: boolean }) {
  const { scene } = useGLTF(url);
  const key = colors ? JSON.stringify(colors) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parts = useMemo(() => partsOf(url, scene, colors, dim), [url, scene, key, dim]);
  return (
    <group>
      {parts.map((p, i) => (p.tag && hide?.includes(p.tag) ? null : (
        <mesh key={i} geometry={p.geometry} material={p.material} position={p.position} quaternion={p.quaternion} scale={p.scale} castShadow={!p.glass} receiveShadow>
          {!p.glass && <Outlines thickness={0.02} color={OUTLINE} />}
        </mesh>
      )))}
    </group>
  );
}

/** A Blender-made building in the owner's colour; `fallback` (the procedural piece) shows while loading or on failure. */
export function ThemedPiece({ theme, kind, color, fallback = null }: { theme: ThemeId; kind: BuildingKind; color: string; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={pieceUrl(theme, kind)} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={pieceUrl(theme, kind)} colors={{ player: color }} />
      </Suspense>
    </ModelBoundary>
  );
}

/** Space-station trade point; +Z of the model points along `rotation` (y), away from the land. */
export function SpaceDock({ position, rotation, fallback = null }: { position: [number, number, number]; rotation: number; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={DOCK_URL} fallback={fallback}>
      <Suspense fallback={fallback}>
        <group position={position} rotation={[0, rotation, 0]}>
          <Model url={DOCK_URL} colors={null} />
        </group>
      </Suspense>
    </ModelBoundary>
  );
}

/** A player's ship (galley / canoe / shuttle): bow along +Z, hull bottom at y = 0. */
export function ThemedShip({ theme, color, fallback = null }: { theme: ThemeId; color: string; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={pieceUrl(theme, 'ship')} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={pieceUrl(theme, 'ship')} colors={{ player: color }} />
      </Suspense>
    </ModelBoundary>
  );
}

/** The pirate ship: fixed colours in every theme. */
export function PirateShip({ fallback = null }: { fallback?: ReactNode }) {
  return (
    <ModelBoundary name={PIRATE_URL} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={PIRATE_URL} colors={null} />
      </Suspense>
    </ModelBoundary>
  );
}

/** Heap of gold nuggets; `tint` repaints the nuggets (space: crystals). */
export function GoldDeco({ tint, fallback = null }: { tint: string | null; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={GOLD_URL} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={GOLD_URL} colors={tint ? { gold: tint } : null} />
      </Suspense>
    </ModelBoundary>
  );
}

// ---------------------------------------------------------------- Muhafızlar (Wardens)
const knightUrl = (theme: ThemeId) => `/models/${theme}-knight.glb`;
const barbarianUrl = (theme: ThemeId) => `/models/${theme}-barbarian.glb`;
const WALL_URL = '/models/wall.glb';
const CROWN_URL = '/models/metropolis-crown.glb';
const MERCHANT_URL = '/models/merchant.glb';
// The knights models load on first use: only Wardens games need them.

/** Which level parts a knight hides: basic hides both, strong shows `level2`, mighty shows both. */
const HIDE_BY_LEVEL: Record<1 | 2 | 3, readonly string[]> = { 1: ['level2', 'level3'], 2: ['level3'], 3: [] };

/** A knight in the owner's colour (≈0.3 tall); its level shows as extra parts, an inactive one is greyed out. */
export function ThemedKnight({ theme, color, level, active, fallback = null }: { theme: ThemeId; color: string; level: 1 | 2 | 3; active: boolean; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={knightUrl(theme)} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={knightUrl(theme)} colors={{ player: color }} hide={HIDE_BY_LEVEL[level]} dim={!active} />
      </Suspense>
    </ModelBoundary>
  );
}

/** City wall around a keep's foot. */
export function WallModel({ color, fallback = null }: { color: string; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={WALL_URL} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={WALL_URL} colors={{ player: color }} />
      </Suspense>
    </ModelBoundary>
  );
}

/** Metropolis crown (its band in the track colour), set on the keep's top. */
export function MetropolisCrown({ color, fallback = null }: { color: string; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={CROWN_URL} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={CROWN_URL} colors={{ player: color }} />
      </Suspense>
    </ModelBoundary>
  );
}

/** The merchant figure (fixed colours). */
export function MerchantModel({ fallback = null }: { fallback?: ReactNode }) {
  return (
    <ModelBoundary name={MERCHANT_URL} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={MERCHANT_URL} colors={null} />
      </Suspense>
    </ModelBoundary>
  );
}

/** The invading fleet's ship (space: a rock swarm); bow along +Z, fixed colours. */
export function BarbarianShip({ theme, fallback = null }: { theme: ThemeId; fallback?: ReactNode }) {
  return (
    <ModelBoundary name={barbarianUrl(theme)} fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={barbarianUrl(theme)} colors={null} />
      </Suspense>
    </ModelBoundary>
  );
}
