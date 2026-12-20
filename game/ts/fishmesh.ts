// Instanced fish meshes: one geometry, per-fish data (12 floats) in one interleaved buffer that the main and the
// shadow geometry share, so it is uploaded once per frame.
import * as THREE from 'three';

export function instanceBuffer(data: Float32Array): THREE.InstancedInterleavedBuffer {
  const b = new THREE.InstancedInterleavedBuffer(data, 12, 1);
  b.setUsage(THREE.DynamicDrawUsage);
  return b;
}

export function instancedFish(base: THREE.BufferGeometry, buf: THREE.InstancedInterleavedBuffer, count: number, mat: THREE.Material): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  for (const name of ['position', 'normal', 'aBody', 'aExtra', 'aGeo']) g.setAttribute(name, base.getAttribute(name));
  g.setAttribute('iA', new THREE.InterleavedBufferAttribute(buf, 4, 0));
  g.setAttribute('iB', new THREE.InterleavedBufferAttribute(buf, 4, 4));
  g.setAttribute('iC', new THREE.InterleavedBufferAttribute(buf, 4, 8));
  g.instanceCount = count;
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}
