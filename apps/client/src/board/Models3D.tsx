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
}

/** Material name -> colour to paint it (e.g. `{ player: '#c0392b' }`). */
type Recolor = Record<string, string> | null;

// One flattened part list per model + colours; geometry and materials are shared by every instance.
const partCache = new Map<string, Part[]>();
function partsOf(url: string, scene: THREE.Object3D, colors: Recolor): Part[] {
  const key = `${url}|${colors ? JSON.stringify(colors) : ''}`;
  const hit = partCache.get(key);
  if (hit) return hit;
  const mats = new Map<THREE.Material, THREE.Material>();
  const swap = (m: THREE.Material) => {
    let out = mats.get(m);
    if (!out) {
      out = m.clone();
      const c = colors?.[m.name];
      if (c) (out as THREE.MeshStandardMaterial).color.set(c);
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
    parts.push({ geometry: mesh.geometry, material, position: p, quaternion: q, scale: s, glass: src.name === 'glass' || material.transparent });
  });
  partCache.set(key, parts);
  return parts;
}

function Model({ url, colors }: { url: string; colors: Recolor }) {
  const { scene } = useGLTF(url);
  const key = colors ? JSON.stringify(colors) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parts = useMemo(() => partsOf(url, scene, colors), [url, scene, key]);
  return (
    <group>
      {parts.map((p, i) => (
        <mesh key={i} geometry={p.geometry} material={p.material} position={p.position} quaternion={p.quaternion} scale={p.scale} castShadow={!p.glass} receiveShadow>
          {!p.glass && <Outlines thickness={0.02} color={OUTLINE} />}
        </mesh>
      ))}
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
