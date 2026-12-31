//==============================================================================
// 3D 내비게이션 메시 시험. (node tests/navigation3d/navigation3d.test.mjs)
// - 두 엔진 비교 장면은 tools/navigation3dcompare.mjs --check 로 따로 본다. (러스트 판 comparison.txt 와 비트까지 같은지)
// - 러스트 판 src/navigation3d/tests.rs 의 같은 이름 시험과 같은 입력, 같은 기댓값을 본다.
//==============================================================================
import { Quaternion, TerrainData, Vector3 } from "../../import.js";
import * as E from "../../import.js";
import { PhysicsMath2D } from "../../src/base/physicsmath2d.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const Status = E.NavigationPathStatus3D;
const State = E.NavigationAgentState3D;
const STEP = 1 / 60;
const argumentList = process.argv.slice(2);
const testList = [];

//==============================================================================
// 시험 하나 적어 두기.
//==============================================================================
function test(name, action) {
	testList.push([name, action]);
}

//==============================================================================
// 벡터 만들기.
//==============================================================================
function vector(x, y, z) {
	return Vector3.create(x, y, z);
}

//==============================================================================
// 벡터를 배열로.
//==============================================================================
function toArray(value) {
	return [value.x, value.y, value.z];
}

//==============================================================================
// 결정론 난수. (0 이상 1 미만, 32 비트 정수 셈)
//==============================================================================
function createRandom(seed) {
	let state = seed;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

//==============================================================================
// 원본을 채우고 구운 메시. (넘긴 설정만 바꾼다)
//==============================================================================
function buildMesh(fill, options = {}) {
	const settings = new E.NavigationMeshSettings3D();
	Object.assign(settings, options);
	const source = new E.NavigationMeshSource3D();
	fill(source);
	const mesh = E.NavigationMesh3D.build(settings, source);
	check(countFailures(mesh) === 0, "온전히 나눔");
	return mesh;
}

//==============================================================================
// 온전히 나누지 못한 구역 수.
//==============================================================================
function countFailures(mesh) {
	return mesh.getSortedTiles().reduce((sum, tile) => sum + tile.data.failureCount, 0);
}

//==============================================================================
// 윗면이 y = 0 인 네모 바닥.
//==============================================================================
function addFloor(source, halfSize) {
	source.addShape(E.Box3D.makeBox(halfSize, 0.5, halfSize), vector(0, -0.5, 0));
}

//==============================================================================
// 길이 메시 위로만 가는지. (꺾이는 점마다 다음 점까지 광선이 막히지 않는지)
//==============================================================================
function checkPathOnMesh(mesh, path, filter, message) {
	for (let index = 0; index + 1 < path.points.length; ++index) {
		const point = path.points[index];
		if (point.linkId !== 0) {
			continue;
		}
		const next = path.points[index + 1].position;
		const result = mesh.raycast(new E.NavigationPoint3D(point.position, point.polygon), next, filter);
		const left = (1 - result.fraction) * Math.hypot(next.x - point.position.x, next.z - point.position.z);
		check(left < 0.0001, message + ": " + index + " 번째 토막이 막힘");
	}
}

//==============================================================================
// 바이트가 같은지.
//==============================================================================
function areBytesSame(first, second) {
	return Buffer.compare(Buffer.from(first), Buffer.from(second)) === 0;
}

// 평평한 바닥: 넓이, 곧은 길, 높이.
test("flat", () => {
	const mesh = buildMesh((source) => addFloor(source, 10));
	const filter = new E.NavigationQueryFilter3D();
	checkEqual(mesh.getTileCount(), 4, "타일 수");
	const path = mesh.findPath(vector(-8, 0, -7), vector(8, 0, 9), filter);
	checkEqual(path.status, Status.complete, "닿음");
	checkEqual(path.points.length, 2, "곧은 길");
	checkNear(path.getLength(), Math.hypot(16, 16), 1e-12, "길이");
	checkNear(path.cost, path.getLength(), 1e-9, "비용");
	// 둘레는 반지름만큼 깎인다. (칸이 맞아떨어져 정확히 0.4)
	const edge = mesh.findClosestEdge(mesh.findNearestPoint(vector(8, 0, 0), filter), 3, filter);
	checkNear(edge.distance, 1.6, 1e-9, "벽까지");
	checkNear(toArray(edge.normal), [-1, 0, 0], 1e-9, "벽의 방향");
	check(mesh.findNearestPoint(vector(30, 0, 0), filter) === null, "먼 자리");
	check(mesh.findClosestEdge(mesh.findNearestPoint(vector(0, 0, 0), filter), 3, filter) === null, "가까이에 벽이 없음");
	checkEqual(mesh.findPath(vector(30, 0, 0), vector(0, 0, 0), filter).status, Status.invalid, "면이 없는 시작");
	checkNear(toArray(mesh.findNearestPoint(vector(9.9, 0.2, 1), filter).position), [9.6, 0, 1], 1e-9, "가장자리로 붙음");
});

// 벽을 돌아가는 길의 길이가 식의 답과 가깝고, 모서리에서만 꺾인다.
test("wall", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 10);
		source.addShape(E.Box3D.makeBox(0.6, 2, 6), vector(0, 1, 0));
	});
	const filter = new E.NavigationQueryFilter3D();
	const path = mesh.findPath(vector(-5, 0, -1), vector(5, 0, -1), filter);
	checkEqual(path.status, Status.complete, "닿음");
	checkEqual(path.points.length, 4, "두 모서리에서 꺾임");
	checkNear(toArray(path.points[1].position), [-1, 0, -6.4], 1e-9, "첫 모서리");
	checkNear(toArray(path.points[2].position), [1, 0, -6.4], 1e-9, "둘째 모서리");
	checkNear(path.getLength(), 2 * Math.hypot(4, 5.4) + 2, 1e-9, "길이");
	checkPathOnMesh(mesh, path, filter, "벽 길");
	const ray = mesh.raycast(mesh.findNearestPoint(vector(-5, 0, 0), filter), vector(5, 0, 0), filter);
	check(ray.isHit, "벽에 막힘");
	checkNear(toArray(ray.position), [-1, 0, 0], 1e-9, "막힌 자리");
	checkNear(toArray(ray.normal), [-1, 0, 0], 1e-9, "막은 방향");
	const slide = mesh.moveAlongSurface(mesh.findNearestPoint(vector(-1.2, 0, 0), filter), vector(-0.5, 0, 0.5), filter);
	checkNear(toArray(slide.position), [-1, 0, 0.5], 1e-9, "벽을 따라 미끄러짐");
});

// 문: 열린 문은 지나고, 좁은 문은 못 지난다.
test("gap", () => {
	function crossGap(width, shift) {
		const mesh = buildMesh((source) => {
			addFloor(source, 6);
			source.addShape(E.Box3D.makeBox(0.3, 1.5, 3), vector(0, 1.5, -3 - width * 0.5 + shift));
			source.addShape(E.Box3D.makeBox(0.3, 1.5, 3), vector(0, 1.5, 3 + width * 0.5 + shift));
		});
		return mesh.findPath(vector(-4, 0, 0), vector(4, 0, 0), new E.NavigationQueryFilter3D()).status;
	}
	for (const shift of [0, 0.07, 0.13]) {
		// 지름 0.8 보다 좁으면 절대 못 지나고, 지름에 두 칸을 더한 폭이면 늘 지난다.
		checkEqual(crossGap(0.6, shift), Status.partial, "틈 0.6");
		checkEqual(crossGap(0.79, shift), Status.partial, "틈 0.79");
		checkEqual(crossGap(1.21, shift), Status.complete, "틈 1.21");
		checkEqual(crossGap(1.6, shift), Status.complete, "틈 1.6");
	}
});

// 비탈의 한도 앞뒤.
test("slope", () => {
	function crossSlope(degree) {
		const rise = Math.tan(degree * Math.PI / 180) * 6;
		const mesh = buildMesh((source) => source.addTriangles([-6, 0, -3, -6, 0, 3, 0, 0, 3, 0, 0, -3, 6, rise, 3, 6, rise, -3, 12, rise, 3, 12, rise, -3], [0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5, 5, 4, 6, 5, 6, 7]));
		const filter = new E.NavigationQueryFilter3D();
		const path = mesh.findPath(vector(-4, 0, 0), vector(10, rise, 0), filter);
		if (path.status === Status.complete) {
			// 면의 높이가 비탈을 따라간다.
			for (const position of mesh.samplePath(path, 0.25)) {
				const expected = Math.min(Math.max(position.x, 0), 6) * rise / 6;
				check(Math.abs(position.y - expected) < 0.12, "비탈 높이 " + position.x + ": " + position.y + " (기대 " + expected + ")");
			}
		}
		return path.status;
	}
	checkEqual(crossSlope(20), Status.complete, "20 도");
	checkEqual(crossSlope(44.9), Status.complete, "44.9 도");
	checkEqual(crossSlope(45.1), Status.partial, "45.1 도");
	checkEqual(crossSlope(60), Status.partial, "60 도");
});

// 턱 높이의 앞뒤와 천장.
test("step", () => {
	function crossStep(height) {
		const mesh = buildMesh((source) => {
			addFloor(source, 6);
			source.addShape(E.Box3D.makeBox(3, height * 0.5, 6), vector(3, height * 0.5, 0));
		});
		return mesh.findPath(vector(-4, 0, 0), vector(4, height, 0), new E.NavigationQueryFilter3D()).status;
	}
	checkEqual(crossStep(0.1), Status.complete, "턱 0.1");
	checkEqual(crossStep(0.3), Status.complete, "턱 0.3");
	checkEqual(crossStep(0.31), Status.partial, "턱 0.31");
	checkEqual(crossStep(0.6), Status.partial, "턱 0.6");
	function crossCeiling(height) {
		const mesh = buildMesh((source) => {
			addFloor(source, 6);
			source.addShape(E.Box3D.makeBox(1, 0.5, 6), vector(0, height + 0.5, 0));
		});
		return mesh.findPath(vector(-4, 0, 0), vector(4, 0, 0), new E.NavigationQueryFilter3D()).status;
	}
	checkEqual(crossCeiling(1.79), Status.partial, "천장 1.79");
	checkEqual(crossCeiling(1.8), Status.complete, "천장 1.8");
});

// 두 층을 계단으로 잇고, 겹친 층에서도 옳은 층을 고른다.
test("stairs", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 6);
		source.addShape(E.Box3D.makeBox(6, 0.15, 3), vector(0, 2.85, -3));
		for (let index = 0; index < 10; ++index) {
			source.addShape(E.Box3D.makeBox(0.2, 0.15 * (index + 1), 1), vector(-2 + index * 0.4, 0.15 * (index + 1), 1.2));
		}
		source.addShape(E.Box3D.makeBox(1, 0.15, 1.2), vector(2.8, 2.85, 1));
	});
	const filter = new E.NavigationQueryFilter3D();
	const lower = mesh.findNearestPoint(vector(-3, 0, -3), filter);
	const upper = mesh.findNearestPoint(vector(-3, 3, -3), filter);
	checkNear(lower.position.y, 0, 1e-6, "아래층");
	checkNear(upper.position.y, 3, 1e-6, "위층");
	const path = mesh.findPathBetween(lower, upper, filter);
	checkEqual(path.status, Status.complete, "계단으로 닿음");
	checkPathOnMesh(mesh, path, filter, "계단 길");
	check(path.getLength() > 12 && path.getLength() < 18, "계단 길이 " + path.getLength());
	// 나선 계단: 위에서 보아 세 바퀴가 겹친다.
	const spiral = buildMesh((source) => {
		for (let index = 0; index < 48; ++index) {
			const rotation = PhysicsMath2D.computeRotation(index * Math.PI / 8);
			source.addShape(E.Box3D.makeBox(0.75, 0.1, 1.5), vector(rotation.cosine * 3, index * 0.2, rotation.sine * 3), E.PhysicsMath3D.computeRotation(vector(0, 1, 0), 0.5 * Math.PI - index * Math.PI / 8));
		}
	});
	const end = PhysicsMath2D.computeRotation(47 * Math.PI / 8);
	const climb = spiral.findPath(vector(3, 0.1, 0), vector(end.cosine * 3, 9.5, end.sine * 3), filter);
	checkEqual(climb.status, Status.complete, "나선을 다 오름");
	check(climb.getLength() > 38 && climb.getLength() < 60, "나선 길이 " + climb.getLength());
	checkPathOnMesh(spiral, climb, filter, "나선 길");
});

// 섬 사이의 이음: 한쪽만 건너기, 끄기, 비용, 다시 붙기.
test("links", () => {
	const source = new E.NavigationMeshSource3D();
	source.addShape(E.Box3D.makeBox(4, 0.5, 4), vector(-6, 1.5, 0));
	source.addShape(E.Box3D.makeBox(4, 0.5, 4), vector(6, -0.5, 0));
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	const filter = new E.NavigationQueryFilter3D();
	const start = vector(-6, 2, 0);
	const end = vector(6, 0, 0);
	const without = mesh.findPath(start, end, filter);
	checkEqual(without.status, Status.partial, "이음이 없으면 못 감");
	checkNear(without.points[without.points.length - 1].position.x, -2.4, 1e-9, "가장 가까운 끝까지");
	const definition = new E.NavigationLinkDefinition3D(vector(-2.5, 2, 1), vector(2.5, 0, 1));
	definition.isBidirectional = false;
	const linkId = mesh.addLink(definition);
	check(mesh.isLinkConnected(linkId), "두 끝이 붙음");
	const down = mesh.findPath(start, end, filter);
	checkEqual(down.status, Status.complete, "뛰어내림");
	const linkIndex = down.points.findIndex((point) => point.linkId === linkId);
	check(linkIndex > 0, "길에 이음이 듦");
	checkNear(toArray(down.points[linkIndex].position), [-2.5, 2, 1], 1e-6, "들어가는 자리");
	checkNear(toArray(down.points[linkIndex + 1].position), [2.5, 0, 1], 1e-6, "나오는 자리");
	checkEqual(mesh.findPath(end, start, filter).status, Status.partial, "거꾸로는 못 감");
	mesh.setLinkEnabled(linkId, false);
	checkEqual(mesh.findPath(start, end, filter).status, Status.partial, "끄면 못 감");
	mesh.setLinkEnabled(linkId, true);
	// 더 싼 이음을 고른다.
	const cheap = new E.NavigationLinkDefinition3D(vector(-2.5, 2, -3), vector(2.5, 0, -3));
	cheap.cost = 0.5;
	const cheapId = mesh.addLink(cheap);
	check(mesh.findPath(start, end, filter).points.some((point) => point.linkId === cheapId), "싼 이음");
	check(mesh.removeLink(cheapId) && !mesh.removeLink(cheapId), "빼기");
	// 타일이 다시 구워지면 다시 붙는다.
	const settings = mesh.getSettings();
	const length = settings.tileSize * settings.cellSize;
	mesh.buildTile(source, Math.floor(2.5 / length), Math.floor(1 / length));
	checkEqual(mesh.findPath(start, end, filter).status, Status.complete, "다시 구운 뒤");
	mesh.removeTile(Math.floor(2.5 / length), 0);
	check(!mesh.isLinkConnected(linkId), "끝의 타일이 없으면 끊김");
	// 거리보다 훨씬 싼 이음은 지나온 다각형을 더 싸게 다시 들어가게 하지만, 길이 제자리를 돌지 않는다.
	const field = buildMesh((fieldSource) => addFloor(fieldSource, 10));
	const portal = new E.NavigationLinkDefinition3D(vector(-8.5, 0, -8.5), vector(0.5, 0, -0.5));
	portal.cost = 0.1;
	const portalId = field.addLink(portal);
	const jump = field.findPath(vector(-9, 0, -9), vector(1, 0, 1), filter);
	checkEqual(jump.status, Status.complete, "싼 이음의 길");
	check(jump.points.some((point) => point.linkId === portalId) && jump.cost < 3, "싼 이음을 탐 " + jump.cost);
	checkEqual(new Set(jump.polygons).size, jump.polygons.length, "같은 다각형을 두 번 지나지 않음");
});

// 구역마다 비용과 막기, 구역 상자.
test("areas", () => {
	const swamp = 5;
	const mesh = buildMesh((source) => {
		addFloor(source, 10);
		source.addAreaVolume(E.Box3D.makeBox(2, 1, 6), vector(0, 0, 0), Quaternion.identity(), swamp);
	});
	const filter = new E.NavigationQueryFilter3D();
	checkEqual(mesh.getPolygonArea(mesh.findNearestPoint(vector(0, 0, 0), filter).polygon), swamp, "구역 값");
	checkEqual(mesh.getPolygonArea(mesh.findNearestPoint(vector(5, 0, 0), filter).polygon), E.NavigationArea3D.walkable, "보통 땅");
	checkNear(mesh.findPath(vector(-6, 0, 0), vector(6, 0, 0), filter).getLength(), 12, 1e-9, "비용이 같으면 곧게");
	filter.setAreaCost(swamp, 2);
	checkNear(mesh.findPath(vector(-6, 0, 0), vector(6, 0, 0), filter).cost, 16, 0.4, "조금 비싸면 그대로 지남");
	filter.setAreaCost(swamp, 10);
	const around = mesh.findPath(vector(-6, 0, 0), vector(6, 0, 0), filter);
	checkNear(around.getLength(), 2 * Math.hypot(4, 6) + 4, 0.2, "많이 비싸면 돌아감");
	filter.setAreaCost(swamp, 1);
	filter.setAreaBlocked(swamp, true);
	const blocked = mesh.findPath(vector(-6, 0, 0), vector(6, 0, 0), filter);
	checkEqual(blocked.status, Status.complete, "막으면 돌아감");
	check(blocked.polygons.every((polygon) => mesh.getPolygonArea(polygon) !== swamp), "막은 구역을 밟지 않음");
	const ray = mesh.raycast(mesh.findNearestPoint(vector(-6, 0, 0), filter), vector(6, 0, 0), filter);
	checkNear(ray.position.x, -2, 1e-6, "막은 구역에서 광선이 멈춤");
	checkNear(mesh.findClosestEdge(mesh.findNearestPoint(vector(-3, 0, 0), filter), 2, filter).distance, 1, 1e-6, "막은 구역도 벽");
	// 걸을 수 없는 상자는 반지름만큼 떨어져 막는다.
	const carved = buildMesh((source) => {
		addFloor(source, 10);
		source.addAreaVolume(E.Box3D.makeBox(2, 1, 6), vector(0, 0, 0), Quaternion.identity(), E.NavigationArea3D.notWalkable);
	});
	const stop = carved.raycast(carved.findNearestPoint(vector(-6, 0, 0), filter), vector(6, 0, 0), filter);
	checkNear(stop.position.x, -2.4, 1e-6, "막은 상자와 반지름");
});

// 물리의 여섯 모양을 모두 굽는다.
test("shapes", () => {
	const heights = [];
	for (let index = 0; index < 21 * 21; ++index) {
		heights.push(0.05 * (index % 21));
	}
	const hull = E.ConvexHull3D.makeHull([vector(-1, 0, -1), vector(1, 0, -1), vector(1, 0, 1), vector(-1, 0, 1), vector(0, 2, 0)]);
	const obstacleList = [E.Sphere3D.create(vector(0, 0.5, 0), 1), E.Capsule3D.create(vector(0, 0, -1), vector(0, 0, 1), 0.8), E.Box3D.makeBox(1, 1, 1), hull];
	for (const [index, obstacle] of obstacleList.entries()) {
		const mesh = buildMesh((source) => {
			source.addShape(E.HeightField3D.create(21, 21, heights, 1, 1), vector(-10, 0, -10));
			source.addShape(obstacle, vector(0, 0.5, 0), E.PhysicsMath3D.computeRotation(vector(0, 1, 0), 0.3));
		});
		const filter = new E.NavigationQueryFilter3D();
		const path = mesh.findPath(vector(-6, 0.2, 0), vector(6, 0.8, 0), filter);
		checkEqual(path.status, Status.complete, "모양 " + index);
		check(path.points.length >= 3, "모양 " + index + " 을 돌아감");
		// 높이판의 기울기를 정확히 따라간다. (평평한 비탈은 칸 크기와 상관없이 맞다)
		for (const position of mesh.samplePath(path, 0.5)) {
			checkNear(position.y, 0.05 * (position.x + 10), 0.02, "높이판 높이");
		}
	}
	// 지형 자료로 지은 높이판도 그 땅을 따라간다.
	const terrainData = TerrainData.create({ resolution: 33, width: 32, depth: 32 });
	terrainData.raiseHeights({ x: 16, z: 16, radius: 12, strength: 2, falloff: 1 });
	const terrainMesh = buildMesh((source) => source.addShape(E.HeightField3D.createFromTerrain(terrainData), vector(-16, 0, -16)));
	const terrainPath = terrainMesh.findPath(vector(-10, 0, 0), vector(10, 0, 0), new E.NavigationQueryFilter3D());
	checkEqual(terrainPath.status, Status.complete, "지형 위의 길");
	for (const position of terrainMesh.samplePath(terrainPath, 0.5)) {
		checkNear(position.y, terrainData.readHeight(position.x + 16, position.z + 16), 0.1, "지형 높이");
	}
	// 뚫린 칸에는 면이 없다. (길이 구멍을 돌아간다)
	terrainData.paintHoles({ x: 16, z: 16, radius: 5 });
	const holedMesh = buildMesh((source) => source.addShape(E.HeightField3D.createFromTerrain(terrainData), vector(-16, 0, -16)));
	const holedPath = holedMesh.findPath(vector(-10, 0, 0), vector(10, 0, 0), new E.NavigationQueryFilter3D());
	checkEqual(holedPath.status, Status.complete, "구멍을 도는 길");
	check(holedMesh.samplePath(holedPath, 0.5).every((position) => !terrainData.isHoleAt(position.x + 16, position.z + 16)), "구멍 위를 지나지 않는다");
	const triangleMesh = E.TriangleMesh3D.create([-5, 0, -5, -5, 0, 5, 5, 0, 5, 5, 0, -5], [0, 1, 2, 0, 2, 3]);
	checkEqual(buildMesh((source) => source.addShape(triangleMesh)).findPath(vector(-4, 0, -4), vector(4, 0, 4), new E.NavigationQueryFilter3D()).status, Status.complete, "삼각형 메시");
	// 뒤집힌 삼각형은 걸을 수 없고, 두 쪽 메시면 걸을 수 있다.
	const flipped = [-5, 0, -5, 5, 0, 5, -5, 0, 5, 5, 0, -5];
	checkEqual(buildMesh((source) => source.addTriangles(flipped, [0, 1, 2, 0, 3, 1])).getPolygonCount(), 0, "뒷면");
	check(buildMesh((source) => source.addShape(E.TriangleMesh3D.create(flipped, [0, 1, 2, 0, 3, 1], true))).getPolygonCount() > 0, "두 쪽 메시");
	// 틀린 입력.
	const source = new E.NavigationMeshSource3D();
	checkEqual(source.addTriangles([0, 0, 0], [0, 1, 2]), 0, "없는 점 번호");
	checkEqual(source.addTriangles([0, 0, Number.NaN, 1, 0, 0, 0, 0, 1], [0, 1, 2]), 0, "유한하지 않은 점");
	check(source.getBounds() === null, "빈 원본");
	checkEqual(E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source).getTileCount(), 0, "빈 메시");
});

// 타일 경계를 넘어도 끊기지 않고, 타일 크기가 달라도 길이가 같다.
test("tiles", () => {
	const random = createRandom(77);
	const fill = (source) => {
		addFloor(source, 12);
		for (let index = 0; index < 14; ++index) {
			source.addShape(E.Box3D.makeBox(0.4 + random(), 2, 0.4 + random()), vector(random() * 18 - 9, 1, random() * 18 - 9), E.PhysicsMath3D.computeRotation(vector(0, 1, 0), random() * 3));
		}
	};
	const source = new E.NavigationMeshSource3D();
	fill(source);
	const filter = new E.NavigationQueryFilter3D();
	let expectedLength = 0;
	for (const tileSize of [16, 33, 64, 200]) {
		const settings = new E.NavigationMeshSettings3D();
		settings.tileSize = tileSize;
		const mesh = E.NavigationMesh3D.build(settings, source);
		checkEqual(countFailures(mesh), 0, "온전히 나눔");
		const path = mesh.findPath(vector(-11, 0, -11), vector(11, 0, 11), filter);
		checkEqual(path.status, Status.complete, "타일 " + tileSize);
		checkPathOnMesh(mesh, path, filter, "타일 " + tileSize);
		if (expectedLength === 0) {
			expectedLength = path.getLength();
		}
		check(Math.abs(path.getLength() - expectedLength) < expectedLength * 0.03, "타일 " + tileSize + " 길이 " + path.getLength() + " (기대 " + expectedLength + ")");
	}
	// 울퉁불퉁한 땅의 타일 경계도 이어진다.
	const hills = buildMesh((source) => {
		const heights = [];
		for (let index = 0; index < 31 * 31; ++index) {
			heights.push(random() * 0.7);
		}
		source.addShape(E.HeightField3D.create(31, 31, heights, 1, 1), vector(-15, 0, -15));
	}, { tileSize: 16 });
	for (let index = 0; index < 20; ++index) {
		const path = hills.findPath(vector(random() * 28 - 14, 0.3, random() * 28 - 14), vector(random() * 28 - 14, 0.3, random() * 28 - 14), filter);
		checkEqual(path.status, Status.complete, "언덕 " + index);
	}
});

// 하나만 다시 구운 결과가 전체를 다시 구운 것과 바이트까지 같다.
test("rebuild", () => {
	const random = createRandom(5);
	const source = new E.NavigationMeshSource3D();
	const heights = [];
	for (let index = 0; index < 25 * 25; ++index) {
		heights.push(random() * 0.4);
	}
	source.addShape(E.HeightField3D.create(25, 25, heights, 1, 1), vector(-12, 0, -12));
	const obstacleList = [];
	for (let index = 0; index < 12; ++index) {
		obstacleList.push(source.addShape(E.Box3D.makeBox(0.3 + random(), 1.5, 0.3 + random()), vector(random() * 20 - 10, 1, random() * 20 - 10)));
	}
	const settings = new E.NavigationMeshSettings3D();
	settings.tileSize = 32;
	const mesh = E.NavigationMesh3D.build(settings, source);
	source.takeChangedBounds();
	for (let round = 0; round < 6; ++round) {
		// 장애물 하나를 옮기거나 빼고 닿은 타일만 나눠 굽는다.
		if (round < 4) {
			check(source.setTransform(obstacleList[round], vector(random() * 20 - 10, 1, random() * 20 - 10), E.PhysicsMath3D.computeRotation(vector(0, 1, 0), random() * 3)), "옮김");
		}
		else {
			check(source.remove(obstacleList[round]), "뺌");
		}
		const builder = new E.NavigationMeshBuilder3D(mesh, source.takeChangedBounds());
		let stepCount = 0;
		while (!builder.step(mesh, source, 2)) {
			stepCount += 1;
		}
		check(stepCount > 0, "여러 번에 나눠 구움");
		checkEqual(builder.getProgress(), 1, "다 구움");
		check(areBytesSame(mesh.toBytes(), E.NavigationMesh3D.build(settings, source).toBytes()), "전체를 다시 구운 것과 같음 " + round);
	}
	// 옛 다각형 번호는 무효가 된다.
	const filter = new E.NavigationQueryFilter3D();
	const point = mesh.findNearestPoint(vector(1, 0, 1), filter);
	check(mesh.isPolygonValid(point.polygon), "살아 있는 번호");
	mesh.buildTile(source, 0, 0);
	check(!mesh.isPolygonValid(point.polygon), "다시 구우면 무효");
	check(mesh.raycast(point, vector(0, 0, 0), filter) === null, "무효 번호의 광선");
	check(!source.remove(999) && !source.setTransform(999, vector(0, 0, 0), Quaternion.identity()), "없는 번호");
});

// 저장하고 읽으면 같다. 틀린 바이트는 받지 않는다.
test("bytes", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 9);
		source.addShape(E.Sphere3D.create(vector(0, 0, 0), 2), vector(3, 0, 1));
		source.addAreaVolume(E.Box3D.makeBox(1, 1, 1), vector(-3, 0, 0), Quaternion.identity(), 7);
	});
	mesh.addLink(new E.NavigationLinkDefinition3D(vector(-8, 0, -8), vector(8, 0, 8)));
	const bytes = mesh.toBytes();
	const loaded = E.NavigationMesh3D.fromBytes(bytes);
	check(loaded !== null, "읽음");
	check(areBytesSame(loaded.toBytes(), bytes), "다시 쓰면 같음");
	const filter = new E.NavigationQueryFilter3D();
	const first = mesh.findPath(vector(-7, 0, -5), vector(8, 0, 6), filter);
	const second = loaded.findPath(vector(-7, 0, -5), vector(8, 0, 6), filter);
	checkEqual(first.points.length, second.points.length, "길의 점 수");
	for (let index = 0; index < first.points.length; ++index) {
		check(first.points[index].position.equals(second.points[index].position), "길의 점 " + index);
	}
	check(E.NavigationMesh3D.fromBytes(bytes.slice(0, bytes.length - 1)) === null, "잘린 바이트");
	check(E.NavigationMesh3D.fromBytes(new Uint8Array(0)) === null, "빈 바이트");
	const broken = bytes.slice();
	broken[4] = 99;
	check(E.NavigationMesh3D.fromBytes(broken) === null, "다른 버전");
	// 아무 바이트나 망가뜨려도 던지지 않는다.
	const random = createRandom(3);
	for (let index = 0; index < 300; ++index) {
		const noisy = bytes.slice();
		noisy[Math.floor(random() * noisy.length)] = Math.floor(random() * 256);
		E.NavigationMesh3D.fromBytes(noisy);
	}
});

// 무작위 장면 수백 개: 나누기에 실패하지 않고, 길이 벽을 지나지 않고 메시 위로만 간다.
test("random", () => {
	const random = createRandom(2026);
	const filter = new E.NavigationQueryFilter3D();
	filter.searchHalfExtents = vector(1, 0.9, 1);
	let pathCount = 0;
	let completeCount = 0;
	for (let scene = 0; scene < 200; ++scene) {
		const settings = new E.NavigationMeshSettings3D();
		settings.agentRadius = [0.4, 0.3, 0.5][scene % 3];
		settings.tileSize = [64, 24, 40, 16][scene % 4];
		const source = new E.NavigationMeshSource3D();
		const heights = [];
		for (let index = 0; index < 17 * 17; ++index) {
			heights.push(scene % 2 === 1 ? random() * 0.5 : 0);
		}
		source.addShape(E.HeightField3D.create(17, 17, heights, 1, 1), vector(-8, 0, -8));
		const boxList = [];
		const boxCount = 3 + Math.floor(random() * 16);
		for (let index = 0; index < boxCount; ++index) {
			const box = { x: random() * 16 - 8, z: random() * 16 - 8, turn: random() * 3, halfWidth: 0.05 + random() * 1.2, halfDepth: 0.05 + random() * 1.2 };
			boxList.push(box);
			source.addShape(E.Box3D.makeBox(box.halfWidth, 3, box.halfDepth), vector(box.x, 1, box.z), E.PhysicsMath3D.computeRotation(vector(0, 1, 0), box.turn));
		}
		const mesh = E.NavigationMesh3D.build(settings, source);
		checkEqual(countFailures(mesh), 0, "장면 " + scene + " 온전히 나눔");
		for (let query = 0; query < 4; ++query) {
			const start = mesh.findNearestPoint(vector(random() * 14 - 7, 0.2, random() * 14 - 7), filter);
			const end = mesh.findNearestPoint(vector(random() * 14 - 7, 0.2, random() * 14 - 7), filter);
			if (start === null || end === null) {
				continue;
			}
			const path = mesh.findPathBetween(start, end, filter);
			pathCount += 1;
			completeCount += path.status === Status.complete ? 1 : 0;
			checkPathOnMesh(mesh, path, filter, "장면 " + scene + " 길 " + query);
			for (let index = 1; index < path.points.length; ++index) {
				for (const box of boxList) {
					check(!isSegmentInBox(path.points[index - 1].position, path.points[index].position, box), "장면 " + scene + " 길 " + query + " 이 벽을 지남");
				}
			}
		}
	}
	check(pathCount > 700 && completeCount > pathCount * 0.9, "찾은 길 " + completeCount + " / " + pathCount);
});

//==============================================================================
// 위에서 보아 선분이 돌린 상자를 지나는지.
//==============================================================================
function isSegmentInBox(start, end, box) {
	const rotation = PhysicsMath2D.computeRotation(box.turn);
	const toLocal = (point) => {
		const x = point.x - box.x;
		const z = point.z - box.z;
		return [rotation.cosine * x - rotation.sine * z, rotation.sine * x + rotation.cosine * z];
	};
	const from = toLocal(start);
	const to = toLocal(end);
	const half = [box.halfWidth, box.halfDepth];
	let low = 0;
	let high = 1;
	for (let axis = 0; axis < 2; ++axis) {
		const direction = to[axis] - from[axis];
		if (Math.abs(direction) < 1e-12) {
			if (Math.abs(from[axis]) >= half[axis]) {
				return false;
			}
			continue;
		}
		const first = (-half[axis] - from[axis]) / direction;
		const second = (half[axis] - from[axis]) / direction;
		low = Math.max(low, Math.min(first, second));
		high = Math.min(high, Math.max(first, second));
	}
	return low < high;
}

// 반지름이 0 이면 깎이지 않은 턱이 구역 안에 넓이 없는 틈으로 남는다. 그래도 온전히 나눈다.
test("zeroradius", () => {
	const random = createRandom(31);
	const filter = new E.NavigationQueryFilter3D();
	for (let scene = 0; scene < 40; ++scene) {
		const mesh = buildMesh((source) => {
			addFloor(source, 7);
			for (let index = 0; index < 8; ++index) {
				const box = E.Box3D.makeBox(0.5 + random() * 2, 0.1 + random() * 0.3, 0.5 + random() * 2);
				const position = vector(random() * 12 - 6, random() * 0.6, random() * 12 - 6);
				source.addShape(box, position, E.PhysicsMath3D.computeEulerRotation(random() * 0.7 - 0.35, random() * 6, random() * 0.7 - 0.35));
			}
		}, { agentRadius: 0, tileSize: [64, 20][scene % 2] });
		for (let query = 0; query < 4; ++query) {
			const start = vector(random() * 12 - 6, 0.5, random() * 12 - 6);
			const end = vector(random() * 12 - 6, 0.5, random() * 12 - 6);
			checkPathOnMesh(mesh, mesh.findPath(start, end, filter), filter, "반지름 0 장면 " + scene);
		}
	}
});

// 무작위 자리는 메시 위에 고르게 놓인다.
test("randompoint", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 8);
		source.addShape(E.Box3D.makeBox(2, 2, 2), vector(4, 1, 4));
	}, { minimumRegionArea: 20 });
	const filter = new E.NavigationQueryFilter3D();
	const random = createRandom(9);
	let leftCount = 0;
	for (let index = 0; index < 2000; ++index) {
		const point = mesh.findRandomPoint(random(), random(), filter);
		check(mesh.isPolygonValid(point.polygon), "살아 있는 다각형");
		check(!(Math.abs(point.position.x - 4) < 2.39 && Math.abs(point.position.z - 4) < 2.39), "상자 안이 아님");
		leftCount += point.position.x < 0 ? 1 : 0;
	}
	// 왼쪽 절반의 넓이의 비. (전체 15.2 x 15.2 에서 상자 4.8 x 4.8 을 뺀 것)
	checkNear(leftCount / 2000, 0.5 * 15.2 * 15.2 / (15.2 * 15.2 - 4.8 * 4.8), 0.03, "고르게");
	check(new E.NavigationMesh3D(new E.NavigationMeshSettings3D()).findRandomPoint(0.5, 0.5, filter) === null, "빈 메시");
});

//==============================================================================
// 무리를 만들고 끝까지 돌리며 가장 큰 겹침을 재기.
//==============================================================================
function runCrowd(mesh, routeList, stepCount) {
	const crowd = new E.NavigationCrowd3D();
	const agentList = routeList.map(([start, end]) => {
		const definition = new E.NavigationAgentDefinition3D();
		definition.position = start;
		const agent = crowd.getAgent(crowd.addAgent(definition));
		agent.setTarget(end);
		return agent;
	});
	const filter = new E.NavigationQueryFilter3D();
	filter.searchHalfExtents = vector(0.01, 1, 0.01);
	let overlap = 0;
	for (let step = 0; step < stepCount; ++step) {
		crowd.update(mesh, STEP);
		const positionList = agentList.map((agent) => agent.getPosition());
		for (let first = 0; first < positionList.length; ++first) {
			for (let second = first + 1; second < positionList.length; ++second) {
				const distance = Math.hypot(positionList[first].x - positionList[second].x, positionList[first].z - positionList[second].z);
				overlap = Math.max(overlap, agentList[first].getRadius() + agentList[second].getRadius() - distance);
			}
		}
		if (step % 60 === 0) {
			for (const position of positionList) {
				check(mesh.findNearestPoint(position, filter) !== null, "늘 메시 위");
			}
		}
	}
	return { crowd, agentList, overlap };
}

// 에이전트 수십이 서로 겹치지 않고 엇갈려 지나간다.
test("crowd", () => {
	const mesh = buildMesh((source) => addFloor(source, 15));
	// 원 위에서 모두 맞은편으로.
	const circleList = [];
	for (let index = 0; index < 32; ++index) {
		const rotation = PhysicsMath2D.computeRotation(index * Math.PI / 16);
		circleList.push([vector(rotation.cosine * 10, 0, rotation.sine * 10), vector(-rotation.cosine * 10, 0, -rotation.sine * 10)]);
	}
	const circle = runCrowd(mesh, circleList, 1200);
	check(circle.overlap < 0.04, "원: 겹침 " + circle.overlap);
	circle.agentList.forEach((agent, index) => {
		checkEqual(agent.getState(), State.arrived, "원: 다 옴 " + index);
		check(agent.getPosition().distance(circleList[index][1]) < 0.5, "원: 제자리 " + index);
	});
	// 마주 오는 두 무리.
	const crossList = [];
	for (let index = 0; index < 32; ++index) {
		const side = index < 16 ? 1 : -1;
		const row = (Math.floor(index / 4) % 4 - 1.5) * 1.6;
		const column = 6 + (index % 4) * 1.6;
		crossList.push([vector(-side * column, 0, row), vector(side * (17.8 - column), 0, row)]);
	}
	const cross = runCrowd(mesh, crossList, 1500);
	check(cross.overlap < 0.04, "두 무리: 겹침 " + cross.overlap);
	cross.agentList.forEach((agent, index) => {
		check(agent.getPosition().distance(crossList[index][1]) < 0.6, "두 무리: 제자리 " + index + " " + agent.getPosition().distance(crossList[index][1]));
	});
	// 여럿이 한자리로 가면 둘레에 모여 선다.
	const gatherList = [];
	for (let index = 0; index < 20; ++index) {
		gatherList.push([vector(-10 + (index % 5) * 1.2, 0, -3 + Math.floor(index / 5) * 1.5), vector(6, 0, 0)]);
	}
	const gather = runCrowd(mesh, gatherList, 3000);
	check(gather.overlap < 0.04, "모이기: 겹침 " + gather.overlap);
	gather.agentList.forEach((agent, index) => {
		checkEqual(agent.getState(), State.arrived, "모이기: 다 옴 " + index);
		check(agent.getPosition().distance(vector(6, 0, 0)) < 4, "모이기: 둘레 " + index);
	});
});

// 좁은 문으로 몰려도 다 지나가고, 우선순위가 높은 쪽은 비키지 않는다.
test("crowddoor", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 12);
		source.addShape(E.Box3D.makeBox(0.5, 2, 5.5), vector(0, 1, -6.5));
		source.addShape(E.Box3D.makeBox(0.5, 2, 5.5), vector(0, 1, 6.5));
	});
	const routeList = [];
	for (let index = 0; index < 16; ++index) {
		routeList.push([vector(-10 + (index % 4) * 1.4, 0, -3 + Math.floor(index / 4) * 2), vector(4.5 + (index % 4) * 1.8, 0, -3 + Math.floor(index / 4) * 2)]);
	}
	const door = runCrowd(mesh, routeList, 1500);
	check(door.overlap < 0.05, "문: 겹침 " + door.overlap);
	door.agentList.forEach((agent, index) => {
		check(agent.getPosition().x > 3, "문: 지나감 " + index);
	});
	const crowd = new E.NavigationCrowd3D();
	const definition = new E.NavigationAgentDefinition3D();
	definition.position = vector(-8, 0, 9);
	definition.avoidancePriority = 10;
	const leader = crowd.getAgent(crowd.addAgent(definition));
	definition.position = vector(-2, 0, 9);
	definition.avoidancePriority = 50;
	const other = crowd.getAgent(crowd.addAgent(definition));
	leader.setTarget(vector(-2, 0, 9));
	other.setTarget(vector(-8, 0, 9));
	let leaderDrift = 0;
	let otherDrift = 0;
	for (let step = 0; step < 200; ++step) {
		crowd.update(mesh, STEP);
		leaderDrift = Math.max(leaderDrift, Math.abs(leader.getPosition().z - 9));
		otherDrift = Math.max(otherDrift, Math.abs(other.getPosition().z - 9));
	}
	check(leaderDrift < 0.15 && otherDrift > 0.5, "우선순위: " + leaderDrift + " / " + otherDrift);
});

// 좁은 복도(메시의 너비 0.4)에 선 에이전트가 넓은 데로 비켜 섰다가 돌아온다. (켠 에이전트만)
test("crowdyield", () => {
	const mesh = buildMesh((source) => {
		source.addShape(E.Box3D.makeBox(8, 0.5, 0.6), vector(0, -0.5, 0));
		source.addShape(E.Box3D.makeBox(2, 0.5, 3), vector(-9, -0.5, 0));
		source.addShape(E.Box3D.makeBox(2, 0.5, 3), vector(9, -0.5, 0));
	});
	const runCorridor = (blockerList, walkerList, isYieldEnabled, stepCount, priority = 50) => {
		const crowd = new E.NavigationCrowd3D();
		const definition = new E.NavigationAgentDefinition3D();
		const add = ([start, target]) => {
			definition.position = start;
			const agent = crowd.getAgent(crowd.addAgent(definition));
			if (target !== null) {
				agent.setTarget(target);
			}
			return agent;
		};
		definition.avoidancePriority = priority;
		const blockers = blockerList.map(add);
		definition.avoidancePriority = 50;
		blockers.forEach((agent) => agent.setYieldEnabled(isYieldEnabled));
		for (let step = 0; step < 240; ++step) {
			crowd.update(mesh, STEP);
		}
		const homeList = blockers.map((agent) => agent.getPosition());
		const stateList = blockers.map((agent) => agent.getState());
		const walkers = walkerList.map(add);
		const everyone = [...blockers, ...walkers];
		let overlap = 0;
		let yieldSteps = 0;
		for (let step = 0; step < stepCount; ++step) {
			crowd.update(mesh, STEP);
			yieldSteps += blockers.some((agent) => agent.isYielding()) ? 1 : 0;
			for (let first = 0; first < everyone.length; ++first) {
				for (let second = first + 1; second < everyone.length; ++second) {
					const offset = everyone[first].getPosition().distance(everyone[second].getPosition());
					overlap = Math.max(overlap, 0.8 - offset);
				}
			}
		}
		const driftList = blockers.map((agent, index) => agent.getPosition().distance(homeList[index]));
		const isStateKept = blockers.every((agent, index) => agent.getState() === stateList[index] && !agent.isYielding());
		return { crowd, blockers, walkers, overlap, yieldSteps, driftList, isStateKept };
	};
	const walker = [vector(-9, 0, 0), vector(9, 0, 1.5)];
	// 끈 채로는 전처럼 막는다.
	const off = runCorridor([[vector(0, 0, 0), null]], [walker], false, 1200, 10);
	check(off.walkers[0].getPosition().x < 0 && off.yieldSteps === 0, "끄면 막힘 " + toArray(off.walkers[0].getPosition()));
	check(off.driftList[0] < 0.01, "끄면 제자리 " + off.driftList);
	const ahead = runCorridor([[vector(0, 0, 0), null]], [walker], true, 2400, 10);
	check(ahead.walkers[0].getPosition().x > 7 && ahead.yieldSteps > 0, "우선순위가 높아도 비켜 줌 " + toArray(ahead.walkers[0].getPosition()));
	check(ahead.driftList[0] < 0.15 && ahead.isStateKept, "우선순위가 높아도 돌아옴 " + ahead.driftList);
	// 목표 없이 선 에이전트, 다 와서 선 에이전트, 줄지어 선 에이전트 셋.
	for (const [name, blockerList] of [["목표 없음", [[vector(0, 0, 0), null]]], ["다 옴", [[vector(-3, 0, 0), vector(1, 0, 0)]]], ["줄", [[vector(0, 0, 0), null], [vector(1.5, 0, 0), null], [vector(3, 0, 0), null]]]]) {
		const result = runCorridor(blockerList, [walker], true, 2400);
		checkEqual(result.walkers[0].getState(), State.arrived, name + ": 지나감 " + toArray(result.walkers[0].getPosition()));
		check(result.overlap < 0.05, name + ": 겹침 " + result.overlap);
		check(result.driftList.every((drift) => drift < 0.15), name + ": 돌아옴 " + result.driftList);
		check(result.isStateKept && result.yieldSteps > 0, name + ": 상태 " + result.blockers.map((agent) => agent.getState()));
	}
	// 여럿이 잇달아 와도 다 지나간 뒤에 돌아온다.
	const many = runCorridor([[vector(0, 0, 0), null]], [0, 1, 2, 3, 4].map((index) => [vector(-10 + index % 2, 0, index - 2), vector(8.6 + index % 2, 0, index - 2)]), true, 2400);
	many.walkers.forEach((agent, index) => {
		check(agent.getPosition().x > 7, "여럿: 지나감 " + index + " " + toArray(agent.getPosition()));
	});
	check(many.driftList[0] < 0.15 && many.isStateKept, "여럿: 돌아옴 " + many.driftList);
	// 선 자리가 남의 목표면 내주고 그 앞에 선다. (주고받기를 되풀이하지 않는다)
	const taken = runCorridor([[vector(0, 0, 0), null]], [[vector(-9, 0, 0), vector(0, 0, 0)]], true, 2400);
	check(Math.abs(taken.walkers[0].getPosition().x) < 0.15 && !taken.blockers[0].isYielding(), "내준 자리 " + toArray(taken.walkers[0].getPosition()));
	check(taken.driftList[0] > 0.7 && taken.driftList[0] < 1.2, "그 앞에 섬 " + taken.driftList);
	// 비키는 중에 새 목표를 주면 그리로 간다.
	const order = runCorridor([[vector(0, 0, 0), null]], [walker], true, 200);
	check(order.blockers[0].isYielding(), "비키는 중");
	order.blockers[0].setTarget(vector(9, 0, -2));
	checkEqual(order.blockers[0].isYielding(), false, "새 목표는 비키기를 그만둔다");
	for (let step = 0; step < 900; ++step) {
		order.crowd.update(mesh, STEP);
	}
	check(order.blockers[0].getPosition().distance(vector(9, 0, -2)) < 0.3, "새 목표에 감 " + toArray(order.blockers[0].getPosition()));
});

// 비켜 선 동안 메시를 다시 구워 있던 자리의 다각형 번호가 바뀌어도 그 자리로 돌아온다.
test("crowdyieldrebuild", () => {
	const source = new E.NavigationMeshSource3D();
	const corridorId = source.addShape(E.Box3D.makeBox(8, 0.5, 0.6), vector(0, -0.5, 0));
	source.addShape(E.Box3D.makeBox(2, 0.5, 3), vector(9, -0.5, 0));
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	const crowd = new E.NavigationCrowd3D();
	const definition = new E.NavigationAgentDefinition3D();
	const guard = crowd.getAgent(crowd.addAgent(definition));
	guard.setYieldEnabled(true);
	definition.position = vector(-7, 0, 0);
	const walker = crowd.getAgent(crowd.addAgent(definition));
	walker.setTarget(vector(9, 0, 2));
	let rebuildCount = 0;
	for (let step = 0; step < 2400; ++step) {
		if (guard.isYielding() && step % 50 === 0) {
			source.takeChangedBounds();
			source.setTransform(corridorId, vector(0, -0.5, 0), Quaternion.identity());
			const builder = new E.NavigationMeshBuilder3D(mesh, source.takeChangedBounds());
			while (!builder.step(mesh, source, 16)) {
				// 다 구울 때까지.
			}
			rebuildCount += 1;
		}
		crowd.update(mesh, STEP);
	}
	check(rebuildCount > 2, "비키는 동안 다시 구움 " + rebuildCount);
	check(walker.getPosition().x > 7, "지나감 " + toArray(walker.getPosition()));
	check(guard.getPosition().distance(vector(0, 0, 0)) < 0.15 && !guard.isYielding(), "돌아옴 " + toArray(guard.getPosition()));
});

// 새 목표의 길을 기다리는 에이전트는 비킬 상대가 되지 않아 목표를 잃지 않는다.
test("crowdyieldwaiting", () => {
	const mesh = buildMesh((source) => {
		source.addShape(E.Box3D.makeBox(8, 0.5, 0.6), vector(0, -0.5, 0));
		source.addShape(E.Box3D.makeBox(2, 0.5, 3), vector(9, -0.5, 0));
		source.addShape(E.Box3D.makeBox(10, 0.5, 10), vector(0, -0.5, 40));
	});
	const goal = vector(9, 0, -1.5);
	for (let when = 50; when < 58; ++when) {
		const crowd = new E.NavigationCrowd3D();
		const definition = new E.NavigationAgentDefinition3D();
		definition.position = vector(-3, 0, 0);
		const guard = crowd.getAgent(crowd.addAgent(definition));
		guard.setYieldEnabled(true);
		guard.setTarget(vector(1, 0, 0));
		// 다른 방에서 걸음마다 목표를 바꿔 길 찾기 차례를 채우는 무리.
		const chaserList = [];
		for (let index = 0; index < 40; ++index) {
			definition.position = vector(-9 + index % 10 * 2, 0, 32 + Math.floor(index / 10) * 4);
			chaserList.push(crowd.getAgent(crowd.addAgent(definition)));
		}
		for (let step = 0; step < 240; ++step) {
			crowd.update(mesh, STEP);
		}
		definition.position = vector(-0.5, 0, 0);
		crowd.getAgent(crowd.addAgent(definition)).setTarget(vector(9, 0, 1.5));
		for (let step = 0; step < 900; ++step) {
			chaserList.forEach((chaser) => chaser.setTarget(vector(9 * Math.cos(step / 100), 0, 40 + 9 * Math.sin(step / 100))));
			if (step === when) {
				guard.setTarget(goal);
			}
			crowd.update(mesh, STEP);
		}
		check(guard.getPosition().distance(goal) < 1, `새 목표에 감 (${when}) ` + toArray(guard.getPosition()));
	}
});

// 비싼 구역은 곧게 보여도 돌아간다.
test("crowdarea", () => {
	const mud = 3;
	const mesh = buildMesh((source) => {
		addFloor(source, 12);
		source.addAreaVolume(E.Box3D.makeBox(3, 2, 9), vector(0, 0, 3), Quaternion.identity(), mud);
	});
	const crowd = new E.NavigationCrowd3D();
	const definition = new E.NavigationAgentDefinition3D();
	definition.position = vector(-8, 0, 0);
	definition.filter.setAreaCost(mud, 10);
	const agent = crowd.getAgent(crowd.addAgent(definition));
	agent.setTarget(vector(8, 0, 0));
	for (let step = 0; step < 900; ++step) {
		crowd.update(mesh, STEP);
		const position = agent.getPosition();
		check(Math.abs(position.x) > 2.8 || position.z < -5.8, "비싼 구역을 밟지 않음 " + toArray(position));
	}
	checkEqual(agent.getState(), State.arrived, "비싼 구역을 돌아서 옴");
});

// 밀려나 타일 네 개가 만나는 자리의 건너편에 서도 빙 돌아가지 않는다. (남은 길이를 새로 찾은 길과 견준다)
test("crowddetour", () => {
	const mesh = buildMesh((source) => addFloor(source, 15));
	const crowd = new E.NavigationCrowd3D();
	const definition = new E.NavigationAgentDefinition3D();
	const filter = new E.NavigationQueryFilter3D();
	const agentList = [];
	for (let index = 0; index < 32; ++index) {
		const rotation = PhysicsMath2D.computeRotation(index * Math.PI / 16);
		definition.position = vector(rotation.cosine * 9, 0, rotation.sine * 9);
		const agent = crowd.getAgent(crowd.addAgent(definition));
		agent.setTarget(vector(-rotation.cosine * 9, 0, -rotation.sine * 9));
		agentList.push(agent);
	}
	let detour = 0;
	for (let step = 0; step < 900; ++step) {
		crowd.update(mesh, STEP);
		for (const agent of step % 10 === 0 ? agentList : []) {
			if (agent.getState() === State.walking) {
				detour = Math.max(detour, agent.getRemainingDistance() - mesh.findPath(agent.getPosition(), agent.getTarget(), filter).getLength());
			}
		}
	}
	check(detour < 1, "돌아가는 길 " + detour);
});

// 돌린 상자들 사이의 격자 자리에서: 길은 지나온 다각형들의 비용보다 길지 않고, 광선은 거꾸로 쏘아도 똑같이 닿는다.
test("gridpoints", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 12);
		for (let index = 0; index < 9; ++index) {
			const rotation = E.PhysicsMath3D.computeRotation(vector(0, 1, 0), index * 0.7);
			source.addShape(E.Box3D.makeBox(0.5 + index * 0.2, 1, 0.6), vector((index % 3 - 1) * 7 + index * 0.3, 1, (Math.floor(index / 3) - 1) * 7), rotation);
		}
	});
	const filter = new E.NavigationQueryFilter3D();
	const pointList = [];
	for (let row = -11; row <= 11; ++row) {
		for (let column = -11; column <= 11; ++column) {
			const point = mesh.findNearestPoint(vector(column, 0, row), filter);
			if (point !== null && Math.hypot(point.position.x - column, point.position.z - row) < 0.000001) {
				pointList.push(point);
			}
		}
	}
	check(pointList.length > 300, "자리 수 " + pointList.length);
	for (let first = 0; first < pointList.length; ++first) {
		const start = pointList[first];
		const path = mesh.findPath(start.position, pointList[(first * 37 + 11) % pointList.length].position, filter);
		check(path.getLength() <= path.cost + 0.000001, "길이 " + path.getLength() + ", 비용 " + path.cost + ": " + toArray(start.position));
		for (let step = 1; step <= 60; ++step) {
			const end = pointList[(first + step) % pointList.length];
			const isHit = mesh.raycast(start, end.position, filter).isHit;
			checkEqual(mesh.raycast(end, start.position, filter).isHit, isHit, "광선 " + toArray(start.position) + " / " + toArray(end.position));
		}
	}
});

// 벽 모서리를 돌기 바로 앞에서 출발해도 모서리에 걸려 멈추지 않는다.
test("crowdcorner", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 8);
		source.addShape(E.Box3D.makeBox(2, 1, 2), vector(0, 1, 0));
	});
	const corner = mesh.findPath(vector(4, 0, 0), vector(0, 0, -4), new E.NavigationQueryFilter3D()).points[1].position;
	checkNear(toArray(corner), [2.4, 0, -2.4], 1e-9, "모서리 자리");
	// 번호마다 비켜 가는 쪽이 조금씩 다르다.
	for (let agentId = 1; agentId <= 17; ++agentId) {
		const definition = new E.NavigationAgentDefinition3D();
		definition.position = vector(corner.x, 0, corner.z + 0.012);
		const crowd = new E.NavigationCrowd3D();
		while (crowd.addAgent(definition) < agentId) {
			crowd.removeAgent(crowd.getAgentIds()[0]);
		}
		const agent = crowd.getAgent(agentId);
		agent.setTarget(vector(-2, 0, corner.z));
		for (let step = 0; step < 240; ++step) {
			crowd.update(mesh, STEP);
		}
		checkEqual(agent.getState(), State.arrived, "모서리 " + agentId + ": " + toArray(agent.getPosition()));
	}
});

// 이음을 건너고, 길이 막히면 다시 찾고, 목표를 바꾸고 지운다.
test("crowdpath", () => {
	const source = new E.NavigationMeshSource3D();
	source.addShape(E.Box3D.makeBox(4, 0.5, 4), vector(-6, 1.5, 0));
	source.addShape(E.Box3D.makeBox(4, 0.5, 4), vector(6, -0.5, 0));
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	const linkId = mesh.addLink(new E.NavigationLinkDefinition3D(vector(-2.5, 2, 1), vector(2.5, 0, 1)));
	const crowd = new E.NavigationCrowd3D();
	const definition = new E.NavigationAgentDefinition3D();
	definition.position = vector(-8, 2, 0);
	const agent = crowd.getAgent(crowd.addAgent(definition));
	checkEqual(agent.getState(), State.idle, "처음");
	agent.setTarget(vector(7, 0, -2));
	checkEqual(agent.getState(), State.waiting, "기다림");
	let isCrossed = false;
	for (let step = 0; step < 480; ++step) {
		crowd.update(mesh, STEP);
		if (agent.getState() === State.crossingLink) {
			isCrossed = true;
			checkEqual(agent.getLinkId(), linkId, "건너는 이음");
			checkNear(toArray(agent.getLinkEnd()), [2.5, 0, 1], 1e-6, "나오는 자리");
		}
	}
	check(isCrossed, "이음을 건넘");
	checkEqual(agent.getState(), State.arrived, "건너서 다 옴");
	checkNear(toArray(agent.getPosition()), [7, 0, -2], 0.11, "목표 자리");
	// 이음을 끄면 가장 가까운 데까지만.
	mesh.setLinkEnabled(linkId, false);
	agent.setTarget(vector(-8, 2, 0));
	for (let step = 0; step < 300; ++step) {
		crowd.update(mesh, STEP);
	}
	check(agent.isPathPartial() && agent.getPosition().x > 2, "못 가는 목표");
	// 다시 켜면 스스로 길을 다시 찾는다.
	mesh.setLinkEnabled(linkId, true);
	for (let step = 0; step < 480; ++step) {
		crowd.update(mesh, STEP);
	}
	checkNear(toArray(agent.getPosition()), [-8, 2, 0], 0.11, "이음이 켜져 돌아감");
	agent.clearTarget();
	crowd.update(mesh, STEP);
	checkEqual(agent.getState(), State.idle, "목표를 지움");
	agent.setTarget(vector(50, 0, 50));
	crowd.update(mesh, STEP);
	checkEqual(agent.getState(), State.unreachable, "면이 없는 목표");

	// 걷는 중에 벽이 생기면 돌아간다.
	const field = new E.NavigationMeshSource3D();
	addFloor(field, 10);
	const fieldMesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), field);
	const walkers = new E.NavigationCrowd3D();
	definition.position = vector(-8, 0, 0);
	const walker = walkers.getAgent(walkers.addAgent(definition));
	walker.setTarget(vector(8, 0, 0));
	for (let step = 0; step < 60; ++step) {
		walkers.update(fieldMesh, STEP);
	}
	field.takeChangedBounds();
	field.addShape(E.Box3D.makeBox(0.5, 2, 6), vector(1, 1, 0));
	const builder = new E.NavigationMeshBuilder3D(fieldMesh, field.takeChangedBounds());
	let farthest = 0;
	for (let step = 0; step < 600; ++step) {
		builder.step(fieldMesh, field, 1);
		walkers.update(fieldMesh, STEP);
		farthest = Math.max(farthest, Math.abs(walker.getPosition().z));
	}
	check(farthest > 6.2, "새 벽을 돌아감 " + farthest);
	checkNear(toArray(walker.getPosition()), [8, 0, 0], 0.11, "돌아서 다 옴");
	check(walkers.removeAgent(walker.getId()) && !walkers.removeAgent(walker.getId()), "빼기");
	checkEqual(walkers.getAgentIds().length, 0, "빈 무리");
});

// 물리의 캐릭터 컨트롤러가 무리의 속도를 받아 비탈과 벽을 지나간다.
test("crowdcontroller", () => {
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
	const source = new E.NavigationMeshSource3D();
	const bodyId = world.createBody(new E.BodyDefinition3D());
	const shapeList = [
		[E.Box3D.makeOffsetBox(12, 0.5, 12, vector(0, -0.5, 0), Quaternion.identity())],
		[E.Box3D.makeOffsetBox(0.5, 2, 5, vector(0, 1, 2), Quaternion.identity())],
		[E.Box3D.makeOffsetBox(3, 0.2, 3, vector(5, 0.1, -2), E.PhysicsMath3D.computeRotation(vector(0, 0, 1), 0.1))],
	];
	for (const [shape] of shapeList) {
		world.createShape(bodyId, new E.ShapeDefinition3D(), shape);
		source.addShape(shape);
	}
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	const crowd = new E.NavigationCrowd3D();
	const walkerList = [];
	for (let index = 0; index < 6; ++index) {
		const definition = new E.NavigationAgentDefinition3D();
		definition.position = vector(-6, 0, index * 1.2 - 2);
		definition.isMovedExternally = true;
		const agent = crowd.getAgent(crowd.addAgent(definition));
		agent.setTarget(vector(8.5, 0, index * 1.2 + 2));
		const controller = new E.CharacterController3D(definition.radius, definition.height);
		controller.setFootPosition(definition.position);
		walkerList.push({ agent, controller });
	}
	for (let step = 0; step < 600; ++step) {
		crowd.update(mesh, STEP);
		for (const { agent, controller } of walkerList) {
			const velocity = agent.getVelocity();
			controller.moveBy(world, vector(velocity.x * STEP, -0.08, velocity.z * STEP));
			agent.setPosition(controller.getFootPosition());
		}
	}
	walkerList.forEach(({ agent, controller }, index) => {
		const position = controller.getFootPosition();
		check(Math.hypot(position.x - 8.5, position.z - (index * 1.2 + 2)) < 0.5, "컨트롤러 " + index + " 도착: " + position.x + ", " + position.z);
		checkEqual(agent.getState(), State.arrived, "컨트롤러 " + index + " 상태");
	});
});

// 넓게 흩어진 맵과 한도: 덩이마다 닿는 타일만 보고, 너무 넓으면 아무것도 굽지 않는다.
test("buildlimit", () => {
	const settings = new E.NavigationMeshSettings3D();
	const far = new E.NavigationMeshSource3D();
	addFloor(far, 5);
	far.addShape(E.Box3D.makeBox(5, 0.5, 5), vector(100000, -0.5, 100000));
	checkEqual(far.getBuildBounds().length, 2, "덩이의 상자 수");
	const empty = new E.NavigationMesh3D(settings);
	const farBuilder = new E.NavigationMeshBuilder3D(empty, far.getBuildBounds());
	check(farBuilder.getTileCount() < 40 && !farBuilder.isTileLimitExceeded(), "먼 섬의 타일 " + farBuilder.getTileCount());
	const mesh = E.NavigationMesh3D.build(settings, far);
	check(mesh.getPolygonCount() >= 2, "먼 섬도 구움");
	check(new E.NavigationMeshBuilder3D(empty, [far.getBounds()]).isTileLimitExceeded(), "상자 하나로는 한도를 넘음");

	const huge = new E.NavigationMeshSource3D();
	huge.addTriangles([-1e8, 0, -1e8, -1e8, 0, 1e8, 1e8, 0, 1e8], [0, 1, 2]);
	const hugeBuilder = new E.NavigationMeshBuilder3D(empty, huge.getBuildBounds());
	check(hugeBuilder.isTileLimitExceeded(), "너무 넓은 땅");
	checkEqual(hugeBuilder.getTileCount(), 0, "굽지 않음");
	check(hugeBuilder.step(empty, huge, 1), "바로 끝남");
	checkEqual(E.NavigationMesh3D.build(settings, huge).getTileCount(), 0, "빈 메시");
	checkEqual(empty.buildTile(far, 1048576, 0), false, "자리 밖의 타일");
});

// 깨진 저장 자료: 어디를 바꾸고 잘라도 멈추지 않고, 받아들인 것은 묻고 굽고 다시 저장할 수 있다.
test("brokenbytes", () => {
	const source = new E.NavigationMeshSource3D();
	addFloor(source, 9);
	source.addShape(E.Box3D.makeBox(1, 1, 3), vector(0, 1, 0));
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	mesh.addLink(new E.NavigationLinkDefinition3D(vector(-3, 0, 0), vector(3, 0, 0)));
	const bytes = mesh.toBytes();
	const random = createRandom(7);
	const filter = new E.NavigationQueryFilter3D();
	let hash = 2166136261;
	let acceptedCount = 0;
	for (let round = 0; round < 3000; ++round) {
		const isCut = random() < 0.1;
		const copy = bytes.slice(0, isCut ? Math.floor(random() * bytes.length) : bytes.length);
		const changeCount = 1 + Math.floor(random() * 3);
		for (let index = 0; index < changeCount && copy.length > 0; ++index) {
			const range = random() < 0.5 ? copy.length : Math.min(copy.length, 260);
			const place = Math.floor(random() * range);
			copy[place] = Math.floor(random() * 256);
		}
		const loaded = E.NavigationMesh3D.fromBytes(copy);
		hash = Math.imul(hash ^ (loaded === null ? 0 : 1), 16777619) >>> 0;
		if (loaded === null) {
			continue;
		}
		acceptedCount += 1;
		const path = loaded.findPath(vector(-5, 0, 1), vector(5, 0, -1), filter);
		loaded.samplePath(path, 0.5);
		const point = loaded.findNearestPoint(vector(1.5, 0, 1), filter);
		if (point !== null) {
			loaded.raycast(point, vector(9, 0, 9), filter);
			loaded.moveAlongSurface(point, vector(-9, 0, -9), filter);
			loaded.findClosestEdge(point, 5, filter);
		}
		loaded.findRandomPoint(0.5, 0.5, filter);
		check(E.NavigationMesh3D.fromBytes(loaded.toBytes()) !== null, "받아들인 것은 다시 읽는다 " + round);
		if (round % 8 === 0) {
			loaded.buildTile(source, 0, 0);
		}
	}
	checkEqual(acceptedCount + " " + hash, "703 1888130466", "두 엔진이 같은 것을 받아들임");
});

// 확인용 선분.
test("debugdraw", () => {
	const mesh = buildMesh((source) => {
		addFloor(source, 5);
		source.addShape(E.Box3D.makeBox(1, 1, 1), vector(0, 1, 0));
	});
	mesh.addLink(new E.NavigationLinkDefinition3D(vector(-4, 0, 0), vector(4, 0, 0)));
	const lineList = E.NavigationDebugDraw3D.getMeshLines(mesh, false);
	check(lineList.length > 8, "선분 수 " + lineList.length);
	check(E.NavigationDebugDraw3D.getMeshLines(mesh, true).length > lineList.length, "높이 메시까지");
	const path = mesh.findPath(vector(-4, 0, 3), vector(4, 0, -3), new E.NavigationQueryFilter3D());
	checkEqual(E.NavigationDebugDraw3D.getPathLines(path).length, path.points.length - 1, "길의 선분");
	const crowd = new E.NavigationCrowd3D();
	crowd.addAgent(new E.NavigationAgentDefinition3D());
	checkEqual(E.NavigationDebugDraw3D.getCrowdLines(crowd).length, 17, "에이전트의 선분");
});

for (const [name, action] of testList) {
	if (argumentList.length > 0 && !argumentList.includes(name)) {
		continue;
	}
	action();
}
finish("3D 내비게이션 시험");
