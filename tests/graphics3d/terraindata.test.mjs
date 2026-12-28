//==============================================================================
// TerrainData 시험. (node tests/graphics3d/terraindata.test.mjs [--write])
// - 러스트 판 짝: src/graphics3d/terraindata.rs 의 시험. (같은 값을 본다)
// - 만들기와 틀린 값, 높이 그림, 높이와 노멀 읽기, 광선, 붓, 레이어 무게, 되돌리기, 바이트 왕복을 본다.
// - testdata/terraindata.bin 은 두 엔진이 똑같이 낸 바이트다. (러스트 판의 tests/assets/terraindata.bin 과 같은 파일, --write 를 주면 다시 쓴다)
//==============================================================================
import fs from "node:fs";
import url from "node:url";
import { TerrainData, TERRAIN_MAXIMUM_LAYERS } from "../../src/graphics3d/terraindata.js";
import { Vector3 } from "../../src/base/vector3.js";
import { SeededRandom } from "../../src/base/seededrandom.js";
import { check, checkEqual, checkJson, checkNear, finish } from "../testcheck.mjs";
import { createFixtureTerrain } from "./terraindatafixture.mjs";

const fixturePath = url.fileURLToPath(new URL("./testdata/terraindata.bin", import.meta.url));

// 칸마다 무게의 합이 255 인지.
function isWeightTotalKept(terrainData) {
	const weightResolution = terrainData.getWeightResolution();
	for (let row = 0; row < weightResolution; ++row) {
		for (let column = 0; column < weightResolution; ++column) {
			let sum = 0;
			for (let layer = 0; layer < terrainData.getLayerCount(); ++layer) {
				sum += terrainData.getLayerWeight(layer, column, row);
			}
			if (sum !== 255) {
				return false;
			}
		}
	}
	return true;
}

// 만들기와 틀린 값.
{
	const terrainData = TerrainData.create();
	checkEqual(terrainData.getResolution(), 129, "기본 점 수");
	checkEqual(terrainData.getWeightResolution(), 128, "무게 그림의 기본 칸 수");
	checkEqual(terrainData.getCellWidth(), 1, "점 사이 거리");
	checkEqual(terrainData.getLayerCount(), 4, "기본 레이어 수");
	checkEqual(terrainData.readLayerWeight(0, 3, 3), 1, "처음에는 레이어 0 이 덮는다");
	for (const options of [{ resolution: 100 }, { resolution: 2 }, { resolution: 8193 }, { width: 0 }, { depth: Infinity }, { layerCount: 0 }, { layerCount: TERRAIN_MAXIMUM_LAYERS + 1 }, { weightResolution: 0 }]) {
		checkEqual(TerrainData.create(options), null, "틀린 값은 null " + JSON.stringify(options));
	}
	checkEqual(TerrainData.create({ layerCount: 9 }).getWeightSliceCount(), 3, "레이어 아홉은 무게 그림 셋");
}

// 높이 그림.
{
	const bytes = new Uint8Array([0, 255, 0, 51, 51, 51]);
	const terrainData = TerrainData.createFromHeightSamples(bytes, 3, 2, 255, -10, 40, { resolution: 5, width: 4, depth: 4 });
	checkEqual(terrainData.getHeight(0, 0), -10, "값 0 은 가장 낮은 높이");
	checkEqual(terrainData.getHeight(2, 0), 40, "가장 밝은 값은 가장 높은 높이");
	checkEqual(terrainData.getHeight(1, 0), 15, "사이는 부드럽게");
	checkEqual(terrainData.getHeight(4, 4), 0, "끝 화소");
	checkEqual(terrainData.getHeight(2, 2), 20, "줄 사이");
	checkEqual(TerrainData.createFromHeightSamples(bytes, 3, 3, 255, 0, 1), null, "값이 모자라면 null");
	checkEqual(TerrainData.createFromHeightSamples(new Uint16Array([0, 65535, 0, 65535]), 2, 2, 65535, 0, 1, { resolution: 3 }).getHeight(2, 1), 1, "16 비트");
}

// 높이와 노멀 읽기.
{
	const terrainData = TerrainData.create({ resolution: 3, width: 4, depth: 2 });
	terrainData.setHeight(1, 1, 4);
	checkEqual(terrainData.readHeight(2, 1), 4, "점 위");
	checkEqual(terrainData.readHeight(1, 0.5), 2, "대각선이 지나는 칸의 가운데");
	checkEqual(terrainData.readHeight(3, 0.5), 0, "대각선이 비껴가는 칸의 가운데");
	checkEqual(terrainData.readHeight(3, 0.75), 1, "아래 삼각형 안");
	checkEqual(terrainData.readHeight(-5, -5), 0, "밖은 가장자리");
	check(terrainData.contains(4, 2) && !terrainData.contains(4.1, 1), "안과 밖");
	checkEqual(terrainData.setHeight(3, 0, 1), null, "밖의 점은 쓰지 않는다");
	checkEqual(terrainData.setHeight(0, 0, NaN), null, "NaN 은 쓰지 않는다");
	// 한쪽으로 기운 면: 어디서나 같은 노멀과 가파르기.
	const slope = TerrainData.create({ resolution: 17, width: 32, depth: 32 });
	for (let row = 0; row < 17; ++row) {
		for (let column = 0; column < 17; ++column) {
			slope.setHeight(column, row, column * 2);
		}
	}
	for (const [x, z] of [[0, 0], [13.3, 7.7], [32, 32]]) {
		const normal = slope.readNormal(x, z);
		checkNear(normal.x, -Math.SQRT1_2, 1e-12, "기운 면의 노멀 x");
		checkNear(normal.y, Math.SQRT1_2, 1e-12, "기운 면의 노멀 y");
		checkNear(slope.readSlope(x, z), Math.PI / 4, 1e-12, "45 도");
	}
}

// 광선.
{
	const terrainData = createFixtureTerrain();
	const seededRandom = new SeededRandom(5);
	let hitCount = 0;
	for (let index = 0; index < 400; ++index) {
		const target = Vector3.create(seededRandom.nextRange(0, 40), 0, seededRandom.nextRange(0, 24));
		target.y = terrainData.readHeight(target.x, target.z);
		const origin = Vector3.create(seededRandom.nextRange(-10, 50), seededRandom.nextRange(25, 40), seededRandom.nextRange(-10, 34));
		const direction = Vector3.create((target.x - origin.x) * 3, (target.y - origin.y) * 3, (target.z - origin.z) * 3);
		const distance = Math.hypot(target.x - origin.x, target.y - origin.y, target.z - origin.z);
		const hit = terrainData.raycast(origin, direction);
		check(hit !== null, "땅 위의 점을 겨눈 광선은 맞는다 " + index);
		check(hit.distance <= distance + 1e-9, "겨눈 점보다 멀리 가지 않는다 " + index);
		checkNear(hit.position.y, origin.y + (target.y - origin.y) * hit.distance / distance, 1e-9, "맞은 자리는 땅 위 " + index);
		checkEqual(terrainData.raycast(origin, direction, hit.distance - 0.01), null, "볼 거리 밖 " + index);
		hitCount += 1;
	}
	checkEqual(hitCount, 400, "모두 봤다");
	const flat = TerrainData.create({ resolution: 17, width: 16, depth: 16 });
	checkEqual(flat.raycast(Vector3.create(8, 10, 8), Vector3.create(0, -2, 0)).distance, 10, "곧게 내려보기");
	checkEqual(flat.raycast(Vector3.create(8, -1, 8), Vector3.create(0, 1, 0)), null, "아래에서 위로는 맞지 않는다");
	checkEqual(flat.raycast(Vector3.create(8, -1, 8), Vector3.create(0.1, 1, 0.2)), null, "아래에서 비스듬히 위로도");
	checkEqual(flat.raycast(Vector3.create(20, 10, 8), Vector3.create(0, -1, 0)), null, "지형 밖");
	checkEqual(flat.raycast(Vector3.create(-4, 4, 8), Vector3.create(1, -1, 0)).position.x, 0, "가장자리에 닿기");
	checkEqual(flat.raycast(Vector3.create(8, 1, 8), Vector3.create(0, 0, 0)), null, "길이 0 의 방향");
	// 칸의 가장자리와 대각선을 따라가는 광선.
	checkNear(flat.raycast(Vector3.create(0, 4, 0), Vector3.create(1, -1, 1)).position.x, 4, 1e-12, "대각선 위");
	checkNear(flat.raycast(Vector3.create(12, 4, 3), Vector3.create(-1, -1, 0)).position.x, 8, 1e-12, "줄 위에서 -x 로");
}

// 붓.
{
	const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	const region = terrainData.raiseHeights({ x: 10, z: 12, radius: 4, strength: 2, falloff: 0 });
	checkJson(region, { column: 6, row: 8, columnCount: 9, rowCount: 9 }, "바뀐 네모");
	checkEqual(terrainData.getHeight(10, 12), 2, "가운데");
	checkEqual(terrainData.getHeight(13, 12), 2, "풀림이 없으면 안은 모두 같다");
	checkEqual(terrainData.getHeight(14, 12), 0, "반지름 위는 그대로");
	checkEqual(terrainData.getHeight(13, 15), 0, "네모의 모서리는 그대로");
	checkEqual(terrainData.raiseHeights({ x: -20, z: 0, radius: 4 }), null, "지형 밖의 붓");
	checkEqual(terrainData.raiseHeights({ x: 1, z: 0, radius: 0 }), null, "반지름 0");
	checkJson(terrainData.raiseHeights({ x: 0, z: 32, radius: 2.5, strength: 0 }), { column: 0, row: 30, columnCount: 3, rowCount: 3 }, "모서리에서 잘린 네모");
	const soft = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	soft.raiseHeights({ x: 16, z: 16, radius: 8, strength: 1, falloff: 1 });
	checkEqual(soft.getHeight(20, 16), 0.5, "풀림 1 이면 반지름의 절반에서 절반");
	soft.levelHeights({ x: 16, z: 16, radius: 3, falloff: 0 }, 7);
	checkEqual(soft.getHeight(17, 17), 7, "정한 높이로");
	const flattened = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	flattened.setHeight(16, 16, 9);
	flattened.flattenHeights({ x: 16, z: 16, radius: 1.5, falloff: 0 });
	checkEqual(flattened.getHeight(15, 15), 1, "평균으로 평평하게");
	flattened.setHeight(16, 16, 10);
	flattened.smoothHeights({ x: 16, z: 16, radius: 0.5, falloff: 0 });
	checkEqual(flattened.getHeight(16, 16), 2, "둘레의 평균으로");
	const noisy = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	noisy.addHeightNoise({ x: 16, z: 16, radius: 40, strength: 5, falloff: 0 }, 8, 3);
	check(noisy.getHeights().some((height) => height > 0.5) && noisy.getHeights().some((height) => height < -0.5) && noisy.getHeights().every((height) => Math.abs(height) <= 5), "노이즈의 크기");
	checkEqual(noisy.addHeightNoise({ x: 16, z: 16, radius: 4 }, 0), null, "굴곡 크기 0");
	const savedHeights = noisy.readHeights(region);
	const beforeHeights = noisy.getHeights().slice();
	noisy.raiseHeights({ x: 10, z: 12, radius: 4, strength: 3 });
	checkJson(noisy.writeHeights(region, savedHeights), region, "되돌린 네모");
	checkEqual(noisy.getHeights().every((height, index) => height === beforeHeights[index]), true, "되돌리면 앞과 같다");
	checkEqual(noisy.writeHeights({ column: 30, row: 0, columnCount: 9, rowCount: 1 }, savedHeights), null, "격자를 벗어난 네모");
	checkJson(TerrainData.uniteRegions(region, null), region, "하나만 있는 네모");
}

// 레이어 무게.
{
	const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32, layerCount: 6 });
	const region = terrainData.paintLayer({ x: 16, z: 16, radius: 6, strength: 0.5, falloff: 0 }, 5);
	checkJson(region, { column: 10, row: 10, columnCount: 12, rowCount: 12 }, "칠한 네모");
	checkEqual(terrainData.getLayerWeight(5, 16, 16), 128, "절반");
	checkEqual(terrainData.getLayerWeight(0, 16, 16), 127, "나머지");
	const savedWeights = terrainData.readWeights(region);
	for (let index = 0; index < 60; ++index) {
		terrainData.paintLayer({ x: 14 + index % 5, z: 16, radius: 5, strength: 0.05 + index % 7 * 0.1 }, index % 6);
	}
	check(isWeightTotalKept(terrainData), "칠해도 칸마다의 합은 255");
	terrainData.writeWeights(region, savedWeights);
	checkEqual(terrainData.getLayerWeight(5, 16, 16), 128, "무게 되돌리기");
	for (let index = 0; index < 200; ++index) {
		terrainData.paintLayer({ x: 16, z: 16, radius: 5, strength: 0.05, falloff: 0 }, 2);
	}
	checkEqual(terrainData.getLayerWeight(2, 16, 16), 255, "약한 붓도 끝까지 찬다");
	checkEqual(terrainData.readDominantLayer(16, 16), 2, "가장 짙은 레이어");
	checkEqual(terrainData.paintLayer({ x: 16, z: 16, radius: 5 }, 6), null, "없는 레이어");
	check(terrainData.setLayerCount(2) && isWeightTotalKept(terrainData), "줄여도 합은 255");
	checkEqual(terrainData.getLayerWeight(0, 16, 16), 255, "남은 무게가 없으면 레이어 0");
	check(terrainData.setLayerCount(16) && terrainData.getWeights().length === 32 * 32 * 16 && !terrainData.setLayerCount(17), "늘리기");
	// 가운데 레이어 빼기: 뒤의 레이어가 당겨지고, 뺀 레이어만 덮던 자리는 레이어 0 이 덮는다.
	const layered = TerrainData.create({ resolution: 33, width: 32, depth: 32, layerCount: 3, weightResolution: 32 });
	layered.paintLayer({ x: 8, z: 8, radius: 4 }, 1);
	layered.paintLayer({ x: 24, z: 24, radius: 4 }, 2);
	check(layered.removeLayer(1) && layered.getLayerCount() === 2 && isWeightTotalKept(layered), "레이어 빼기");
	checkEqual([layered.readDominantLayer(8, 8), layered.readDominantLayer(24, 24), layered.readDominantLayer(16, 8)].join(), "0,1,0", "뺀 뒤의 레이어");
	check(!layered.removeLayer(2) && !layered.removeLayer(-1) && !layered.removeLayer(0.5) && layered.removeLayer(0) && !layered.removeLayer(0) && isWeightTotalKept(layered), "없는 레이어와 마지막 레이어는 빼지 않는다");
	// 두 칸의 가운데.
	const blended = TerrainData.create({ resolution: 3, width: 2, depth: 2, layerCount: 2 });
	blended.paintLayer({ x: 0.5, z: 0.5, radius: 0.1, falloff: 0 }, 1);
	checkEqual(blended.readLayerWeight(1, 1, 0.5), 0.5, "칸 사이는 절반");
	checkEqual(blended.readLayerWeight(1, 0, 0), 1, "가장자리는 가장자리 칸");
}

// 바이트 왕복과 두 엔진 공통의 바이트.
{
	const terrainData = createFixtureTerrain();
	check(isWeightTotalKept(terrainData), "공통 지형의 무게 합");
	const bytes = terrainData.writeBytes();
	checkEqual(bytes.length, 40 + 33 * 33 * 4 + 32 * 32 * 8, "바이트 수");
	if (process.argv.includes("--write")) {
		fs.writeFileSync(fixturePath, bytes);
	}
	const fixtureBytes = new Uint8Array(fs.readFileSync(fixturePath));
	// 레이어를 뺀 바이트. (러스트 시험과 같은 FNV-1a 값)
	const removed = TerrainData.createFromBytes(fixtureBytes);
	check(removed.removeLayer(1), "레이어 빼기");
	checkEqual(removed.writeBytes().reduce((hash, byte) => Math.imul(hash ^ byte, 0x01000193) >>> 0, 0x811c9dc5), 0x8fc6dcd6, "레이어를 뺀 바이트");
	checkEqual(Buffer.compare(bytes, fixtureBytes), 0, "두 엔진 공통의 바이트와 같다");
	const loaded = TerrainData.createFromBytes(fixtureBytes);
	checkEqual(Buffer.compare(loaded.writeBytes(), bytes), 0, "읽어서 다시 써도 같다");
	checkEqual(loaded.getDepth(), 24, "크기");
	checkEqual(loaded.getLayerCount(), 5, "레이어 수");
	const notFinite = bytes.slice();
	new DataView(notFinite.buffer).setFloat32(40, NaN, true);
	checkEqual(TerrainData.createFromBytes(notFinite), null, "숫자가 아닌 높이");
	const broken = bytes.slice();
	broken[4] = 2;
	checkEqual(TerrainData.createFromBytes(broken), null, "모르는 판");
	checkEqual(TerrainData.createFromBytes(bytes.subarray(0, bytes.length - 1)), null, "잘린 바이트");
	broken[0] = 0;
	checkEqual(TerrainData.createFromBytes(broken), null, "다른 파일");
}

// f32 로 담지 못하는 높이는 받지 않는다. (받으면 무한이 되어 저장한 파일을 다시 읽지 못한다)
{
	const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32, layerCount: 1 });
	const region = { column: 0, row: 0, columnCount: 2, rowCount: 1 };
	for (const height of [1e39, -1e39, Infinity, NaN]) {
		checkEqual(terrainData.setHeight(3, 3, height), null, `점의 높이 ${height}`);
		checkEqual(terrainData.writeHeights(region, [1, height]), null, `네모의 높이 ${height}`);
		checkEqual(terrainData.levelHeights({ x: 8, z: 8, radius: 4 }, height), null, `맞출 높이 ${height}`);
		checkEqual(TerrainData.createFromHeightSamples([0, 1, 2, 3], 2, 2, 1, 0, height, { resolution: 5 }), null, `그림의 높이 ${height}`);
	}
	checkEqual(terrainData.getHeight(0, 0), 0, "쓰지 않은 네모");
	checkEqual(TerrainData.createFromHeightSamples([0, 1, 2, NaN], 2, 2, 1, 0, 1, { resolution: 5 }), null, "숫자가 아닌 화소");
	checkEqual(TerrainData.createFromHeightSamples([0, 1, 2, 3], 2, 2, 1, 0, 3e38, { resolution: 5 }), null, "셈이 넘치는 화소");
	terrainData.raiseHeights({ x: 16, z: 16, radius: 6, strength: 1e39 });
	terrainData.addHeightNoise({ x: 16, z: 16, radius: 6, strength: 1e300 }, 3, 1);
	check(terrainData.setHeight(3, 3, 3e38) !== null, "담을 수 있는 큰 높이");
	terrainData.raiseHeights({ x: 3, z: 3, radius: 2, strength: 3e38 });
	check(TerrainData.createFromBytes(terrainData.writeBytes()) !== null, "저장한 것을 다시 읽음");
}

finish("terraindata");
