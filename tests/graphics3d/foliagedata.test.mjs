//==============================================================================
// FoliageData 의 시험. (node tests/graphics3d/foliagedata.test.mjs, 공통 바이트를 다시 쓰려면 --write)
// - 러스트 판의 짝은 src/graphics3d/foliagedata.rs 의 시험이다. 뿌린 자리는 testdata/foliagedata.bin 의 바이트로 맞댄다.
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { FOLIAGE_VALUE_COUNT, FoliageData, readDensityThreshold } from "../../src/graphics3d/foliagedata.js";
import { createBoxGeometry, createSphereGeometry } from "../../src/graphics3d/toon/meshbuilder.js";
import { TerrainData } from "../../src/graphics3d/terraindata.js";
import { createDensityFoliage, createFixtureFoliage } from "./foliagedatafixture.mjs";

const fixturePath = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "testdata", "foliagedata.bin");
const ground = () => ({ height: 0, normal: { x: 0, y: 1, z: 0 } });
const isSameBytes = (first, second) => Buffer.compare(first, second) === 0;
const readAll = (foliageData, typeIndex = 0) => foliageData.findInstances(0, 0, 1e6, [typeIndex]).map((id) => foliageData.getInstance(id));

// 틀린 값.
{
	checkEqual(FoliageData.create({ cellSize: 0.5 }), null, "작은 칸");
	checkEqual(FoliageData.create({ cellSize: NaN }), null, "숫자가 아닌 칸");
	const foliageData = FoliageData.create();
	for (const settings of [{ density: -1 }, { density: NaN }, { levels: [] }, { levels: [{ endDistance: 5 }, { endDistance: 5 }] }, { minimumScale: 2, maximumScale: 1 }, { layerIndex: 0.5 }, { minimumTint: [1, 2, 1] }, { name: 3 }, { surfaceAlign: 1.5 }]) {
		checkEqual(foliageData.addType(settings), -1, "틀린 종류 " + JSON.stringify(settings));
	}
	checkEqual(foliageData.addType(), 0, "기본 종류");
	checkEqual(foliageData.setType(0, { density: 5 }), true, "고치기");
	checkEqual(foliageData.setType(0, { density: -5 }), false, "틀린 값으로 고치기");
	checkEqual(foliageData.getType(0).density, 5, "그대로");
	checkEqual(foliageData.getType(3), null, "없는 종류");
	checkEqual(foliageData.scatter(1, { x: 0, z: 0, radius: 5 }, ground), null, "없는 종류에 뿌리기");
	checkEqual(foliageData.scatter(0, { x: 0, z: 0, radius: 0 }, ground), null, "넓이 없는 붓");
	checkEqual(foliageData.scatter(0, { x: 0, z: 0, radius: 5 }, () => null), null, "면이 없는 자리");
	checkEqual(foliageData.addInstance(0, { position: [NaN, 0, 0] }), null, "숫자가 아닌 자리");
	checkEqual(foliageData.addInstance(0, { rotation: [0, 0, 0, 0] }), null, "길이 없는 돌림");
	checkEqual(foliageData.getInstanceCount(), 0, "아무것도 담지 않았다");
}

// 뿌리기: 빽빽한 정도, 간격, 씨앗, 거듭 칠하기.
{
	const foliageData = FoliageData.create();
	foliageData.addType({ density: 0.5, minimumSpacing: 0.8, minimumScale: 0.5, maximumScale: 2 });
	const brush = { x: 3, z: -4, radius: 20, seed: 5 };
	const change = foliageData.scatter(0, brush, ground);
	const count = foliageData.getInstanceCount(0);
	checkEqual(change.added.ids.length, count, "더한 수");
	checkNear(count, 0.5 * Math.PI * 400, 12, "빽빽한 정도");
	const list = readAll(foliageData);
	let nearest = Infinity;
	for (let first = 0; first < list.length; ++first) {
		check(Math.hypot(list[first].position.x - 3, list[first].position.z + 4) <= 20.0001, "붓 안");
		check(list[first].widthScale >= 0.5 && list[first].widthScale <= 2 && list[first].widthScale === list[first].heightScale, "크기 범위");
		for (let second = first + 1; second < list.length; ++second) {
			nearest = Math.min(nearest, Math.hypot(list[first].position.x - list[second].position.x, list[first].position.z - list[second].position.z));
		}
	}
	check(nearest >= 0.7999, "최소 간격 " + nearest);
	const again = FoliageData.create();
	again.addType(foliageData.getType(0));
	again.scatter(0, brush, ground);
	check(isSameBytes(again.writeBytes(), foliageData.writeBytes()), "씨앗이 같으면 같은 자리");
	for (let seed = 0; seed < 20; ++seed) {
		foliageData.scatter(0, { ...brush, seed: 100 + seed }, ground);
	}
	check(foliageData.getInstanceCount(0) >= count && foliageData.getInstanceCount(0) <= 629, "거듭 칠해도 더 빽빽해지지 않는다 " + foliageData.getInstanceCount(0));
	// 풀리는 붓을 거듭 칠하면 가운데가 정한 빽빽함에 이르고 넘지 않는다.
	const soft = FoliageData.create();
	soft.addType({ density: 2 });
	for (let seed = 0; seed < 30; ++seed) {
		soft.scatter(0, { x: 0, z: 0, radius: 20, falloff: 1, seed: seed }, ground);
	}
	const centerDensity = soft.findInstances(0, 0, 5).length / (Math.PI * 25);
	check(centerDensity > 1.3 && centerDensity < 2.7, "가운데 " + centerDensity);
	check(soft.findInstances(0, 0, 20).length - soft.findInstances(0, 0, 17).length < 0.4 * Math.PI * (400 - 289), "가장자리는 드물다");
}

// 거르기와 눕기.
{
	const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64, layerCount: 2 });
	terrainData.raiseHeights({ x: 32, z: 32, radius: 20, strength: 15, falloff: 1 });
	terrainData.paintLayer({ x: 20, z: 20, radius: 8, falloff: 0 }, 1);
	const foliageData = FoliageData.create({ cellSize: 16 });
	foliageData.addType({ density: 1, maximumSlope: 0.3 });
	foliageData.addType({ density: 1, minimumHeight: 5, maximumHeight: 10, surfaceAlign: 1 });
	foliageData.addType({ density: 1, layerIndex: 1 });
	for (let typeIndex = 0; typeIndex < 3; ++typeIndex) {
		foliageData.scatter(typeIndex, { x: 32, z: 32, radius: 40, seed: typeIndex }, terrainData);
		check(foliageData.getInstanceCount(typeIndex) > 20, "심은 수 " + typeIndex);
	}
	for (const instance of readAll(foliageData, 0)) {
		check(terrainData.readSlope(instance.position.x, instance.position.z) < 0.3001 && terrainData.contains(instance.position.x, instance.position.z), "기울기");
		checkNear(instance.position.y, terrainData.readHeight(instance.position.x, instance.position.z), 1e-5, "땅 위");
	}
	for (const instance of readAll(foliageData, 1)) {
		check(instance.position.y >= 4.9999 && instance.position.y <= 10.0001, "높이");
		const { x, y, z, w } = instance.rotation;
		const normal = terrainData.readNormal(instance.position.x, instance.position.z);
		checkNear([2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)], [normal.x, normal.y, normal.z], 2e-3, "위쪽이 노멀");
	}
	for (const instance of readAll(foliageData, 2)) {
		check(terrainData.readLayerWeight(1, instance.position.x, instance.position.z) >= 0.5, "레이어");
	}
	// 땅에 다시 붙이기.
	const region = terrainData.raiseHeights({ x: 32, z: 32, radius: 8, strength: 6 });
	const before = foliageData.writeBytes();
	const change = foliageData.snapToSurface(terrainData, FoliageData.readTerrainArea(terrainData, region));
	for (const typeIndex of [0, 1, 2]) {
		for (const instance of readAll(foliageData, typeIndex)) {
			checkNear(instance.position.y, terrainData.readHeight(instance.position.x, instance.position.z), 1e-5, "다시 땅 위");
		}
	}
	check(change.added.ids.length < foliageData.getInstanceCount() / 2, "닿은 것만");
	checkEqual(foliageData.snapToSurface(terrainData), null, "두 번째는 바뀐 것이 없다");
	check(foliageData.revertChange(change) && isSameBytes(foliageData.writeBytes(), before), "되돌리면 바이트까지 같다");
	// 구멍에는 심지 않는다.
	terrainData.paintHoles({ x: 32, z: 32, radius: 10 });
	const holedFoliage = FoliageData.create({ cellSize: 16 });
	holedFoliage.addType({ density: 1 });
	holedFoliage.scatter(0, { x: 32, z: 32, radius: 20 }, terrainData);
	check(holedFoliage.getInstanceCount() > 100 && readAll(holedFoliage, 0).every(({ position }) => !terrainData.isHoleAt(position.x, position.z)), "구멍에는 심지 않는다");
}

// 되돌리기와 다시 하기, 모으기, 고르기.
{
	const foliageData = FoliageData.create({ cellSize: 4 });
	foliageData.addType({ density: 2 });
	foliageData.addType({ name: "B", density: 1 });
	foliageData.scatter(0, { x: 0, z: 0, radius: 10, seed: 1 }, ground);
	const before = foliageData.writeBytes();
	let stroke = null;
	stroke = FoliageData.uniteChanges(stroke, foliageData.scatter(1, { x: 4, z: 0, radius: 6, seed: 2 }, ground));
	stroke = FoliageData.uniteChanges(stroke, foliageData.erase({ x: 2, z: 0, radius: 5, strength: 0.6, seed: 3 }));
	const id = foliageData.findInstances(4, 0, 6, [1])[0];
	stroke = FoliageData.uniteChanges(stroke, foliageData.updateInstance(id, { position: { x: 40, y: 1, z: 40 } }));
	stroke = FoliageData.uniteChanges(stroke, foliageData.updateInstance(id, { heightScale: 3 }));
	checkEqual(foliageData.getInstance(id).position.x, 40, "옮긴 자리");
	checkEqual(foliageData.findNearestInstance(41, 41, 3), id, "가장 가까운 것");
	checkEqual(foliageData.findNearestInstance(80, 80, 3), 0, "없으면 0");
	const after = foliageData.writeBytes();
	check(foliageData.revertChange(stroke) && isSameBytes(foliageData.writeBytes(), before), "한 번에 되돌리기");
	checkEqual(foliageData.revertChange(stroke), false, "두 번은 되돌리지 않는다");
	check(isSameBytes(foliageData.writeBytes(), before), "그대로");
	check(foliageData.applyChange(stroke) && isSameBytes(foliageData.writeBytes(), after), "다시 하기");
	const ids = foliageData.findInstances(0, 0, 3);
	const removed = foliageData.removeInstances([...ids, ids[0], 999999]);
	checkEqual(removed.removed.ids.length, ids.length, "뺀 수");
	checkEqual(foliageData.findInstances(0, 0, 3).length, 0, "빠졌다");
	foliageData.revertChange(removed);
	const settings = foliageData.getType(0);
	const typeChange = foliageData.removeType(0);
	checkEqual(foliageData.getType(0).name, "B", "당겨진 종류");
	check(foliageData.insertType(0, settings) && foliageData.revertChange(typeChange) && isSameBytes(foliageData.writeBytes(), after), "뺀 종류 되돌리기");
}

// 바이트 왕복, 두 엔진 공통의 바이트, 깨진 바이트.
{
	const foliageData = createFixtureFoliage();
	const bytes = foliageData.writeBytes();
	if (process.argv.includes("--write")) {
		fs.writeFileSync(fixturePath, bytes);
	}
	const fixtureBytes = new Uint8Array(fs.readFileSync(fixturePath));
	check(isSameBytes(bytes, fixtureBytes), "두 엔진 공통의 바이트와 같다");
	const loaded = FoliageData.createFromBytes(fixtureBytes);
	check(isSameBytes(loaded.writeBytes(), bytes), "읽어서 다시 써도 같다");
	checkEqual(loaded.getType(1).name, "풀", "이름");
	checkEqual(loaded.getInstanceCount(), foliageData.getInstanceCount(), "심은 수");
	for (let length = 0; length < bytes.length; length += length < 600 ? 1 : 997) {
		checkEqual(FoliageData.createFromBytes(bytes.subarray(0, length)), null, "잘린 바이트 " + length);
	}
	const longer = new Uint8Array(bytes.length + 1);
	longer.set(bytes);
	checkEqual(FoliageData.createFromBytes(longer), null, "남는 바이트");
	// 한 바이트씩 망가뜨려도 멈추지 않는다. (읽히면 다시 쓸 수 있어야 한다)
	for (let offset = 0; offset < bytes.length; offset += offset < 700 ? 1 : 331) {
		for (const value of [0, 0x7F, 0xFF]) {
			const broken = bytes.slice();
			broken[offset] = value;
			const result = FoliageData.createFromBytes(broken);
			check(result === null || result.writeBytes().length > 0, "깨진 바이트 " + offset);
		}
	}
}

// 밀도 배율. (받는 종류가 있을 때만 판 2 로 적고, 남는 몫은 자리로 정해져 배율을 올리면 더해지기만 한다)
{
	const foliageData = createDensityFoliage();
	const bytes = foliageData.writeBytes();
	const readKept = (data, scale) => data.readTypeCells(0).flatMap((cell) => cell.ids.filter((id, index) => readDensityThreshold(cell.values, index * FOLIAGE_VALUE_COUNT) < scale));
	const keptTable = Object.fromEntries([0, 0.25, 0.5, 0.75].map((scale) => [scale, readKept(FoliageData.createFromBytes(bytes), scale)]));
	const binaryPath = fixturePath.replace("foliagedata.bin", "foliagedensity.bin");
	const listPath = fixturePath.replace("foliagedata.bin", "foliagedensity.json");
	if (process.argv.includes("--write")) {
		fs.writeFileSync(binaryPath, bytes);
		fs.writeFileSync(listPath, JSON.stringify(keptTable) + "\n");
	}
	check(isSameBytes(bytes, new Uint8Array(fs.readFileSync(binaryPath))), "두 엔진 공통의 판 2 바이트와 같다");
	checkEqual(JSON.stringify(keptTable), fs.readFileSync(listPath, "utf8").trim(), "두 엔진 공통의 남는 번호와 같다");
	checkEqual(new DataView(bytes.buffer).getUint32(4, true), 2, "받는 종류가 있으면 판 2");
	const loaded = FoliageData.createFromBytes(bytes);
	check(loaded.getType(0).isDensityScaled && !loaded.getType(1).isDensityScaled && isSameBytes(loaded.writeBytes(), bytes), "읽어서 다시 써도 같다");
	const count = foliageData.getInstanceCount(0);
	checkEqual(keptTable[0].length, 0, "0 이면 아무것도 남지 않는다");
	for (const [lower, higher] of [[0.25, 0.5], [0.5, 0.75]]) {
		check(Math.abs(keptTable[lower].length / count - lower) < 0.04, `배율만큼 남는다 ${lower}: ${keptTable[lower].length} / ${count}`);
		const higherSet = new Set(keptTable[higher]);
		check(keptTable[lower].every((id) => higherSet.has(id)), "배율을 올리면 더해지기만 한다");
	}
	checkEqual(readKept(foliageData, 1).length, count, "1 이면 모두");
	foliageData.setType(0, { isDensityScaled: false });
	checkEqual(new DataView(foliageData.writeBytes().buffer).getUint32(4, true), 1, "받는 종류가 없으면 앞 판");
	check(!foliageData.setType(0, { isDensityScaled: 1 }) && !foliageData.getType(0).isDensityScaled, "참과 거짓이 아니면 받지 않는다");
	for (let length = 0; length < bytes.length; length += length < 700 ? 1 : 997) {
		checkEqual(FoliageData.createFromBytes(bytes.subarray(0, length)), null, "잘린 바이트 " + length);
	}
	const newer = bytes.slice();
	newer[4] = 3;
	checkEqual(FoliageData.createFromBytes(newer), null, "모르는 판");
}

// 모양의 아래와 속, 면이 없는 자리, 종류의 조건에 맞지 않는 자리의 것 찾기. (러스트의 시험이 같은 자료와 같은 지문을 쓴다)
{
	const foliageData = FoliageData.create(8);
	foliageData.addType({ density: 4 });
	foliageData.addType({ density: 1, layerIndex: 0, minimumLayerWeight: 0.5, maximumSlope: 0.5 });
	const terrainData = TerrainData.create({ resolution: 65, width: 32, depth: 32 });
	foliageData.scatter(0, { x: 16, z: 16, radius: 12 }, terrainData);
	foliageData.scatter(1, { x: 16, z: 16, radius: 14, seed: 3 }, terrainData);
	const readAll = (typeIndexes = null) => foliageData.findInstances(16, 16, 100, typeIndexes).map((id) => ({ id: id, ...foliageData.getInstance(id) }));
	const createTriangles = (geometry, x, y, z) => {
		const triangles = [];
		for (const index of geometry.indices) {
			triangles.push(geometry.positions[index * 3] + x, geometry.positions[index * 3 + 1] + y, geometry.positions[index * 3 + 2] + z);
		}
		return triangles;
	};
	const readHash = (ids) => {
		let hash = 0x811C9DC5;
		for (const id of ids) {
			hash = Math.imul(hash ^ id, 0x01000193) >>> 0;
		}
		return hash.toString(16);
	};
	const readExpected = (isInside) => readAll().filter((instance) => isInside(instance.position.x, instance.position.z)).map((instance) => instance.id).sort((first, second) => first - second);
	// 높이 40 의 상자 속에 땅이 있다. (면은 멀어도 속이다)
	const tower = createTriangles(createBoxGeometry(6, 40, 4), 16, 0, 16);
	const inside = readExpected((x, z) => Math.abs(x - 16) < 3 && Math.abs(z - 16) < 2);
	check(inside.length > 80, "속에 든 것이 넉넉하다");
	checkEqual(foliageData.findInstancesUnderTriangles(tower).join(), inside.join(), "닫힌 모양의 속");
	checkEqual(foliageData.findInstancesUnderTriangles([...tower, ...createTriangles(createBoxGeometry(5, 30, 3), 16, 0, 16)]).join(), inside.join(), "겹친 두 모양의 속");
	// 둘레를 넓히면 모서리는 둥글다.
	const wide = readExpected((x, z) => Math.hypot(Math.max(Math.abs(x - 16) - 3, 0), Math.max(Math.abs(z - 16) - 2, 0)) <= 0.75);
	checkEqual(foliageData.findInstancesUnderTriangles(tower, { margin: 0.75 }).join(), wide.join(), "둘레 넓히기");
	check(wide.length > inside.length, "넓힌 것이 많다");
	// 얇은 판은 높이로 가린다. (판의 아래 면이 2 미터보다 높으면 남는다)
	for (const [height, isCovered] of [[-0.2, false], [0, true], [1.9, true], [2.2, false]]) {
		checkEqual(foliageData.findInstancesUnderTriangles(createTriangles(createBoxGeometry(6, 0.1, 4), 16, height, 16)).length > 0, isCovered, "판의 높이 " + height);
	}
	checkEqual(foliageData.findInstancesUnderTriangles(createTriangles(createBoxGeometry(6, 0.1, 4), 16, 9, 16), { heightAbove: Infinity }).join(), inside.join(), "끝없이 위까지");
	const sphere = foliageData.findInstancesUnderTriangles(createTriangles(createSphereGeometry(5, 24, 16), 14, 1, 17), { margin: 0.1 });
	checkEqual(sphere.length + " " + readHash(sphere), "386 9e5e100b", "공, 두 엔진 공통의 번호");
	checkEqual(foliageData.findInstancesUnderTriangles(tower, {}, [1]).every((id) => foliageData.getInstance(id).typeIndex === 1), true, "종류 고르기");
	for (const options of [{ heightAbove: -1 }, { depthBelow: NaN }, { margin: Infinity }]) {
		checkEqual(foliageData.findInstancesUnderTriangles(tower, options).length, 0, "맞지 않는 값");
	}
	checkEqual(foliageData.findInstancesUnderTriangles([]).length + foliageData.findInstancesUnderTriangles([NaN, 0, 0, 1, 0, 0, 0, 0, 1]).length, 0, "빈 모양과 깨진 모양");
	// 면이 없는 자리.
	const region = terrainData.paintHoles({ x: 10, z: 16, radius: 3 });
	const holed = foliageData.findUnsupportedInstances(terrainData);
	checkEqual(holed.join(), readExpected((x, z) => terrainData.isHoleAt(x, z)).join(), "구멍 위의 것");
	check(holed.length > 60, "구멍 위의 것이 넉넉하다");
	checkEqual(foliageData.findUnsupportedInstances(terrainData, FoliageData.readTerrainArea(terrainData, region)).join(), holed.join(), "바뀐 네모만 보아도 같다");
	// 조건에 맞지 않게 된 것. (레이어를 보는 종류만 길에서 걸린다)
	terrainData.paintLayer({ x: 20, z: 16, radius: 4, strength: 1 }, 1);
	const unfit = foliageData.findUnfitInstances(terrainData);
	checkEqual(unfit.join(), readAll().filter((instance) => terrainData.isHoleAt(instance.position.x, instance.position.z) || (instance.typeIndex === 1 && terrainData.readLayerWeight(0, instance.position.x, instance.position.z) < 0.5)).map((instance) => instance.id).sort((first, second) => first - second).join(), "조건에 맞지 않는 것");
	checkEqual(unfit.length + " " + readHash(unfit), "150 261fb675", "두 엔진 공통의 번호");
	const before = foliageData.writeBytes();
	const change = foliageData.removeInstances(unfit);
	checkEqual(foliageData.findUnfitInstances(terrainData).length, 0, "지운 뒤에는 없다");
	check(foliageData.revertChange(change) && isSameBytes(foliageData.writeBytes(), before), "되돌리기");
}

// 많은 수의 뿌리기 시간. (시간으로 가르지 않고 찍기만 한다)
{
	const foliageData = FoliageData.create();
	foliageData.addType({ density: 10, minimumSpacing: 0.1 });
	const start = performance.now();
	foliageData.scatter(0, { x: 0, z: 0, radius: 56 }, ground);
	const scatterTime = performance.now() - start;
	const strokeStart = performance.now();
	foliageData.scatter(0, { x: 0, z: 0, radius: 5, seed: 1 }, ground);
	foliageData.erase({ x: 0, z: 0, radius: 5 });
	console.log("뿌리기 " + foliageData.getInstanceCount() + " 개 " + scatterTime.toFixed(1) + " ms, 그 위의 붓질 둘 " + (performance.now() - strokeStart).toFixed(1) + " ms");
	check(foliageData.getInstanceCount() > 90000, "많은 수");
}

// 받아들인 배율의 양 끝은 저장한 뒤에도 읽힌다. (f32 로 담으며 하한보다 작아지는 값이 있다)
{
	const foliageData = FoliageData.create({ cellSize: 8 });
	foliageData.addType({});
	for (const [widthScale, heightScale] of [[0.001, 0.00005], [1000, 2000]]) {
		check(foliageData.addInstance(0, { position: [0, 0, 0], widthScale: widthScale, heightScale: heightScale }) !== null, "배율의 끝 " + heightScale);
	}
	checkEqual(foliageData.addInstance(0, { position: [0, 0, 0], heightScale: 0.00004 }), null, "하한보다 작은 배율");
	const loaded = FoliageData.createFromBytes(foliageData.writeBytes());
	check(loaded !== null && loaded.getInstanceCount() === 2, "저장한 것을 다시 읽음");
}

// 한 번에 고친 칸들도 저마다 다른 번호를 갖는다. (종류를 빼면 뒤 종류가 앞 번호로 오니, 같은 번호면 그리는 쪽이 뺀 종류의 칸을 그대로 그린다)
{
	const foliageData = FoliageData.create({ cellSize: 32 });
	for (const typeIndex of [0, 1]) {
		foliageData.addType({});
		foliageData.addInstance(typeIndex, { position: [2, 0, 4 + typeIndex * 10] });
		foliageData.addInstance(typeIndex, { position: [40, 0, 4 + typeIndex * 10] });
	}
	foliageData.snapToSurface(() => ({ height: 0.5, normal: { x: 0, y: 1, z: 0 } }));
	const generations = [0, 1].flatMap((typeIndex) => foliageData.readTypeCells(typeIndex).map((cell) => cell.generation));
	checkEqual(new Set(generations).size, 4, "칸마다 다른 번호 " + generations.join());
}

finish("foliagedata");
