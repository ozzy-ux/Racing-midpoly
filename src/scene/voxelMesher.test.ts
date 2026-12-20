import test from 'node:test';
import assert from 'node:assert/strict';
import { VoxelGrid, meshVoxelGrid } from './voxelMesher';

test('empty voxel grid produces empty geometry without error', () => {
  const grid = new VoxelGrid();
  const data = meshVoxelGrid(grid);
  assert.equal(data.faceCount, 0);
  assert.equal(data.voxelCount, 0);
  assert.equal(data.positions.length, 0);
  assert.equal(data.indices.length, 0);
});

test('single voxel produces 6 faces with outward normals', () => {
  const grid = new VoxelGrid();
  grid.set(0, 0, 0, 0xffffff);
  const data = meshVoxelGrid(grid, { voxelSize: 2 });
  assert.equal(data.faceCount, 6);
  assert.equal(data.positions.length, 24 * 3);
  assert.equal(data.indices.length, 36);

  // Verify CCW winding produces outward normal matching stored normal on every triangle
  for (let i = 0; i < data.indices.length; i += 3) {
    const i0 = data.indices[i] * 3;
    const i1 = data.indices[i + 1] * 3;
    const i2 = data.indices[i + 2] * 3;
    const ax = data.positions[i1] - data.positions[i0];
    const ay = data.positions[i1 + 1] - data.positions[i0 + 1];
    const az = data.positions[i1 + 2] - data.positions[i0 + 2];
    const bx = data.positions[i2] - data.positions[i0];
    const by = data.positions[i2 + 1] - data.positions[i0 + 1];
    const bz = data.positions[i2 + 2] - data.positions[i0 + 2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const nx = data.normals[i0];
    const ny = data.normals[i0 + 1];
    const nz = data.normals[i0 + 2];
    assert.ok(cx * nx + cy * ny + cz * nz > 0, `Triangle ${i / 3} has inverted winding`);
  }
});

test('adjacent voxels cull shared internal faces', () => {
  const grid = new VoxelGrid();
  grid.set(0, 0, 0, 0x22d3ee);
  grid.set(1, 0, 0, 0x22d3ee);
  const data = meshVoxelGrid(grid, { greedy: false });
  assert.equal(data.faceCount, 10, 'Two adjacent cubes should emit 10 unmerged faces, not 12');

  // 2x2x2 cube should emit only exterior 24 faces when unmerged
  const block = new VoxelGrid();
  for (let x = 0; x < 2; x++) {
    for (let y = 0; y < 2; y++) {
      for (let z = 0; z < 2; z++) {
        block.set(x, y, z, 0x10b981);
      }
    }
  }
  const blockData = meshVoxelGrid(block, { greedy: false });
  assert.equal(blockData.faceCount, 24, '2x2x2 cube should emit 24 exterior faces');
});

test('greedy meshing collapses flat coplanar surfaces into far fewer quads with outward normals', () => {
  const plate = new VoxelGrid();
  for (let x = 0; x < 4; x++) {
    for (let z = 0; z < 4; z++) {
      plate.set(x, 0, z, 0x38bdf8);
    }
  }
  const greedy = meshVoxelGrid(plate, { greedy: true, colorJitter: 0 });
  const raw = meshVoxelGrid(plate, { greedy: false, colorJitter: 0 });
  assert.equal(greedy.faceCount, 6, `4x4x1 plate should greedy-merge into 6 faces, got ${greedy.faceCount}`);
  assert.ok(greedy.faceCount < raw.faceCount * 0.2, 'Expected dramatic triangle reduction');

  for (let i = 0; i < greedy.indices.length; i += 3) {
    const i0 = greedy.indices[i] * 3;
    const i1 = greedy.indices[i + 1] * 3;
    const i2 = greedy.indices[i + 2] * 3;
    const ax = greedy.positions[i1] - greedy.positions[i0];
    const ay = greedy.positions[i1 + 1] - greedy.positions[i0 + 1];
    const az = greedy.positions[i1 + 2] - greedy.positions[i0 + 2];
    const bx = greedy.positions[i2] - greedy.positions[i0];
    const by = greedy.positions[i2 + 1] - greedy.positions[i0 + 1];
    const bz = greedy.positions[i2 + 2] - greedy.positions[i0 + 2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    assert.ok(
      cx * greedy.normals[i0] + cy * greedy.normals[i0 + 1] + cz * greedy.normals[i0 + 2] > 0,
      `Greedy triangle ${i / 3} has inverted winding`
    );
  }
});

test('concave corner darkens ambient occlusion vertex color', () => {
  const grid = new VoxelGrid();
  grid.set(0, 0, 0, 0xffffff);
  grid.set(1, 1, 0, 0xffffff); // diagonal occluder touching top-right edge of (0,0,0)
  grid.set(0, 1, 1, 0xffffff); // neighbor touching top edge

  const withAO = meshVoxelGrid(grid, { enableAO: true, colorJitter: 0 });
  const noAO = meshVoxelGrid(grid, { enableAO: false, colorJitter: 0 });

  let minWithAO = 1;
  let minNoAO = 1;
  for (let i = 0; i < withAO.colors.length; i++) {
    minWithAO = Math.min(minWithAO, withAO.colors[i]);
    minNoAO = Math.min(minNoAO, noAO.colors[i]);
  }
  assert.ok(
    minWithAO < minNoAO,
    `Expected baked AO (${minWithAO.toFixed(3)}) to darken concave corners below unoccluded (${minNoAO.toFixed(3)})`
  );
  assert.ok(minWithAO > 0.1, 'AO should never crush vertices to pure black');
});
