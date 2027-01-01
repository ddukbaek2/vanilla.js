//==============================================================================
// 3D 내비게이션 두 엔진 견주기. (vanilla.js 와 러스트 vanilla-engine 이 같은 장면에 같은 수를 내는지)
// - 실행: node tools/navigation3dcompare.mjs                     장면을 돌려 덤프를 찍는다.
//         node tools/navigation3dcompare.mjs --write <파일>       덤프를 파일에 쓴다. (러스트 저장소의 src/navigation3d/comparison.txt)
//         node tools/navigation3dcompare.mjs --check <파일>       파일과 견준다. 다르면 첫 다른 줄을 찍고 끝 코드 1.
// - 장면: 여섯 모양과 구역 상자와 이음이 섞인 언덕, 겹친 층과 나선 계단, 장애물을 옮기며 일부만 다시 굽기, 이음을 건너고 문을 지나는 무리, 좁은 복도에서 비켜 주는 무리,
//   지형과 상자와 메시로 된 맵을 구워 캐릭터가 걸어가고 저장한 것을 읽기, 쓸 수 없는 값을 넣기.
//   타일마다 저장 바이트의 해시(FNV-1a)와 개수, 찾은 길과 광선과 미끄러짐과 벽과 무작위 자리, 무리의 자리와 속도를 f64 비트(16 진수)로 적는다.
// - 러스트 쪽은 src/navigation3d/tests.rs 의 같은 장면이 이 파일과 견준다. (cargo test)
//==============================================================================
import { Quaternion, TerrainData, Vector3 } from "../import.js";
import * as E from "../import.js";
import { PhysicsMath2D } from "../src/base/physicsmath2d.js";
import { NavigationByteWriter3D, writeTile } from "../src/navigation3d/navigationserializer3d.js";
import * as fs from "node:fs";

const System = globalThis;
const STEP = 1 / 60;

//==============================================================================
// f64 를 16 진수 비트로.
//==============================================================================
function toBits(value) {
	const dataView = new System.DataView(new System.ArrayBuffer(8));
	dataView.setFloat64(0, value);
	return dataView.getBigUint64(0).toString(16).padStart(16, "0");
}

//==============================================================================
// 벡터를 비트 글로.
//==============================================================================
function vectorBits(vector) {
	return toBits(vector.x) + " " + toBits(vector.y) + " " + toBits(vector.z);
}

//==============================================================================
// 벡터 만들기.
//==============================================================================
function vector(x, y, z) {
	return Vector3.create(x, y, z);
}

//==============================================================================
// 결정론 난수. (0 이상 1 미만, 32 비트 정수 셈)
//==============================================================================
function createRandom(seed) {
	let state = seed;
	return () => {
		state = (System.Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 4294967296;
	};
}

//==============================================================================
// 세로축 돌림.
//==============================================================================
function turn(angle) {
	return E.PhysicsMath3D.computeRotation(vector(0, 1, 0), angle);
}

//==============================================================================
// 바이트의 해시. (FNV-1a 32 비트)
//==============================================================================
function computeHash(bytes) {
	let hash = 2166136261;
	for (let index = 0; index < bytes.length; ++index) {
		hash = System.Math.imul(hash ^ bytes[index], 16777619) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}

//==============================================================================
// 메시의 타일마다 한 줄, 전체 바이트 한 줄.
//==============================================================================
function writeMesh(lineList, name, mesh) {
	for (const tile of mesh.getSortedTiles()) {
		const { data } = tile;
		const writer = new NavigationByteWriter3D();
		writeTile(writer, data);
		lineList.push(name + " tile " + data.x + " " + data.z + " " + data.cornerX.length + " " + data.polygonCount + " " + data.detailTriangles.length / 3 + " " + tile.linkNext.length + " " + data.failureCount + " " + computeHash(writer.toBytes()));
	}
	const bytes = mesh.toBytes();
	lineList.push(name + " bytes " + bytes.length + " " + computeHash(bytes));
}

//==============================================================================
// 길 하나 한 줄.
//==============================================================================
function writePath(lineList, name, path) {
	lineList.push(name + " " + path.status + " " + path.polygons.length + " " + toBits(path.cost) + " " + path.points.map((point) => vectorBits(point.position) + " " + point.linkId).join(" | "));
}

//==============================================================================
// 메시에 여러 물음을 던지기.
//==============================================================================
function writeQueries(lineList, name, mesh, random, filter, halfSize, count) {
	for (let index = 0; index < count; ++index) {
		const from = vector((random() * 2 - 1) * halfSize, random() * 3, (random() * 2 - 1) * halfSize);
		const to = vector((random() * 2 - 1) * halfSize, random() * 3, (random() * 2 - 1) * halfSize);
		const start = mesh.findNearestPoint(from, filter);
		const end = mesh.findNearestPoint(to, filter);
		lineList.push(name + " near " + (start === null ? "-" : vectorBits(start.position) + " " + start.polygon) + " / " + (end === null ? "-" : vectorBits(end.position) + " " + end.polygon));
		if (start === null || end === null) {
			continue;
		}
		const path = mesh.findPathBetween(start, end, filter);
		writePath(lineList, name + " path", path);
		const sampleList = mesh.samplePath(path, 0.7);
		let sum = 0;
		for (const position of sampleList) {
			sum = sum * 0.5 + position.x - position.y + position.z;
		}
		lineList.push(name + " sample " + sampleList.length + " " + toBits(sum));
		const ray = mesh.raycast(start, to, filter);
		lineList.push(name + " ray " + (ray.isHit ? 1 : 0) + " " + toBits(ray.fraction) + " " + vectorBits(ray.position) + " " + vectorBits(ray.normal) + " " + ray.polygon);
		const slide = mesh.moveAlongSurface(start, vector(start.position.x + random() * 4 - 2, 0, start.position.z + random() * 4 - 2), filter);
		const edge = mesh.findClosestEdge(start, 3, filter);
		lineList.push(name + " slide " + vectorBits(slide.position) + " " + slide.polygon + " edge " + (edge === null ? "-" : toBits(edge.distance) + " " + vectorBits(edge.position) + " " + vectorBits(edge.normal)));
		const point = mesh.findRandomPoint(random(), random(), filter);
		lineList.push(name + " random " + vectorBits(point.position) + " " + point.polygon);
	}
}

//==============================================================================
// 여섯 모양과 구역 상자와 이음이 섞인 언덕. 장애물을 옮기며 일부만 다시 굽는다.
//==============================================================================
function runHillScene(lineList) {
	const random = createRandom(20261224);
	const source = new E.NavigationMeshSource3D();
	const heights = [];
	for (let row = 0; row < 41; ++row) {
		for (let column = 0; column < 41; ++column) {
			heights.push(1.4 * PhysicsMath2D.computeSine(column * 0.3) * PhysicsMath2D.computeCosine(row * 0.26) + 0.3 * random());
		}
	}
	source.addShape(E.HeightField3D.create(41, 41, heights, 1, 1), vector(-20, 0, -20));
	const idList = [];
	for (let index = 0; index < 26; ++index) {
		const halfWidth = 0.2 + random() * 1.5;
		const halfDepth = 0.2 + random() * 1.5;
		const position = vector(random() * 36 - 18, 0.8, random() * 36 - 18);
		idList.push(source.addShape(E.Box3D.makeBox(halfWidth, 2.5, halfDepth), position, turn(random() * 3)));
	}
	source.addShape(E.Sphere3D.create(vector(0, 0, 0), 1.7), vector(4, 0.5, 6));
	source.addShape(E.Capsule3D.create(vector(-1.5, 0, 0), vector(1.5, 0.4, 0.2), 0.7), vector(-9, 0.3, 4), turn(0.7));
	const hullPoints = [];
	for (let index = 0; index < 30; ++index) {
		hullPoints.push(vector(random() * 3 - 1.5, random() * 3 - 0.5, random() * 3 - 1.5));
	}
	source.addShape(E.ConvexHull3D.makeHull(hullPoints, 20), vector(8, 0, -9));
	const bridge = E.TriangleMesh3D.create([-3, 0, -1, -3, 0, 1, 3, 0.8, 1, 3, 0.8, -1, -3, 3, -1, -3, 3, 1, 3, 3, 1, 3, 3, -1], [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7], true);
	source.addShape(bridge, vector(-4, 1.4, -13), turn(0.4), 3);
	source.addAreaVolume(E.Box3D.makeBox(4, 3, 2.5), vector(-12, 0, -6), turn(0.5), 6);
	source.addAreaVolume(E.Box3D.makeBox(1.5, 3, 1), vector(12, 0, 12), turn(1.1), E.NavigationArea3D.notWalkable);
	const settings = new E.NavigationMeshSettings3D();
	settings.tileSize = 40;
	const mesh = E.NavigationMesh3D.build(settings, source);
	const jump = new E.NavigationLinkDefinition3D(vector(-15, 0, -15), vector(15, 0, 14));
	jump.searchRadius = 2;
	jump.cost = 6;
	lineList.push("hill link " + mesh.addLink(jump) + " " + (mesh.isLinkConnected(1) ? 1 : 0));
	writeMesh(lineList, "hill", mesh);
	const filter = new E.NavigationQueryFilter3D();
	filter.searchHalfExtents = vector(1.5, 4, 1.5);
	filter.setAreaCost(6, 3);
	writeQueries(lineList, "hill", mesh, random, filter, 19, 40);
	source.takeChangedBounds();
	for (let round = 0; round < 4; ++round) {
		source.setTransform(idList[round * 3], vector(random() * 36 - 18, 0.8, random() * 36 - 18), turn(random() * 3));
		source.remove(idList[round * 3 + 1]);
		const builder = new E.NavigationMeshBuilder3D(mesh, source.takeChangedBounds());
		let stepCount = 1;
		while (!builder.step(mesh, source, 3)) {
			stepCount += 1;
		}
		lineList.push("rebuild " + round + " " + stepCount + " " + mesh.getRevision() + " " + computeHash(mesh.toBytes()));
	}
	filter.setAreaBlocked(6, true);
	writeQueries(lineList, "again", mesh, random, filter, 19, 15);
}

//==============================================================================
// 겹친 층: 계단 있는 두 층과 나선 계단과 떠 있는 판들.
//==============================================================================
function runTowerScene(lineList) {
	const random = createRandom(99);
	const source = new E.NavigationMeshSource3D();
	source.addShape(E.Box3D.makeBox(9, 0.5, 9), vector(0, -0.5, 0));
	source.addShape(E.Box3D.makeBox(9, 0.15, 4), vector(0, 2.85, -5));
	for (let index = 0; index < 10; ++index) {
		source.addShape(E.Box3D.makeBox(0.2, 0.15 * (index + 1), 1), vector(-2 + index * 0.4, 0.15 * (index + 1), 0.2));
	}
	source.addShape(E.Box3D.makeBox(1, 0.15, 1.4), vector(2.8, 2.85, 0));
	for (let index = 0; index < 40; ++index) {
		const rotation = PhysicsMath2D.computeRotation(index * System.Math.PI / 8);
		source.addShape(E.Box3D.makeBox(0.75, 0.1, 1.4), vector(rotation.cosine * 2.6 + 4, index * 0.2, rotation.sine * 2.6 + 5), turn(0.5 * System.Math.PI - index * System.Math.PI / 8));
	}
	const settings = new E.NavigationMeshSettings3D();
	settings.tileSize = 128;
	settings.agentRadius = 0.3;
	settings.edgeMaximumError = 1;
	const mesh = E.NavigationMesh3D.build(settings, source);
	writeMesh(lineList, "tower", mesh);
	writeQueries(lineList, "tower", mesh, random, new E.NavigationQueryFilter3D(), 8, 25);
}

//==============================================================================
// 무리: 문과 이음과 우선순위와 밖에서 옮기는 에이전트, 도중에 벽이 바뀐다.
//==============================================================================
function runCrowdScene(lineList) {
	const random = createRandom(7);
	const source = new E.NavigationMeshSource3D();
	source.addShape(E.Box3D.makeBox(14, 0.5, 14), vector(0, -0.5, 0));
	source.addShape(E.Box3D.makeBox(0.5, 2, 5.5), vector(0, 1, -7.5));
	const gateId = source.addShape(E.Box3D.makeBox(0.5, 2, 5.5), vector(0, 1, 7.5));
	source.addShape(E.Box3D.makeBox(4, 0.5, 4), vector(0, 1.5, 20));
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	mesh.addLink(new E.NavigationLinkDefinition3D(vector(3, 0, 13), vector(3, 2, 17)));
	const crowd = new E.NavigationCrowd3D();
	crowd.maximumPathCount = 5;
	const agentList = [];
	for (let index = 0; index < 36; ++index) {
		const definition = new E.NavigationAgentDefinition3D();
		const side = index % 2 === 0 ? -1 : 1;
		definition.position = vector(side * (4 + random() * 8), 0, random() * 20 - 10);
		definition.radius = 0.3 + random() * 0.15;
		definition.maximumSpeed = 2.5 + random() * 2;
		definition.avoidancePriority = index % 9 === 0 ? 20 : 50;
		definition.isMovedExternally = index % 12 === 5;
		const agent = crowd.getAgent(crowd.addAgent(definition));
		agent.setTarget(index % 7 === 3 ? vector(1, 2, 21) : vector(-side * (4 + random() * 8), 0, random() * 20 - 10));
		agentList.push(agent);
	}
	let builder = null;
	for (let step = 0; step < 600; ++step) {
		if (step === 120) {
			source.takeChangedBounds();
			source.setTransform(gateId, vector(0, 1, 8.7), turn(0.2));
			builder = new E.NavigationMeshBuilder3D(mesh, source.takeChangedBounds());
		}
		if (builder !== null) {
			builder.step(mesh, source, 2);
		}
		if (step === 200) {
			agentList[0].setTarget(vector(-10, 0, -10));
			agentList[1].clearTarget();
			crowd.removeAgent(agentList[2].getId());
		}
		crowd.update(mesh, STEP);
		for (const agent of agentList) {
			if ((agent.getId() - 1) % 12 === 5) {
				const position = agent.getPosition();
				const velocity = agent.getVelocity();
				agent.setPosition(vector(position.x + velocity.x * STEP, position.y, position.z + velocity.z * STEP));
			}
		}
		if (step % 40 === 39) {
			for (const agentId of crowd.getAgentIds()) {
				const agent = crowd.getAgent(agentId);
				const corner = agent.getNextCorner();
				lineList.push("crowd " + step + " " + agentId + " " + agent.getState() + " " + agent.getLinkId() + " " + vectorBits(agent.getPosition()) + " " + vectorBits(agent.getVelocity()) + " " + toBits(agent.getRemainingDistance()) + " " + (corner === null ? "-" : vectorBits(corner)));
			}
		}
	}
	let sum = 0;
	const debugLineList = [...E.NavigationDebugDraw3D.getMeshLines(mesh, true), ...E.NavigationDebugDraw3D.getCrowdLines(crowd)];
	for (const line of debugLineList) {
		sum = sum * 0.5 + line.start.x - line.start.y + line.start.z - line.end.x + line.end.y - line.end.z;
	}
	lineList.push("lines " + debugLineList.length + " " + toBits(sum));
}

//==============================================================================
// 좁은 복도에 선 에이전트들이 지나가는 무리에게 길을 비켜 주고 돌아온다. 도중에 메시를 다시 굽는다.
//==============================================================================
function runYieldScene(lineList) {
	const random = createRandom(31);
	const source = new E.NavigationMeshSource3D();
	const corridorId = source.addShape(E.Box3D.makeBox(6, 0.5, 0.8), vector(0, -0.5, 0));
	source.addShape(E.Box3D.makeBox(3, 0.5, 4), vector(-8, -0.5, 0));
	source.addShape(E.Box3D.makeBox(3, 0.5, 4), vector(8, -0.5, 0));
	source.addShape(E.Box3D.makeBox(1, 0.5, 1), vector(1, -0.5, 1.5));
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	const crowd = new E.NavigationCrowd3D();
	const agentList = [];
	const add = (position, target, priority, isYieldEnabled) => {
		const definition = new E.NavigationAgentDefinition3D();
		definition.position = position;
		definition.avoidancePriority = priority;
		const agent = crowd.getAgent(crowd.addAgent(definition));
		agent.setYieldEnabled(isYieldEnabled);
		if (target !== null) {
			agent.setTarget(target);
		}
		agentList.push(agent);
	};
	for (let index = 0; index < 5; ++index) {
		const x = index * 2 - 4;
		add(vector(x, 0, 0), index % 2 === 0 ? null : vector(x + 0.5, 0, 0), index === 3 ? 10 : 50, index !== 4);
	}
	for (let step = 0; step < 1800; ++step) {
		if (step === 120) {
			for (let index = 0; index < 6; ++index) {
				add(vector(random() * 3 - 10, 0, index - 2.5), vector(7 + random() * 3, 0, index - 2.5), 50, index % 2 === 0);
			}
		}
		if (step === 500) {
			source.takeChangedBounds();
			source.setTransform(corridorId, vector(0, -0.5, 0), Quaternion.identity());
			const builder = new E.NavigationMeshBuilder3D(mesh, source.takeChangedBounds());
			while (!builder.step(mesh, source, 16)) {
				// 다 구울 때까지.
			}
		}
		crowd.update(mesh, STEP);
		if (step % 60 === 59) {
			for (const agent of agentList) {
				lineList.push("yield " + step + " " + agent.getId() + " " + agent.getState() + " " + agent.isYielding() + " " + vectorBits(agent.getPosition()) + " " + toBits(agent.getRemainingDistance()));
			}
		}
	}
}

//==============================================================================
// 지형과 상자 계단과 메시 비탈과 바위로 된 맵. 물리 월드와 굽는 원본에 같은 모양을 넣고, 캐릭터 둘이 높은 바닥까지 걸어간다.
//==============================================================================
function runMapScene(lineList) {
	const random = createRandom(451);
	const terrainData = TerrainData.create({ resolution: 65, width: 48, depth: 48 });
	terrainData.addHeightNoise({ x: 24, z: 24, radius: 100, strength: 1.6, falloff: 0 }, 9, 5);
	for (let row = 0; row < 65; ++row) {
		for (let column = 0; column < 65; ++column) {
			// 가운데는 평평하게 둔다.
			const distance = System.Math.max(System.Math.abs(column - 32), System.Math.abs(row - 32)) * 0.75;
			const share = System.Math.min(1, System.Math.max(0, (distance - 9) / 6));
			terrainData.setHeight(column, row, terrainData.getHeight(column, row) * share);
		}
	}
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
	const source = new E.NavigationMeshSource3D();
	const place = (geometry, position, rotation) => {
		const definition = new E.BodyDefinition3D();
		definition.position = position;
		definition.rotation = rotation;
		world.createShape(world.createBody(definition), new E.ShapeDefinition3D(), geometry);
		return source.addShape(geometry, position, rotation);
	};
	const identity = Quaternion.identity();
	place(E.HeightField3D.createFromTerrain(terrainData), vector(-24, 0, -24), identity);
	place(E.Box3D.makeBox(3, 1, 3), vector(0, 1, 0), identity);
	for (let index = 0; index < 8; ++index) {
		const halfHeight = 0.125 * (index + 1);
		place(E.Box3D.makeBox(0.2, halfHeight, 1.2), vector(-6 + index * 0.4, halfHeight, 0), identity);
	}
	const ramp = E.TriangleMesh3D.create([0, 2, -1.2, 0, 2, 1.2, 4, 0, 1.2, 4, 0, -1.2], [0, 1, 2, 0, 2, 3], true);
	place(ramp, vector(3, 0, 0), identity);
	for (let index = 0; index < 14; ++index) {
		const pointList = [];
		for (let point = 0; point < 14; ++point) {
			const x = random() * 2.4 - 1.2;
			const y = random() * 2 - 0.6;
			const z = random() * 2.4 - 1.2;
			pointList.push(vector(x, y, z));
		}
		const x = random() * 40 - 20;
		const z = random() * 40 - 20;
		if (System.Math.abs(x) > 8 || System.Math.abs(z) > 5) {
			place(E.ConvexHull3D.makeHull(pointList, 16), vector(x, terrainData.readHeight(x + 24, z + 24), z), turn(random() * 3));
		}
	}
	const crateId = place(E.Box3D.makeBox(1, 1, 1), vector(-8, 1, 6), identity);
	const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	writeMesh(lineList, "map", mesh);
	writeQueries(lineList, "map", mesh, random, new E.NavigationQueryFilter3D(), 20, 16);

	const crowd = new E.NavigationCrowd3D();
	const walkerList = [];
	for (const [x, z] of [[-18, 14], [17, -12]]) {
		const definition = new E.NavigationAgentDefinition3D();
		definition.position = vector(x, terrainData.readHeight(x + 24, z + 24), z);
		definition.isMovedExternally = true;
		const agent = crowd.getAgent(crowd.addAgent(definition));
		agent.setTarget(vector(0, 2, x < 0 ? 1.5 : -1.5));
		const controller = new E.CharacterController3D(definition.radius, definition.height);
		controller.setFootPosition(definition.position);
		walkerList.push({ agent, controller });
	}
	for (let step = 0; step < 900; ++step) {
		crowd.update(mesh, STEP);
		for (const { agent, controller } of walkerList) {
			const velocity = agent.getVelocity();
			controller.moveBy(world, vector(velocity.x * STEP, -0.08, velocity.z * STEP));
			agent.setPosition(controller.getFootPosition());
			if (step % 60 === 59) {
				lineList.push("walk " + step + " " + agent.getState() + " " + (controller.isGrounded() ? 1 : 0) + " " + vectorBits(controller.getFootPosition()));
			}
		}
	}

	// 상자를 옮기고 지형을 고쳐 닿은 타일만 다시 굽는다. 새로 구운 것과 같다.
	source.takeChangedBounds();
	source.setTransform(crateId, vector(-13, 1, -4), turn(0.4));
	const builder = new E.NavigationMeshBuilder3D(mesh, source.takeChangedBounds());
	while (!builder.step(mesh, source, 5)) {
		// 끝까지.
	}
	const freshMesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
	lineList.push("map again " + builder.getTileCount() + " " + computeHash(mesh.toBytes()) + " " + computeHash(freshMesh.toBytes()));
	const loadedMesh = E.NavigationMesh3D.fromBytes(mesh.toBytes());
	writePath(lineList, "map loaded", loadedMesh.findPath(vector(-18, 0, 14), vector(0, 2, 0), new E.NavigationQueryFilter3D()));
}

//==============================================================================
// 쓸 수 없는 값: 받지 않은 것과 고친 설정과 그 뒤의 상태가 같다.
//==============================================================================
function runBrokenScene(lineList) {
	const filter = new E.NavigationQueryFilter3D();
	const crowd = new E.NavigationCrowd3D();
	const identity = Quaternion.identity();
	const boxMesh = E.Box3D.makeBox(6, 0.5, 6);
	for (const value of [System.Number.NaN, System.Number.POSITIVE_INFINITY, System.Number.NEGATIVE_INFINITY, 1e300, 1e15, 1e9]) {
		const source = new E.NavigationMeshSource3D();
		const floorId = source.addShape(boxMesh, vector(0, -0.5, 0));
		const idList = [
			source.addShape(E.Box3D.makeBox(1, 1, 1), vector(value, 0, 0)),
			source.addShape(E.Box3D.makeBox(1, value, 1), vector(3, 0, 3)),
			source.addShape(E.Sphere3D.create(vector(0, value, 0), 1), vector(3, 0, 3)),
			source.addTriangles([0, 0, 0, 0, value, 1, 1, 0, 0], [0, 1, 2]),
			source.addAreaVolume(E.Box3D.makeBox(1, 1, 1), vector(0, value, 0), identity, 4),
			source.setTransform(floorId, vector(0, value, 0), identity) ? 1 : 0,
		];
		source.setTransform(floorId, vector(0, -0.5, 0), identity);
		const mesh = E.NavigationMesh3D.build(new E.NavigationMeshSettings3D(), source);
		lineList.push("broken source " + idList.join(" ") + " " + mesh.getTileCount() + " " + computeHash(mesh.toBytes()));

		const settings = new E.NavigationMeshSettings3D();
		settings.agentRadius = value;
		settings.agentHeight = value;
		settings.stepHeight = value;
		settings.slopeLimit = value;
		settings.minimumRegionArea = value;
		settings.edgeMaximumError = value;
		settings.detailSampleDistance = value;
		settings.detailMaximumError = value;
		const settingsBytes = new E.NavigationMesh3D(settings).toBytes();
		settings.cellSize = value;
		lineList.push("broken settings " + computeHash(settingsBytes) + " " + computeHash(new E.NavigationMesh3D(settings).toBytes()) + " " + (E.NavigationMesh3D.fromBytes(settingsBytes) === null ? 0 : 1));

		const start = mesh.findNearestPoint(vector(1, 0, 1), filter);
		const ray = mesh.raycast(start, vector(value, 0, 0), filter);
		const slide = mesh.moveAlongSurface(start, vector(value, 0, 0), filter);
		const spot = mesh.findRandomPoint(value, value, filter);
		const near = mesh.findNearestPoint(vector(value, 0, 0), filter);
		lineList.push("broken query " + (ray === null ? "-" : toBits(ray.fraction)) + " " + (slide === null ? "-" : vectorBits(slide.position)) + " " + (spot === null ? "-" : vectorBits(spot.position)) + " " + (near === null ? "-" : vectorBits(near.position)));
		const link = new E.NavigationLinkDefinition3D(vector(-4, 0, 0), vector(value, 0, 0));
		const cost = new E.NavigationLinkDefinition3D(vector(-4, 0, 0), vector(4, 0, 0));
		cost.cost = value;
		cost.searchRadius = value;
		lineList.push("broken link " + mesh.addLink(link) + " " + mesh.addLink(cost));

		const definition = new E.NavigationAgentDefinition3D();
		definition.position = vector(value, 0, 0);
		definition.radius = value;
		definition.maximumSpeed = value;
		definition.maximumAcceleration = value;
		definition.neighborDistance = value;
		definition.timeHorizon = value;
		const agent = crowd.getAgent(crowd.addAgent(definition));
		agent.setTarget(vector(value, 0, value));
		agent.setMaximumSpeed(value);
		const healthy = crowd.getAgent(crowd.addAgent(new E.NavigationAgentDefinition3D()));
		healthy.setTarget(vector(3, 0, 2));
		for (let step = 0; step < 90; ++step) {
			crowd.update(mesh, step === 4 ? value : STEP);
		}
		lineList.push("broken crowd " + agent.getState() + " " + vectorBits(agent.getPosition()) + " " + healthy.getState() + " " + vectorBits(healthy.getPosition()));
		crowd.removeAgent(agent.getId());
		crowd.removeAgent(healthy.getId());
	}
}

//==============================================================================
// 장면을 모두 돌려 덤프 글을 돌려준다.
//==============================================================================
function runComparisonScene() {
	const lineList = [];
	runHillScene(lineList);
	runTowerScene(lineList);
	runCrowdScene(lineList);
	runYieldScene(lineList);
	runMapScene(lineList);
	runBrokenScene(lineList);
	return lineList.join("\n") + "\n";
}

//==============================================================================
// 시작.
//==============================================================================
const argumentList = System.process.argv.slice(2);
const dumpText = runComparisonScene();
if (argumentList[0] === "--write" && argumentList[1]) {
	fs.writeFileSync(argumentList[1], dumpText);
	console.log("썼다: " + argumentList[1] + " (" + dumpText.split("\n").length + " 줄)");
}
else if (argumentList[0] === "--check" && argumentList[1]) {
	const expectedText = fs.readFileSync(argumentList[1], "utf8");
	if (expectedText === dumpText) {
		console.log("같다: " + dumpText.split("\n").length + " 줄");
	}
	else {
		const expectedLineList = expectedText.split("\n");
		const actualLineList = dumpText.split("\n");
		for (let index = 0; index < System.Math.max(expectedLineList.length, actualLineList.length); ++index) {
			if (expectedLineList[index] !== actualLineList[index]) {
				console.log("다르다 " + (index + 1) + " 줄\n  파일: " + expectedLineList[index] + "\n  JS:   " + actualLineList[index]);
				break;
			}
		}
		System.process.exit(1);
	}
}
else {
	System.process.stdout.write(dumpText);
}
