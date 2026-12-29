//==============================================================================
// Terrain3D 의 번호와 단계 셈 시험. (node tests/graphics3d/terrain3d.test.mjs)
// - 러스트 판 짝: src/graphics3d/terrain3d.rs 의 시험. (같은 값을 본다)
// - 모든 단계와 이웃 조합에서 조각이 빈틈과 겹침 없이 네모를 덮는지, 이웃과 맞닿은 가장자리의 점이 같은지, 단계 차 제한, 어긋남을 본다.
//==============================================================================
import { createTerrainHoleIndices, createTerrainIndices, limitTerrainLevels, readTerrainEdgeMask, writeTerrainPatchErrors } from "../../src/graphics3d/terrain3d.js";
import { resampleTerrainImage } from "../../src/graphics3d/terrainlayerset.js";
import { readTerrainSurfaceChunk, readTerrainUniformChunk } from "../../src/graphics3d/terrainmaterial.js";
import { TerrainData } from "../../src/graphics3d/terraindata.js";
import { SeededRandom } from "../../src/base/seededrandom.js";
import { check, checkEqual, checkJson, checkNear, finish } from "../testcheck.mjs";

const PATCH_SIZE = 16;
const POINT_COUNT = PATCH_SIZE + 1;

// 가장자리(비트 하나)에서 삼각형의 변이 놓인 점. (변의 두 끝이 모두 그 가장자리에 있는 것)
function readEdgePoints(ranges, level, edgeMask, edge) {
	const readAlong = (point) => {
		const column = point % POINT_COUNT;
		const row = Math.floor(point / POINT_COUNT);
		if (edge === 1 || edge === 2) {
			return column === (edge === 1 ? 0 : PATCH_SIZE) ? row : -1;
		}
		return row === (edge === 4 ? 0 : PATCH_SIZE) ? column : -1;
	};
	const pointSet = new Set();
	let length = 0;
	const start = ranges.starts[level * 16 + edgeMask];
	const count = ranges.counts[level * 16 + edgeMask];
	for (let index = start; index < start + count; index += 3) {
		for (let side = 0; side < 3; ++side) {
			const first = readAlong(ranges.indices[index + side]);
			const second = readAlong(ranges.indices[index + (side + 1) % 3]);
			if (first >= 0 && second >= 0) {
				pointSet.add(first);
				pointSet.add(second);
				length += Math.abs(first - second);
			}
		}
	}
	return { points: [...pointSet].sort((first, second) => first - second), length: length };
}

// 구멍이 있는 조각의 번호. (구멍이 없으면 가장 고운 단계와 같다)
{
	const ranges = createTerrainIndices(PATCH_SIZE);
	const holes = new Uint8Array(PATCH_SIZE * PATCH_SIZE);
	checkJson([...createTerrainHoleIndices(PATCH_SIZE, holes)], [...ranges.indices.subarray(0, ranges.counts[0])], "구멍이 없는 번호");
	holes[3 * PATCH_SIZE + 5] = 1;
	const indices = createTerrainHoleIndices(PATCH_SIZE, holes);
	const start = (3 * PATCH_SIZE + 5) * 6;
	checkJson([...indices], [...ranges.indices.subarray(0, start), ...ranges.indices.subarray(start + 6, ranges.counts[0])], "뚫린 칸의 삼각형 둘만 빠진다");
	checkEqual(createTerrainHoleIndices(PATCH_SIZE, holes.fill(1)).length, 0, "모두 뚫리면 비어 있다");
}

// 번호: 넓이, 방향, 가장자리.
{
	const ranges = createTerrainIndices(PATCH_SIZE);
	checkEqual(ranges.levelCount, 5, "단계 수");
	checkEqual(ranges.counts[0], PATCH_SIZE * PATCH_SIZE * 6, "가장 고운 단계");
	checkEqual(ranges.counts[4 * 16], 6, "가장 거친 단계는 삼각형 둘");
	for (let level = 0; level < ranges.levelCount - 1; ++level) {
		const step = 1 << level;
		for (let edgeMask = 0; edgeMask < 16; ++edgeMask) {
			const start = ranges.starts[level * 16 + edgeMask];
			const count = ranges.counts[level * 16 + edgeMask];
			let area = 0;
			let isUpward = true;
			for (let index = start; index < start + count; index += 3) {
				const [x0, z0, x1, z1, x2, z2] = [0, 1, 2].flatMap((side) => [ranges.indices[index + side] % POINT_COUNT, Math.floor(ranges.indices[index + side] / POINT_COUNT)]);
				// 위에서 본 넓이. (위쪽을 보는 면이면 양수)
				const doubleArea = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
				isUpward = isUpward && doubleArea > 0;
				area += doubleArea / 2;
			}
			check(isUpward, "뒤집히거나 넓이 없는 면이 없다 " + level + "/" + edgeMask);
			checkEqual(area, PATCH_SIZE * PATCH_SIZE, "넓이가 네모와 같다 " + level + "/" + edgeMask);
			for (const edge of [1, 2, 4, 8]) {
				// 이웃이 거칠면 그 가장자리의 점은 거친 단계의 점과 같다. 이웃의 맞은편 가장자리가 어느 조합이든 같다.
				const { points, length } = readEdgePoints(ranges, level, edgeMask, edge);
				const edgeStep = (edgeMask & edge) !== 0 ? step * 2 : step;
				checkJson(points, Array.from({ length: PATCH_SIZE / edgeStep + 1 }, (value, index) => index * edgeStep), "가장자리의 점 " + level + "/" + edgeMask + "/" + edge);
				checkEqual(length, PATCH_SIZE, "가장자리를 한 번씩 덮는다 " + level + "/" + edgeMask + "/" + edge);
			}
		}
	}
	checkEqual(createTerrainIndices(128).indices.reduce((maximum, index) => Math.max(maximum, index), 0), 129 * 129 - 1, "가장 큰 조각도 16 비트 번호");
}

// 이웃 단계 차 제한과 가장자리 비트.
{
	const seededRandom = new SeededRandom(3);
	for (let round = 0; round < 50; ++round) {
		const levels = Uint8Array.from({ length: 64 }, () => seededRandom.nextInt(0, 6));
		const before = levels.slice();
		limitTerrainLevels(levels, 8);
		let isLimited = true;
		let isLowered = true;
		for (let index = 0; index < 64; ++index) {
			const column = index % 8;
			const row = Math.floor(index / 8);
			isLimited = isLimited && (column === 0 || Math.abs(levels[index] - levels[index - 1]) <= 1) && (row === 0 || Math.abs(levels[index] - levels[index - 8]) <= 1);
			// 낮춘 만큼만: 어느 조각에서 그 거리만큼 오른 단계와 같다.
			let expected = 6;
			for (let other = 0; other < 64; ++other) {
				expected = Math.min(expected, before[other] + Math.abs(other % 8 - column) + Math.abs(Math.floor(other / 8) - row));
			}
			isLowered = isLowered && levels[index] === expected;
		}
		check(isLimited, "이웃 단계 차는 1 까지 " + round);
		check(isLowered, "꼭 필요한 만큼만 낮춘다 " + round);
	}
	checkEqual(readTerrainEdgeMask(Uint8Array.from([1, 2, 1, 2, 1, 2, 1, 2, 1]), 3, 1, 1), 15, "네 이웃이 모두 거칠다");
	checkEqual(readTerrainEdgeMask(Uint8Array.from([1, 2, 1, 1]), 2, 0, 0), 2, "오른쪽만 거칠다");
	checkEqual(readTerrainEdgeMask(Uint8Array.from([2, 1, 2, 2]), 2, 1, 0), 9, "왼쪽과 아래가 거칠다");
}

// 어긋남: 거친 면을 실제로 읽어 견준다.
{
	const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	terrainData.addHeightNoise({ x: 16, z: 16, radius: 60, strength: 6, falloff: 0 }, 11, 4);
	const errors = new Float64Array(5);
	const range = writeTerrainPatchErrors(terrainData, 16, 0, 16, 5, errors, 0);
	let previousError = 0;
	for (let level = 0; level < 5; ++level) {
		const step = 1 << level;
		const coarse = TerrainData.create({ resolution: 16 / step + 1 >= 3 ? 16 / step + 1 : 3, width: 16, depth: 16 });
		const coarseStep = 16 / (coarse.getResolution() - 1);
		for (let row = 0; row < coarse.getResolution(); ++row) {
			for (let column = 0; column < coarse.getResolution(); ++column) {
				// 칸 하나짜리 단계는 세 점 격자의 가운데 점을 네 모서리의 면 위에 둔다.
				const isMiddle = step > coarseStep && (row === 1 || column === 1);
				const height = terrainData.getHeight(16 + column * coarseStep, row * coarseStep);
				const cornerHeight = (terrainData.getHeight(16 + (column === 1 ? 0 : column * coarseStep), row === 1 ? 0 : row * coarseStep) + terrainData.getHeight(16 + (column === 1 ? 16 : column * coarseStep), row === 1 ? 16 : row * coarseStep)) / 2;
				coarse.setHeight(column, row, isMiddle ? cornerHeight : height);
			}
		}
		let error = 0;
		for (let row = 0; row <= 16; ++row) {
			for (let column = 0; column <= 16; ++column) {
				error = Math.max(error, Math.abs(terrainData.getHeight(16 + column, row) - coarse.readHeight(column, row)));
			}
		}
		previousError = Math.max(previousError, error);
		checkNear(errors[level], previousError, 1e-5, "단계 " + level + " 의 어긋남");
	}
	check(errors[4] > errors[1] && errors[1] > 0, "거칠수록 크다");
	const heights = Array.from(terrainData.readHeights({ column: 16, row: 0, columnCount: 17, rowCount: 17 }));
	checkJson([range.minimumHeight, range.maximumHeight], [Math.min(...heights), Math.max(...heights)], "높이 범위");
}

// 레이어 그림의 크기 맞추기.
{
	const source = Uint8Array.from({ length: 4 * 4 * 4 }, (value, index) => index * 4);
	check(resampleTerrainImage({ width: 4, height: 4, data: source }, 4) === source, "같은 크기는 그대로");
	check(resampleTerrainImage({ width: 3, height: 5, data: new Uint8Array(60).fill(77) }, 8).every((value) => value === 77), "고른 색은 그대로");
	const stripes = Uint8Array.from({ length: 8 * 8 * 4 }, (value, index) => (index >> 2) % 2 === 0 ? 200 : 100);
	check(resampleTerrainImage({ width: 8, height: 8, data: stripes }, 2).every((value) => value === 150), "줄이면 고르게 섞인다");
	checkJson(Array.from(resampleTerrainImage({ width: 2, height: 1, data: Uint8Array.from([0, 0, 0, 0, 240, 240, 240, 240]) }, 4)).filter((value, index) => index < 16 && index % 4 === 0), [60, 60, 180, 180], "키우면 되풀이로 이어 섞는다");
}

// 재질의 셰이더 글. (모든 레이어 수와 기능의 FNV-1a 해시, 러스트 판의 시험이 같은 수를 본다. 글을 고치면 두 엔진의 글과 이 수를 같이 고친다)
{
	let hash = 0x811C9DC5;
	for (let layerCount = 1; layerCount <= 16; ++layerCount) {
		for (let features = 0; features < 4; ++features) {
			const isTriplanar = (features & 1) !== 0;
			const isHeightBlended = (features & 2) !== 0;
			const text = readTerrainUniformChunk(layerCount, isTriplanar, isHeightBlended) + readTerrainSurfaceChunk(layerCount, isTriplanar, isHeightBlended, false) + readTerrainSurfaceChunk(layerCount, isTriplanar, isHeightBlended, true);
			for (let index = 0; index < text.length; ++index) {
				hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193) >>> 0;
			}
		}
	}
	checkEqual(hash, 1186541811, "지형 재질의 셰이더 글");
}

finish("terrain3d");
