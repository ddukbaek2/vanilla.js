//==============================================================================
// 2D 물리 시험. (node tests/physics2d/physics2d.test.mjs [이름 ...])
// - 두 엔진 비교 장면은 tools/physics2dcompare.mjs --check 로 따로 본다. (러스트 판 comparison.txt 와 비트까지 같은지)
// - 러스트 판 src/physics2d/tests.rs 의 같은 이름 시험과 같은 입력, 같은 기댓값을 본다.
//==============================================================================
import { Vector2 } from "../../import.js";
import * as E from "../../import.js";
import { DistanceWork2D, computeDistance } from "../../src/physics2d/distance2d.js";
import { ShapeData2D, moveShape, setShapeGeometry } from "../../src/physics2d/shape2d.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const STEP = 1 / 60;
const argumentList = process.argv.slice(2);

//==============================================================================
// 벡터 만들기.
//==============================================================================
function vector(x, y) {
	return Vector2.create(x, y);
}

//==============================================================================
// 벡터를 배열로.
//==============================================================================
function toArray(value) {
	return [value.x, value.y];
}

//==============================================================================
// 월드 만들기. (바꿀 값만 넘긴다)
//==============================================================================
function createWorld(options = {}) {
	const worldDefinition = new E.WorldDefinition2D(1);
	Object.assign(worldDefinition, options);
	return new E.PhysicsWorld2D(worldDefinition);
}

//==============================================================================
// 몸 하나와 모양 하나 만들기. (options.shape 는 모양 정의에 넣을 값)
//==============================================================================
function createBody(world, type, position, geometry, options = {}) {
	const bodyDefinition = new E.BodyDefinition2D();
	bodyDefinition.type = type;
	bodyDefinition.position = position;
	const { shape, ...bodyOptions } = options;
	Object.assign(bodyDefinition, bodyOptions);
	const bodyId = world.createBody(bodyDefinition);
	const shapeDefinition = new E.ShapeDefinition2D();
	Object.assign(shapeDefinition, shape ?? {});
	const shapeId = world.createShape(bodyId, shapeDefinition, geometry);
	return { bodyId, shapeId, body: world.getBody(bodyId) };
}

//==============================================================================
// 윗면이 y = 0 인 넓은 바닥. (y 가 아래로 크다)
//==============================================================================
function createGround(world, shape = {}) {
	return createBody(world, E.BodyType2D.static, vector(0, 0.5), E.Polygon2D.makeBox(50, 0.5), { shape });
}

//==============================================================================
// 걸음 여러 번. (걸음마다 each)
//==============================================================================
function run(world, count, each = null) {
	for (let index = 0; index < count; ++index) {
		world.step(STEP, 4);
		if (each !== null) {
			each(index);
		}
	}
}

const { dynamic, kinematic, static: fixed } = E.BodyType2D;
const testList = [];
function test(name, action) {
	testList.push([name, action]);
}

// 결정론 삼각 함수는 표준과 1e-14 안이다.
test("math", () => {
	let worst = 0;
	for (let index = 0; index < 20000; ++index) {
		const angle = (index / 20000 - 0.5) * 40;
		const rotation = E.PhysicsMath2D.computeRotation(angle);
		worst = Math.max(worst, Math.abs(rotation.cosine - Math.cos(angle)), Math.abs(rotation.sine - Math.sin(angle)));
		const y = Math.sin(angle * 1.3) * (1 + index % 7);
		const x = Math.cos(angle * 0.7) * (1 + index % 5);
		worst = Math.max(worst, Math.abs(E.PhysicsMath2D.computeAtan2(y, x) - Math.atan2(y, x)));
	}
	check(worst < 1e-14, "삼각 함수 " + worst);
	check(E.PhysicsMath2D.computeAtan2(0, 0) === 0 && E.PhysicsMath2D.computeAtan2(0, -1) === Math.PI, "atan2 모서리");
	checkNear(E.PhysicsMath2D.unwindAngle(-7), -7 + 2 * Math.PI, 1e-15, "각 감기");
});

// 상자 쌓기가 무너지지 않고 잠든다.
test("stack", () => {
	const world = createWorld();
	createBody(world, fixed, vector(0, 0), E.Segment2D.create(vector(-40, 0), vector(40, 0)));
	const rowCount = 12;
	let top = null;
	for (let row = 0; row < rowCount; ++row) {
		for (let column = 0; column < rowCount - row; ++column) {
			top = createBody(world, dynamic, vector((column - (rowCount - row) / 2) + 0.5, -0.5 - row * 1.05), E.Polygon2D.makeBox(0.45, 0.45)).body;
		}
	}
	let sleepStep = -1;
	run(world, 900, (index) => {
		if (sleepStep < 0 && world.getAwakeBodyCount() === 0) {
			sleepStep = index;
		}
	});
	const position = top.getPosition();
	check(Math.abs(position.x) < 0.2 && Math.abs(position.y - (-0.45 - (rowCount - 1) * 0.9)) < 0.08, "꼭대기 " + toArray(position));
	check(sleepStep >= 0, "잠듦");
	check(world.getBroadPhaseTree().validate(), "넓은 단계 나무");

	// 너비가 같은 상자 스무 개를 곧게 쌓아도 기울지 않는다.
	const tower = createWorld();
	createGround(tower);
	const boxes = [];
	for (let index = 0; index < 20; ++index) {
		boxes.push(createBody(tower, dynamic, vector(0, -0.5 - index), E.Polygon2D.makeBox(0.5, 0.5)).body);
	}
	run(tower, 600);
	checkNear(toArray(boxes[19].getPosition()), [0, -19.5], 0.2, "탑 꼭대기");
	check(tower.getAwakeBodyCount() === 0, "탑이 잠듦");
});

// 광선, 거르기, 점, 상자, 모양 겹침, 모양 쓸기, 가장 가까운 점.
test("queries", () => {
	const world = createWorld({ gravity: vector(0, 0) });
	const bodyId = world.createBody(new E.BodyDefinition2D());
	const boxId = world.createShape(bodyId, new E.ShapeDefinition2D(), E.Polygon2D.makeOffsetBox(1, 1, vector(5, 0), 0));
	const circleDefinition = new E.ShapeDefinition2D();
	circleDefinition.filter.categoryBits = 0x0002;
	const circleId = world.createShape(bodyId, circleDefinition, E.Circle2D.create(vector(10, 0), 1));
	const capsuleId = world.createShape(bodyId, new E.ShapeDefinition2D(), E.Capsule2D.create(vector(15, -1), vector(15, 1), 0.5));
	const all = new E.QueryFilter2D();
	const collect = (query) => {
		const list = [];
		query((shapeId) => {
			list.push(shapeId.getIndex());
			return true;
		});
		return list.sort((first, second) => first - second);
	};
	const hit = world.castRayClosest(vector(0, 0), vector(20, 0), all);
	check(hit !== null && hit.shapeId.equals(boxId), "가장 가까운 광선");
	checkNear([hit.point.x, hit.normal.x, hit.normal.y], [4, -1, 0], 1e-12, "광선의 점과 법선");
	const hits = world.castRayAll(vector(0, 0), vector(20, 0), all);
	check(hits.length === 3 && hits[0].shapeId.equals(boxId) && hits[1].shapeId.equals(circleId) && hits[2].shapeId.equals(capsuleId), "모든 광선의 차례");
	checkNear(hits.map((entry) => entry.point.x), [4, 9, 14.5], 1e-12, "모든 광선의 점");
	const noCircle = new E.QueryFilter2D();
	noCircle.maskBits = ~0x0002 >>> 0;
	checkEqual(world.castRayAll(vector(8, 0), vector(4, 0), noCircle).length, 0, "분류 거르기");
	checkEqual(collect((each) => world.overlapPoint(vector(15.3, 1.2), all, each)).join(), String(capsuleId.getIndex()), "점 겹침");
	checkEqual(collect((each) => world.overlapAabb(E.AABB2D.create(5.5, -0.1, 9.5, 0.1), all, each)).join(), [boxId.getIndex(), circleId.getIndex()].join(), "상자 겹침");
	checkEqual(collect((each) => world.overlapShape(E.Circle2D.create(vector(0, 0), 0.6), vector(10, 1.5), 0, all, each)).join(), String(circleId.getIndex()), "모양 겹침");
	checkEqual(collect((each) => world.overlapShape(E.Segment2D.create(vector(0, 0), vector(4, 0)), vector(5.5, 0), 0, all, each)).join(), [boxId.getIndex(), circleId.getIndex()].join(), "선분 겹침");

	// 모양 쓸기: 맞닿는 몫은 두 겉면이 닿는 자리다.
	const small = E.Circle2D.create(vector(0, 0), 0.5);
	const cast = world.castShapeClosest(small, vector(0, 0), 0, vector(10, 0), all);
	check(cast !== null && cast.shapeId.equals(boxId), "쓸기가 맞은 모양");
	checkNear([cast.fraction, cast.point.x, cast.point.y, cast.normal.x], [0.35, 4, 0, -1], 1e-3, "쓸기의 몫, 점, 법선");
	const casts = world.castShapeAll(E.Polygon2D.makeBox(0.5, 0.5), vector(0, 1.2), 0, vector(20, 0), all);
	check(casts.length === 3 && casts[0].shapeId.equals(boxId) && casts[2].shapeId.equals(capsuleId), "모든 쓸기");
	checkNear(casts[0].fraction, 3.5 / 20, 1e-4, "상자끼리 쓸기");
	check(world.castShapeClosest(small, vector(0, 1.6), 0, vector(20, 0), all).shapeId.equals(capsuleId), "비켜 가는 쓸기");
	checkEqual(world.castShapeClosest(small, vector(5, 0), 0, vector(1, 0), all).fraction, 0, "겹친 채 시작한 쓸기");
	checkEqual(world.castShapeClosest(small, vector(0, 0), 0, vector(3, 0), all), null, "닿지 않는 쓸기");

	const near = world.findClosestPoint(vector(7, 2), 10, all);
	check(near.shapeId.equals(boxId), "가장 가까운 모양");
	checkNear([near.point.x, near.point.y, near.distance], [6, 1, Math.SQRT2], 1e-12, "가장 가까운 점");
	checkNear(world.findClosestPoint(vector(15, 0.2), 10, all).distance, 0, 0, "속에 든 점");
	checkEqual(world.findClosestPoint(vector(7.5, 0), 1, all), null, "거리 밖");
});

// 겉면에서 안으로 쏜 광선은 몫 0 으로 맞고, 속에서 쏜 것은 맞지 않는다.
test("raysurface", () => {
	const world = createWorld();
	const all = new E.QueryFilter2D();
	const geometryList = [E.Polygon2D.makeBox(1, 1), E.Circle2D.create(vector(0, 0), 1), E.Capsule2D.create(vector(0, -0.5), vector(0, 0.5), 1), E.Polygon2D.makeRoundedBox(0.75, 0.75, 0.25)];
	geometryList.forEach((geometry, index) => {
		const center = vector(index * 10, 0);
		createBody(world, fixed, center, geometry);
		const hit = world.castRayClosest(vector(center.x - 1, 0), vector(2, 0), all);
		check(hit !== null && hit.fraction < 1e-9 && hit.normal.x < -0.999, "겉면에서 안으로 " + index);
		checkEqual(world.castRayClosest(vector(center.x - 1, 0), vector(-2, 0), all), null, "겉면에서 밖으로 " + index);
		checkEqual(world.castRayClosest(center, vector(0.5, 0), all), null, "속에서 " + index);
	});
	const corner = world.castRayClosest(vector(29, -2), vector(0, 4), all);
	check(corner === null || corner.point.y < 0, "둥근 모서리 옆");
	const rounded = world.castRayClosest(vector(29.1, -2), vector(0, 4), all);
	checkNear(rounded.point.y, -0.75 - Math.sqrt(0.25 * 0.25 - 0.15 * 0.15), 1e-12, "둥근 모서리에 맞은 자리");
});

// 두 볼록 모양의 거리는 꼭짓점과 변을 하나씩 견준 것과 같다.
test("distance", () => {
	let seed = 12345;
	const random = () => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return seed / 2147483648;
	};
	const work = new DistanceWork2D();
	const pointToEdge = (pointX, pointY, ax, ay, bx, by) => {
		const edgeX = bx - ax;
		const edgeY = by - ay;
		const amount = Math.min(1, Math.max(0, ((pointX - ax) * edgeX + (pointY - ay) * edgeY) / (edgeX * edgeX + edgeY * edgeY)));
		return Math.hypot(ax + amount * edgeX - pointX, ay + amount * edgeY - pointY);
	};
	const isInside = (shape, x, y) => {
		for (let index = 0; index < shape.count; ++index) {
			if (shape.normalX[index] * (x - shape.vertexX[index]) + shape.normalY[index] * (y - shape.vertexY[index]) > 0) {
				return false;
			}
		}
		return true;
	};
	const isCrossing = (shapeA, indexA, shapeB, indexB) => {
		const side = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
		const [ax, ay, bx, by] = [shapeA.vertexX[indexA], shapeA.vertexY[indexA], shapeA.vertexX[(indexA + 1) % shapeA.count], shapeA.vertexY[(indexA + 1) % shapeA.count]];
		const [cx, cy, dx, dy] = [shapeB.vertexX[indexB], shapeB.vertexY[indexB], shapeB.vertexX[(indexB + 1) % shapeB.count], shapeB.vertexY[(indexB + 1) % shapeB.count]];
		return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
	};
	let worst = 0;
	for (let round = 0; round < 3000; ++round) {
		const shapes = [];
		while (shapes.length < 2) {
			const points = [];
			for (let index = 0; index < 3 + round % 5; ++index) {
				points.push(vector(random() * 2 - 1, random() * 2 - 1));
			}
			const data = new ShapeData2D();
			const polygon = E.Polygon2D.makePolygon(points, 0);
			if (polygon === null || !setShapeGeometry(data, polygon)) {
				continue;
			}
			const rotation = E.PhysicsMath2D.computeRotation(random() * 6);
			moveShape(data, random() * 4, random() * 4, rotation.cosine, rotation.sine);
			shapes.push(data.worldShape);
		}
		const [shapeA, shapeB] = shapes;
		let expected = Infinity;
		for (let indexA = 0; indexA < shapeA.count; ++indexA) {
			for (let indexB = 0; indexB < shapeB.count; ++indexB) {
				const nextA = (indexA + 1) % shapeA.count;
				const nextB = (indexB + 1) % shapeB.count;
				expected = Math.min(expected, pointToEdge(shapeA.vertexX[indexA], shapeA.vertexY[indexA], shapeB.vertexX[indexB], shapeB.vertexY[indexB], shapeB.vertexX[nextB], shapeB.vertexY[nextB]));
				expected = Math.min(expected, pointToEdge(shapeB.vertexX[indexB], shapeB.vertexY[indexB], shapeA.vertexX[indexA], shapeA.vertexY[indexA], shapeA.vertexX[nextA], shapeA.vertexY[nextA]));
				if (isCrossing(shapeA, indexA, shapeB, indexB)) {
					expected = 0;
				}
			}
		}
		if (isInside(shapeA, shapeB.vertexX[0], shapeB.vertexY[0]) || isInside(shapeB, shapeA.vertexX[0], shapeA.vertexY[0])) {
			expected = 0;
		}
		computeDistance(shapeA, shapeB, 0, 0, work);
		worst = Math.max(worst, Math.abs(work.distance - expected));
	}
	check(worst < 1e-7, "거리 차이 " + worst);
});

// 끝을 맞대고 떨어져 있는 모양끼리는 닿지 않는다.
test("collinear", () => {
	const lineList = [E.Capsule2D.create(vector(-1, 0), vector(1, 0), 0.25), E.Segment2D.create(vector(-1.25, 0), vector(1.25, 0))];
	const otherList = [E.Capsule2D.create(vector(-1, 0), vector(1, 0), 0.25), E.Circle2D.create(vector(-1, 0), 0.25)];
	for (const line of lineList) {
		for (const other of otherList) {
			const world = createWorld({ gravity: vector(0, 0) });
			createBody(world, fixed, vector(0, 0), line);
			const moved = createBody(world, dynamic, vector(2.55, 0), other).body;
			run(world, 60);
			checkNear(toArray(moved.getPosition()), [2.55, 0], 1e-12, "밀리지 않음");
		}
	}
});

// 닿기와 센서 사건, 걸음 사이에 없앤 모양의 끝 사건, 세게 부딪힌 사건.
test("events", () => {
	const world = createWorld();
	const ground = createGround(world);
	const sensor = createBody(world, fixed, vector(0, -2), E.Polygon2D.makeBox(2, 0.5), { shape: { isSensor: true } });
	const box = createBody(world, dynamic, vector(0, -4), E.Polygon2D.makeBox(0.25, 0.25), { shape: { enableHitEvents: true } });
	const counts = [0, 0, 0, 0, 0];
	let hitSpeed = 0;
	const count = () => {
		counts[0] += world.getContactBeginEvents().length;
		counts[1] += world.getContactEndEvents().length;
		counts[2] += world.getSensorBeginEvents().length;
		counts[3] += world.getSensorEndEvents().length;
		for (const event of world.getContactHitEvents()) {
			counts[4] += 1;
			hitSpeed = Math.max(hitSpeed, event.approachSpeed);
			check(event.impulse > 0 && event.point.y > -0.1, "세게 부딪힌 자리");
		}
	};
	run(world, 120, count);
	checkEqual(counts.join(), "1,0,1,1,1", "떨어진 상자의 사건");
	checkNear(hitSpeed, Math.sqrt(2 * 10 * 3.75), 0.3, "부딪힌 속력");
	world.destroyBody(box.bodyId);
	world.step(STEP, 4);
	const endEvents = world.getContactEndEvents();
	check(endEvents.length === 1 && [endEvents[0].shapeIdA, endEvents[0].shapeIdB].some((shapeId) => shapeId.equals(box.shapeId)), "없앤 몸의 닿기 끝");
	world.step(STEP, 4);
	checkEqual(world.getContactEndEvents().length, 0, "끝 사건은 한 번");

	// 센서 안에 있던 몸을 없애거나 센서를 없애면 나감 사건이 온다.
	const visitor = createBody(world, dynamic, vector(0, -2), E.Circle2D.create(vector(0, 0), 0.2), { gravityScale: 0 });
	run(world, 2);
	world.destroyBody(visitor.bodyId);
	world.step(STEP, 4);
	checkEqual(world.getSensorEndEvents().length, 1, "없앤 방문자의 나감");
	createBody(world, dynamic, vector(0, -2), E.Circle2D.create(vector(0, 0), 0.2), { gravityScale: 0 });
	run(world, 2);
	world.destroyShape(sensor.shapeId);
	world.step(STEP, 4);
	checkEqual(world.getSensorEndEvents().length, 1, "없앤 센서의 나감");

	// 운동학 몸과 선분도 센서에 드나든다.
	const gate = createBody(world, fixed, vector(20, -2), E.Polygon2D.makeBox(1, 1), { shape: { isSensor: true } });
	createBody(world, kinematic, vector(17, -2), E.Segment2D.create(vector(-0.2, 0), vector(0.2, 0)), { linearVelocity: vector(6, 0) });
	const gateCounts = [0, 0];
	run(world, 60, () => {
		gateCounts[0] += world.getSensorBeginEvents().filter((event) => event.sensorShapeId.equals(gate.shapeId)).length;
		gateCounts[1] += world.getSensorEndEvents().filter((event) => event.sensorShapeId.equals(gate.shapeId)).length;
	});
	checkEqual(gateCounts.join(), "1,1", "운동학 몸의 센서 사건");
	check(world.getBody(ground.bodyId) !== null, "바닥");
});

// advance 의 사건. (한 프레임에 여러 걸음을 돌아도, 걸음이 없는 프레임이 끼어도 사건마다 한 번)
test("advanceevents", () => {
	for (const framesPerSecond of [16, 64, 256]) {
		const world = createWorld();
		world.setFixedStepSeconds(1 / 64);
		createGround(world);
		createBody(world, E.BodyType2D.static, vector(0, -2), E.Polygon2D.makeBox(2, 0.5), { shape: { isSensor: true } });
		createBody(world, E.BodyType2D.dynamic, vector(0, -4), E.Polygon2D.makeBox(0.25, 0.25), { shape: { enableHitEvents: true } });
		const counts = [0, 0, 0, 0, 0];
		for (let frame = 0; frame < framesPerSecond * 2; ++frame) {
			world.advance(1 / framesPerSecond);
			[world.getContactBeginEvents(), world.getContactEndEvents(), world.getSensorBeginEvents(), world.getSensorEndEvents(), world.getContactHitEvents()].forEach((eventList, index) => {
				counts[index] += eventList.length;
			});
		}
		checkEqual(counts.join(), "1,0,1,1,1", "1 초에 " + framesPerSecond + " 프레임일 때의 사건");
	}
});

// 받침이 옮겨지거나 사라지거나 막지 않게 되면 잠든 몸이 깨어 떨어진다.
test("wakesupport", () => {
	const actionList = [
		(world, ground) => ground.body.setTransform(vector(0, 20), 0),
		(world, ground) => world.destroyBody(ground.bodyId),
		(world, ground) => {
			const filter = new E.CollisionFilter2D();
			filter.maskBits = 0;
			world.getShape(ground.shapeId).setFilter(filter);
		},
	];
	actionList.forEach((action, index) => {
		const world = createWorld();
		const ground = createGround(world);
		const box = createBody(world, dynamic, vector(0, -0.5), E.Polygon2D.makeBox(0.5, 0.5)).body;
		run(world, 120);
		check(!box.isAwake(), "잠듦 " + index);
		action(world, ground);
		run(world, 60);
		check(box.getPosition().y > 3, "떨어짐 " + index + " " + box.getPosition().y);
	});

	// 벨트가 돌기 시작하면 위에서 자던 상자가 깬다.
	const world = createWorld();
	const ground = createGround(world);
	const box = createBody(world, dynamic, vector(0, -0.5), E.Polygon2D.makeBox(0.5, 0.5)).body;
	run(world, 120);
	check(!box.isAwake(), "벨트 위에서 잠듦");
	world.getShape(ground.shapeId).setSurfaceSpeed(2);
	run(world, 90);
	checkNear(box.getLinearVelocity().x, 2, 1e-3, "벨트의 속력");
});

// 한꺼번에 옮긴 받침 위의 몸만 깬다. (옮기지 않은 받침 위의 몸은 잠든 채)
test("wakemovedsupports", () => {
	const world = createWorld();
	const pairList = Array.from({ length: 12 }, (_, index) => ({
		support: createBody(world, fixed, vector(index * 4, 0.5), E.Polygon2D.makeBox(1, 0.5)).body,
		sleeper: createBody(world, dynamic, vector(index * 4, -0.5), E.Polygon2D.makeBox(0.5, 0.5)).body,
	}));
	run(world, 200);
	check(pairList.every(({ sleeper }) => !sleeper.isAwake()), "잠듦");
	pairList.forEach(({ support }, index) => index % 3 !== 0 && support.setTransform(vector(index * 4, 50), 0));
	run(world, 60);
	pairList.forEach(({ sleeper }, index) => check(index % 3 !== 0 ? sleeper.getPosition().y > 4 : !sleeper.isAwake(), `옮긴 받침 위만 떨어진다 ${index}`));
});

// 빠른 몸은 얇은 벽을 뚫지 않고, 총알은 움직이는 몸도 뚫지 않는다.
test("continuous", () => {
	const wallList = [E.Segment2D.create(vector(0, -5), vector(0, 5)), E.Polygon2D.makeBox(0.01, 5), null];
	const shotList = [E.Circle2D.create(vector(0, 0), 0.1), E.Polygon2D.makeBox(0.1, 0.1), E.Capsule2D.create(vector(0, -0.2), vector(0, 0.2), 0.05)];
	for (const [wallIndex, wall] of wallList.entries()) {
		for (const [shotIndex, shot] of shotList.entries()) {
			for (const angularVelocity of [0, 30]) {
				const world = createWorld({ gravity: vector(0, 0) });
				if (wall === null) {
					const chainDefinition = new E.ChainDefinition2D();
					chainDefinition.points = [vector(0, -5), vector(0, 0.02), vector(0, 5)];
					world.createChain(world.createBody(new E.BodyDefinition2D()), chainDefinition);
				}
				else {
					createBody(world, fixed, vector(0, 0), wall);
				}
				const body = createBody(world, dynamic, vector(-3, 0), shot, { linearVelocity: vector(300, 0), angularVelocity }).body;
				run(world, 30, () => check(body.getPosition().x < 0.05, "뚫지 않음 " + wallIndex + " " + shotIndex + " " + body.getPosition().x));
			}
		}
	}

	// 끄면 뚫는다.
	const open = createWorld({ gravity: vector(0, 0), enableContinuous: false });
	createBody(open, fixed, vector(0, 0), wallList[0]);
	const loose = createBody(open, dynamic, vector(-3, 0), shotList[0], { linearVelocity: vector(300, 0) }).body;
	run(open, 5);
	check(loose.getPosition().x > 5, "연속 충돌을 끄면 뚫음");

	// 총알과 움직이는 상자.
	for (const isBullet of [false, true]) {
		const world = createWorld({ gravity: vector(0, 0) });
		const target = createBody(world, dynamic, vector(0, 0), E.Polygon2D.makeBox(0.05, 1)).body;
		const bullet = createBody(world, dynamic, vector(-3, 0), shotList[0], { linearVelocity: vector(300, 0), isBullet }).body;
		run(world, 5);
		check((target.getLinearVelocity().x > 1) === isBullet, "총알 " + isBullet + " " + target.getLinearVelocity().x);
		check(bullet.isBullet() === isBullet, "총알 값");
	}

	// 바닥을 빠르게 미끄러지는 상자는 붙들리지 않는다.
	const world = createWorld();
	createGround(world, { friction: 0 });
	const slider = createBody(world, dynamic, vector(-20, -0.25), E.Polygon2D.makeBox(0.25, 0.25), { linearVelocity: vector(60, 0) }).body;
	run(world, 30);
	checkNear(slider.getPosition().x, 10, 0.1, "미끄러짐");
});

// 사슬의 이음매에 걸리지 않고, 한쪽만 막는 사슬은 뒤에서 지나간다.
test("chain", () => {
	for (const geometry of [E.Polygon2D.makeBox(0.3, 0.3), E.Circle2D.create(vector(0, 0), 0.3), E.Capsule2D.create(vector(-0.3, 0), vector(0.3, 0), 0.3)]) {
		const world = createWorld();
		const chainDefinition = new E.ChainDefinition2D();
		chainDefinition.friction = 0;
		for (let index = 0; index <= 80; ++index) {
			chainDefinition.points.push(vector(index * 0.5 - 20, 0));
		}
		const shapeIds = world.createChain(world.createBody(new E.BodyDefinition2D()), chainDefinition);
		checkEqual(shapeIds.length, 80, "선분 수");
		const body = createBody(world, dynamic, vector(-15, -0.3), geometry, { linearVelocity: vector(8, 0), shape: { friction: 0 } }).body;
		let highest = 0;
		run(world, 180, () => {
			highest = Math.min(highest, body.getPosition().y);
		});
		checkNear(toArray(body.getLinearVelocity()), [8, 0], 1e-4, "속도가 그대로");
		check(highest > -0.301, "튀지 않음 " + highest);
		checkNear(body.getAngle(), 0, 1e-4, "돌지 않음");
	}

	// 왼쪽에서 오른쪽으로 적은 사슬의 앞면은 위다.
	const world = createWorld();
	const chainDefinition = new E.ChainDefinition2D();
	chainDefinition.points = [vector(-10, 0), vector(0, 0), vector(10, 0)];
	chainDefinition.isOneSided = true;
	world.createChain(world.createBody(new E.BodyDefinition2D()), chainDefinition);
	const jumper = createBody(world, dynamic, vector(1, 1.5), E.Circle2D.create(vector(0, 0), 0.3), { linearVelocity: vector(0, -9) }).body;
	const faller = createBody(world, dynamic, vector(4, -3), E.Polygon2D.makeBox(0.3, 0.3)).body;
	run(world, 180);
	checkNear([jumper.getPosition().y, faller.getPosition().y], [-0.3, -0.3], 0.01, "뒤에서 지나가고 위에 섬");

	// 겹친 점은 하나로 보고, 고리는 끝을 잇는다.
	const loopDefinition = new E.ChainDefinition2D();
	loopDefinition.points = [vector(0, 0), vector(1, 0), vector(1, 0), vector(1, 1), vector(0, 0)];
	loopDefinition.isLoop = true;
	const bodyId = world.createBody(new E.BodyDefinition2D());
	checkEqual(world.createChain(bodyId, loopDefinition).length, 3, "고리의 선분 수");
	loopDefinition.points = [vector(0, 0), vector(NaN, 0)];
	checkEqual(world.createChain(bodyId, loopDefinition).length, 0, "깨진 점");
});

// 한쪽만 막는 발판: 아래에서 뛰어오르면 지나가고, 위에서 떨어지면 서고, 옆에서는 막히지 않는다.
test("oneway", () => {
	for (const speed of [7, 9, 40]) {
		for (const geometry of [E.Polygon2D.makeBox(0.3, 0.3), E.Circle2D.create(vector(0, 0), 0.3)]) {
			const world = createWorld();
			createGround(world);
			createBody(world, fixed, vector(0, -2), E.Polygon2D.makeBox(3, 0.1), { shape: { isOneWay: true } });
			const body = createBody(world, dynamic, vector(0, -0.3), geometry, { linearVelocity: vector(0, -speed) }).body;
			run(world, 600, (index) => {
				check(index === 0 || world.getContactBeginEvents().length === 0 || body.getPosition().y < -2.35, "지나갈 때는 닿기 사건이 없음");
			});
			checkNear(body.getPosition().y, -2.4, 0.01, "발판 위에 섬 " + speed);
			check(!body.isAwake(), "발판 위에서 잠듦");
		}
	}
	const world = createWorld();
	const platform = createBody(world, fixed, vector(0, -2), E.Polygon2D.makeBox(3, 0.1), { shape: { isOneWay: true } });
	const side = createBody(world, dynamic, vector(-5, -2), E.Circle2D.create(vector(0, 0), 0.3), { linearVelocity: vector(10, 0), gravityScale: 0 }).body;
	run(world, 60);
	checkNear(side.getPosition().x, 5, 1e-6, "옆에서 지나감");
	// 끄면 다 막고, 켜면 아래로 떨어뜨릴 수 있다.
	const box = createBody(world, dynamic, vector(0, -2.4), E.Polygon2D.makeBox(0.3, 0.3)).body;
	run(world, 120);
	check(!box.isAwake(), "잠듦");
	const shape = world.getShape(platform.shapeId);
	check(shape.isOneWay(), "발판 값");
	checkNear(toArray(shape.getOneWayDirection()), [0, -1], 0, "받치는 쪽");
	shape.setOneWayDirection(vector(0, 3));
	run(world, 60);
	check(box.getPosition().y > -1, "받치는 쪽을 뒤집으면 떨어짐");
});

// 표면 속도와 축 잠그기.
test("control", () => {
	const world = createWorld();
	createGround(world, { surfaceSpeed: 3 });
	const box = createBody(world, dynamic, vector(0, -0.5), E.Polygon2D.makeBox(0.5, 0.5)).body;
	run(world, 120);
	checkNear(toArray(box.getLinearVelocity()), [3, 0], 1e-3, "윗면이 오른쪽으로 나름");
	const { positionX, positionY, rotation } = E.MotionLock2D;
	const locked = createBody(world, dynamic, vector(10, -3), E.Polygon2D.makeBox(0.5, 0.2), { motionLocks: positionX | rotation, linearVelocity: vector(4, 0), angularVelocity: 3 }).body;
	const beam = createBody(world, dynamic, vector(20, -3), E.Polygon2D.makeBox(0.5, 0.2), { motionLocks: positionY, linearVelocity: vector(1, 0) }).body;
	run(world, 120);
	checkNear([locked.getPosition().x, locked.getAngle()], [10, 0], 1e-12, "잠근 축");
	checkNear(locked.getPosition().y, -0.2, 0.01, "잠그지 않은 축은 떨어짐");
	checkNear(toArray(beam.getPosition()), [22, -3], 1e-6, "세로를 잠근 몸");
	locked.setMotionLocks(0);
	locked.applyLinearImpulseToCenter(vector(0, -5), true);
	checkEqual(locked.getMotionLocks(), 0, "잠금을 풂");
	run(world, 60);
	check(locked.getPosition().x > 10.1, "풀면 벨트에 실림");
});

// 구름 저항: 구르는 원은 저항 x 중력 / 1.5 로 느려져 멈추고, 기본(0)은 멈추지 않는다.
test("rolling", () => {
	const speed = 2;
	const radius = 0.5;
	const resistance = 0.05;
	const deceleration = resistance * 10 / 1.5;
	const rollBall = (ballResistance, groundResistance, stepCount) => {
		const world = createWorld();
		createBody(world, fixed, vector(0, 0), E.Segment2D.create(vector(-40, 0), vector(40, 0)), { shape: { rollingResistance: groundResistance } });
		const ball = createBody(world, dynamic, vector(0, -radius), E.Circle2D.create(vector(0, 0), radius));
		ball.body.setLinearVelocity(vector(speed, 0));
		ball.body.setAngularVelocity(speed / radius);
		world.getShape(ball.shapeId).setRollingResistance(ballResistance);
		checkEqual(world.getShape(ball.shapeId).getRollingResistance(), ballResistance, "구름 저항 값");
		run(world, stepCount);
		return ball.body;
	};
	const freeBall = rollBall(0, 0, 600);
	check(freeBall.getLinearVelocity().x > 1.98 && freeBall.isAwake(), "저항이 없으면 계속 구름 " + freeBall.getLinearVelocity().x);
	const slowBall = rollBall(resistance, 0, 180);
	checkNear(slowBall.getLinearVelocity().x, speed - deceleration * 3, 0.02, "느려진 속력");
	checkNear(slowBall.getAngularVelocity(), slowBall.getLinearVelocity().x / radius, 0.05, "미끄러지지 않고 구름");
	for (const ball of [rollBall(resistance, 0, 600), rollBall(0, resistance, 600)]) {
		checkNear(ball.getPosition().x, speed * speed / (2 * deceleration), 0.05, "멈춘 자리");
		check(ball.getLinearVelocity().length() === 0 && !ball.isAwake(), "멈춰 잠듦");
	}
});

// 이음매: 모터, 한계, 용수철, 서로 부딪히지 않기, 없애기.
test("joints", () => {
	// 경첩: 모터가 정한 속력으로 돌고, 한계에서 멈추고, 용수철이 목표 각도로 당긴다.
	const world = createWorld({ gravity: vector(0, 0) });
	const hub = createBody(world, fixed, vector(0, 0), E.Circle2D.create(vector(0, 0), 0.1));
	const arm = createBody(world, dynamic, vector(1, 0), E.Polygon2D.makeBox(1, 0.1));
	const hingeDefinition = new E.HingeJointDefinition2D();
	hingeDefinition.bodyIdA = hub.bodyId;
	hingeDefinition.bodyIdB = arm.bodyId;
	hingeDefinition.setWorldFrame(world, vector(0, 0));
	hingeDefinition.enableMotor = true;
	hingeDefinition.motorSpeed = 2;
	hingeDefinition.maxMotorTorque = 20;
	const hingeId = world.createHingeJoint(hingeDefinition);
	run(world, 30);
	checkNear(world.getJointAngle(hingeId), 1, 0.08, "모터가 돌린 각도");
	const hinge = world.getJoint(hingeId);
	hinge.setLimits(-0.5, 1.5);
	hinge.setLimitEnabled(true);
	run(world, 60);
	checkNear(world.getJointAngle(hingeId), 1.5, 0.01, "각도 한계");
	hinge.setMotorEnabled(false);
	hinge.setSpringEnabled(true);
	hinge.setSpringHertz(2);
	hinge.setSpringDampingRatio(1);
	hinge.setSpringTarget(0.25);
	run(world, 240);
	checkNear(world.getJointAngle(hingeId), 0.25, 0.01, "용수철 목표");
	checkNear(toArray(arm.body.getWorldPoint(vector(-1, 0))), [0, 0], 1e-3, "축이 붙어 있음");
	world.destroyJoint(hingeId);
	checkEqual(world.getJoint(hingeId), null, "없앤 이음매");

	// 미닫이: 축을 따라서만 움직이고, 모터와 한계가 있다.
	const rail = createWorld();
	const post = createBody(rail, fixed, vector(0, 0), E.Circle2D.create(vector(0, 0), 0.1));
	const lift = createBody(rail, dynamic, vector(0, 0), E.Polygon2D.makeBox(1, 0.2), { angularVelocity: 5 });
	const sliderDefinition = new E.SliderJointDefinition2D();
	sliderDefinition.bodyIdA = post.bodyId;
	sliderDefinition.bodyIdB = lift.bodyId;
	sliderDefinition.setWorldFrame(rail, vector(0, 0), vector(0, -2));
	sliderDefinition.enableMotor = true;
	sliderDefinition.motorSpeed = 1;
	sliderDefinition.maxMotorForce = 100;
	sliderDefinition.enableLimit = true;
	sliderDefinition.lowerTranslation = 0;
	sliderDefinition.upperTranslation = 1.5;
	const sliderId = rail.createSliderJoint(sliderDefinition);
	run(rail, 60);
	checkNear(rail.getJointTranslation(sliderId), 1, 0.03, "모터가 올린 거리");
	run(rail, 60);
	checkNear(toArray(lift.body.getPosition()), [0, -1.5], 0.01, "위 한계");
	checkNear(lift.body.getAngle(), 0, 1e-3, "돌지 않음");
	rail.getJoint(sliderId).setMotorEnabled(false);
	run(rail, 120);
	checkNear(lift.body.getPosition().y, 0, 0.01, "아래 한계");
	rail.getJoint(sliderId).setSpringTarget(1);
	rail.getJoint(sliderId).setSpringHertz(3);
	rail.getJoint(sliderId).setSpringDampingRatio(1);
	rail.getJoint(sliderId).setSpringEnabled(true);
	run(rail, 240);
	const sag = 10 / ((2 * Math.PI * 3) ** 2);
	checkNear(rail.getJointTranslation(sliderId), 1 - sag, 0.01, "용수철이 받친 높이");

	// 무거운 추를 매단 사슬이 늘어나지 않는다.
	const chain = createWorld();
	let previousId = chain.createBody(new E.BodyDefinition2D());
	let last = null;
	for (let index = 0; index < 20; ++index) {
		last = createBody(chain, dynamic, vector(index + 0.5, 0), E.Capsule2D.create(vector(-0.4, 0), vector(0.4, 0), 0.1));
		const linkDefinition = new E.HingeJointDefinition2D();
		linkDefinition.bodyIdA = previousId;
		linkDefinition.bodyIdB = last.bodyId;
		linkDefinition.setWorldFrame(chain, vector(index, 0));
		chain.createHingeJoint(linkDefinition);
		previousId = last.bodyId;
	}
	let longest = 0;
	run(chain, 600, () => {
		longest = Math.max(longest, last.body.getWorldPoint(vector(0.5, 0)).length());
	});
	check(longest < 20.4, "사슬의 가장 긴 길이 " + longest);

	// 이음매로 이은 두 몸은 부딪히지 않다가, 없애면 다시 부딪힌다. 몸을 없애면 이음매도 없어진다.
	const pair = createWorld({ gravity: vector(0, 0) });
	const first = createBody(pair, dynamic, vector(0, 0), E.Polygon2D.makeBox(0.5, 0.5));
	const second = createBody(pair, dynamic, vector(0.2, 0), E.Polygon2D.makeBox(0.5, 0.5));
	const weldDefinition = new E.WeldJointDefinition2D();
	weldDefinition.bodyIdA = first.bodyId;
	weldDefinition.bodyIdB = second.bodyId;
	weldDefinition.setWorldFrame(pair, vector(0.1, 0));
	const weldId = pair.createWeldJoint(weldDefinition);
	run(pair, 60);
	checkNear(second.body.getPosition().x - first.body.getPosition().x, 0.2, 1e-6, "고정");
	pair.destroyJoint(weldId);
	run(pair, 60);
	check(second.body.getPosition().x - first.body.getPosition().x > 0.98, "다시 부딪힘");
	pair.createWeldJoint(weldDefinition);
	pair.destroyBody(second.bodyId);
	checkEqual(pair.getJointCount(), 0, "몸과 함께 없어진 이음매");
});

// 모터 이음매: 정한 힘까지만 속도를 맞추고, 용수철이 자리와 각도를 따라가게 한다.
test("motorjoint", () => {
	const world = createWorld({ gravity: vector(0, 0) });
	const floor = createBody(world, fixed, vector(0, 0), E.Circle2D.create(vector(0, 0), 0.1));
	const puck = createBody(world, dynamic, vector(5, 0), E.Circle2D.create(vector(0, 0), 0.5), { linearVelocity: vector(3, 4), angularVelocity: 3 });
	const definition = new E.MotorJointDefinition2D();
	checkEqual(world.createMotorJoint(definition), null, "몸이 없는 정의");
	definition.bodyIdA = floor.bodyId;
	definition.bodyIdB = puck.bodyId;
	definition.maxMotorForce = 2 * puck.body.getMass();
	definition.maxMotorTorque = 100;
	const jointId = world.createMotorJoint(definition);
	const joint = world.getJoint(jointId);
	checkEqual(joint.getType(), E.JointType2D.motor, "종류");
	run(world, 60);
	// 속도 5 에서 초당 2 씩 줄고 방향은 그대로다.
	checkNear(toArray(puck.body.getLinearVelocity()), [1.8, 2.4], 1e-6, "마찰이 줄인 속도");
	checkNear(puck.body.getAngularVelocity(), 0, 1e-9, "마찰이 멈춘 돌기");
	run(world, 120);
	checkNear(toArray(puck.body.getLinearVelocity()), [0, 0], 1e-9, "멈춤");
	joint.setLinearVelocity(vector(0, -1));
	joint.setMotorSpeed(2);
	run(world, 120);
	checkNear(toArray(puck.body.getLinearVelocity()), [0, -1], 1e-6, "정한 속도");
	checkNear(puck.body.getAngularVelocity(), 2, 1e-6, "정한 각속도");
	checkNear(toArray(joint.getLinearVelocity()), [0, -1], 0, "속도 반환");

	// 속도 쪽을 끄고 용수철로 바닥의 (0, 0) 에 데려온다. 끈 쪽의 힘은 남지 않는다.
	joint.setMaxMotorForce(0);
	joint.setMaxMotorTorque(0);
	run(world, 1);
	const coasting = puck.body.getLinearVelocity();
	run(world, 30);
	checkNear(toArray(puck.body.getLinearVelocity()), toArray(coasting), 1e-12, "끈 뒤에는 밀지 않음");
	joint.setLinearSpring(2, 1);
	joint.setAngularSpring(2, 1);
	run(world, 240);
	checkNear(toArray(puck.body.getPosition()), [0, 0], 1e-4, "용수철이 데려온 자리");
	checkNear(puck.body.getAngle(), 0, 1e-4, "용수철이 맞춘 각도");

	// 용수철의 힘 한도: 중력보다 약하면 떨어지고, 세면 처지기만 한다.
	const lift = createWorld();
	const anchor = createBody(lift, fixed, vector(0, 0), E.Circle2D.create(vector(0, 0), 0.1));
	const weight = createBody(lift, dynamic, vector(0, 0), E.Polygon2D.makeBox(0.5, 0.5));
	const springDefinition = new E.MotorJointDefinition2D();
	springDefinition.bodyIdA = anchor.bodyId;
	springDefinition.bodyIdB = weight.bodyId;
	springDefinition.setWorldFrame(lift, vector(0, 0));
	springDefinition.linearHertz = 3;
	springDefinition.maxSpringForce = 5 * weight.body.getMass();
	const springId = lift.createMotorJoint(springDefinition);
	run(lift, 60);
	checkNear(weight.body.getLinearVelocity().y, 5, 0.2, "힘이 모자라 떨어짐");
	lift.getJoint(springId).setMaxSpringForce(Infinity);
	run(lift, 240);
	checkNear(weight.body.getPosition().y, 10 / ((2 * Math.PI * 3) ** 2), 1e-3, "처진 자리");

	// 두 동적 몸이면 서로 반대로 밀려 운동량이 그대로다.
	const space = createWorld({ gravity: vector(0, 0), enableSleep: false });
	const left = createBody(space, dynamic, vector(-2, 0), E.Circle2D.create(vector(0, 0), 0.5));
	const right = createBody(space, dynamic, vector(2, 1), E.Circle2D.create(vector(0, 0), 1));
	const pairDefinition = new E.MotorJointDefinition2D();
	pairDefinition.bodyIdA = left.bodyId;
	pairDefinition.bodyIdB = right.bodyId;
	pairDefinition.localAnchorA = vector(3, 0);
	pairDefinition.linearHertz = 1;
	space.createMotorJoint(pairDefinition);
	run(space, 600);
	checkNear(toArray(left.body.getWorldPoint(vector(3, 0))), toArray(right.body.getPosition()), 1e-3, "맞춘 상대 자리");
	const leftMass = left.body.getMass();
	const rightMass = right.body.getMass();
	const momentumX = left.body.getLinearVelocity().x * leftMass + right.body.getLinearVelocity().x * rightMass;
	checkNear(momentumX, 0, 1e-9, "운동량");
	checkNear(left.body.getAngularVelocity(), 0, 1e-6, "저절로 돌지 않음");

	// 도는 발판 위의 몸은 발판이 끄는 대로 돈다.
	const turntable = createBody(space, kinematic, vector(100, 0), E.Circle2D.create(vector(0, 0), 5), { angularVelocity: 0.5 });
	const rider = createBody(space, dynamic, vector(103, 0), E.Circle2D.create(vector(0, 0), 0.5));
	const rideDefinition = new E.MotorJointDefinition2D();
	rideDefinition.bodyIdA = turntable.bodyId;
	rideDefinition.bodyIdB = rider.bodyId;
	rideDefinition.maxMotorForce = 10 * rider.body.getMass();
	rideDefinition.maxMotorTorque = 100;
	space.createMotorJoint(rideDefinition);
	run(space, 120);
	checkNear(rider.body.getLinearVelocity().length(), 1.5, 0.02, "발판을 따라 도는 속력");
	checkNear(rider.body.getAngularVelocity(), 0.5, 1e-6, "발판을 따라 도는 각속도");
});

// 마우스 이음매: 잡은 점이 목표로 가고, 벽에 걸리고, 힘 한도를 지키고, 자던 몸을 깨운다.
// 제자리에 잠긴 몸을 가운데가 아닌 곳에서 끌어도 폭주하지 않고 잡은 점이 목표 쪽으로 돈다. 한 걸음에 크게 도는 몸에 걸린 거리 이음매도 폭주하지 않는다.
test("lockedjoint", () => {
	const world = createWorld({ gravity: vector(0, 0) });
	const ground = createGround(world);
	const dial = createBody(world, dynamic, vector(0, -5), E.Polygon2D.makeBox(1, 0.5), { motionLocks: E.MotionLock2D.positionX | E.MotionLock2D.positionY });
	const definition = new E.MouseJointDefinition2D();
	definition.bodyIdA = ground.bodyId;
	definition.bodyIdB = dial.bodyId;
	definition.setWorldFrame(world, vector(1, -5));
	definition.target = vector(0, -8);
	world.createMouseJoint(definition);
	const spinner = createBody(world, dynamic, vector(20, -5), E.Polygon2D.makeBox(1, 0.5), { motionLocks: E.MotionLock2D.positionX | E.MotionLock2D.positionY });
	const ropeDefinition = new E.DistanceJointDefinition2D();
	ropeDefinition.bodyIdA = ground.bodyId;
	ropeDefinition.bodyIdB = spinner.bodyId;
	ropeDefinition.localAnchorA = vector(ground.body.getLocalPoint(vector(21.5, -6)).x, ground.body.getLocalPoint(vector(21.5, -6)).y);
	ropeDefinition.localAnchorB = vector(0.3, 0.2);
	ropeDefinition.length = 1.25;
	world.createDistanceJoint(ropeDefinition);
	spinner.body.setAngularVelocity(20);
	let fastest = 0;
	for (let step = 0; step < 600; ++step) {
		world.step(STEP, 4);
		fastest = Math.max(fastest, Math.abs(dial.body.getAngularVelocity()), Math.abs(spinner.body.getAngularVelocity()));
	}
	check(fastest < 100, "가장 빠른 회전 " + fastest);
	checkNear(toArray(dial.body.getPosition()), [0, -5], 1e-9, "잠긴 자리");
	checkNear(toArray(dial.body.getWorldPoint(vector(1, 0))), [0, -6], 0.05, "목표 쪽으로 돈 잡은 점");
});

test("mousejoint", () => {
	const world = createWorld();
	const ground = createGround(world);
	const box = createBody(world, dynamic, vector(0, -0.5), E.Polygon2D.makeBox(0.5, 0.5));
	run(world, 180);
	checkEqual(box.body.isAwake(), false, "잠든 상자");
	const definition = new E.MouseJointDefinition2D();
	definition.bodyIdA = ground.bodyId;
	definition.bodyIdB = box.bodyId;
	definition.setWorldFrame(world, vector(0.4, -0.9));
	checkNear(toArray(definition.localAnchorB), [0.4, -0.4], 1e-3, "잡은 자리");
	const jointId = world.createMouseJoint(definition);
	const joint = world.getJoint(jointId);
	checkEqual(joint.getType(), E.JointType2D.mouse, "종류");
	checkEqual(joint.getTarget().x, 0.4, "처음 목표");
	joint.setTarget(vector(3, -4));
	run(world, 300);
	checkEqual(joint.getTarget().y, -4, "옮긴 목표");
	const sag = 10 / ((2 * Math.PI * 4) ** 2);
	checkNear(toArray(box.body.getWorldPoint(definition.localAnchorB)), [3, -4 + sag], 0.02, "목표에 온 잡은 점");

	// 땅 밑을 가리켜도 뚫지 않는다. (땅은 이음매의 A 지만 부딪힌다)
	joint.setTarget(vector(3, 1));
	run(world, 240);
	check(box.body.getPosition().y < -0.4, "땅을 뚫지 않음 " + box.body.getPosition().y);

	// 힘이 무게보다 작으면 못 든다. 깨진 목표는 받지 않는다.
	joint.setTarget(vector(3, -5));
	joint.setTarget(vector(NaN, 0));
	joint.setMaxSpringForce(5 * box.body.getMass());
	run(world, 120);
	check(box.body.getPosition().y > -1.2, "못 듦 " + box.body.getPosition().y);
	checkEqual(joint.getTarget().x, 3, "깨진 목표를 받지 않음");
	world.destroyJoint(jointId);
	run(world, 120);
	checkNear(box.body.getPosition().y, -0.5, 0.02, "놓은 뒤");
	definition.target = vector(0, NaN);
	checkEqual(world.createMouseJoint(definition), null, "깨진 정의");

	// 움직이는 몸을 A 로 주어도 A 는 밀리지 않는다.
	const space = createWorld({ gravity: vector(0, 0) });
	const holder = createBody(space, dynamic, vector(0, 0), E.Circle2D.create(vector(0, 0), 0.5));
	const pulled = createBody(space, dynamic, vector(5, 0), E.Circle2D.create(vector(0, 0), 0.5));
	const pullDefinition = new E.MouseJointDefinition2D();
	pullDefinition.bodyIdA = holder.bodyId;
	pullDefinition.bodyIdB = pulled.bodyId;
	pullDefinition.setWorldFrame(space, vector(5, 0));
	pullDefinition.target = vector(5, 3);
	space.createMouseJoint(pullDefinition);
	run(space, 120);
	checkNear(toArray(pulled.body.getPosition()), [5, 3], 1e-3, "끌린 몸");
	checkNear(toArray(holder.body.getPosition()), [0, 0], 0, "밀리지 않은 A");

	// 한 축이 잠기고 돌지 않는 몸은 남은 축으로만 끌린다.
	const railed = createBody(space, dynamic, vector(20, 0), E.Circle2D.create(vector(0, 0), 0.5), { motionLocks: E.MotionLock2D.positionX | E.MotionLock2D.rotation });
	pullDefinition.bodyIdB = railed.bodyId;
	pullDefinition.setWorldFrame(space, vector(20, 0));
	pullDefinition.target = vector(25, 3);
	space.createMouseJoint(pullDefinition);
	run(space, 120);
	checkNear(toArray(railed.body.getPosition()), [20, 3], 1e-3, "남은 축으로 끌린 몸");

	// 같은 몸을 고정 이음매로 매달면 남은 축이 떨어지지 않게 잡는다.
	const hanging = createWorld();
	const ceiling = createBody(hanging, fixed, vector(0, 0), E.Circle2D.create(vector(0, 0), 0.1));
	const lamp = createBody(hanging, dynamic, vector(0, 2), E.Circle2D.create(vector(0, 0), 0.5), { motionLocks: E.MotionLock2D.positionX | E.MotionLock2D.rotation });
	const lampDefinition = new E.WeldJointDefinition2D();
	lampDefinition.bodyIdA = ceiling.bodyId;
	lampDefinition.bodyIdB = lamp.bodyId;
	lampDefinition.setWorldFrame(hanging, vector(0, 2));
	hanging.createWeldJoint(lampDefinition);
	run(hanging, 120);
	checkNear(toArray(lamp.body.getPosition()), [0, 2], 0.01, "잠긴 몸을 매단 자리");
});

// 캐릭터: 걷기, 벽, 계단, 비탈, 점프, 한쪽만 막는 발판, 움직이는 발판, 벨트, 밀림.
test("character", () => {
	const world = createWorld();
	createGround(world);
	const skin = 0.02;
	function walk(controller, velocity, count, each = null) {
		let fallSpeed = velocity.y;
		for (let index = 0; index < count; ++index) {
			fallSpeed = controller.isGrounded() && index > 0 ? 0 : fallSpeed + 10 * STEP;
			controller.moveBy(world, vector(velocity.x * STEP, fallSpeed * STEP));
			if (each !== null) {
				each(index);
			}
		}
	}
	function createController(x, y) {
		const controller = new E.CharacterController2D(0.4, 1.8);
		controller.setFootPosition(vector(x, y));
		return controller;
	}

	// 떨어져 서고, 가로 속력 그대로 걷고, 벽에서 멈춘다.
	const flat = createController(0, -1);
	walk(flat, vector(0, 0), 60);
	check(flat.isGrounded() && flat.getCollisions() === E.CharacterCollision2D.below, "섬");
	checkNear(toArray(flat.getFootPosition()), [0, -skin], 1e-6, "겉두께만큼 뜸");
	walk(flat, vector(3, 0), 60, () => check(flat.isGrounded(), "걷는 동안 땅에"));
	checkNear(toArray(flat.getFootPosition()), [3, -skin], 1e-6, "걸은 거리");
	createBody(world, fixed, vector(6, -2), E.Polygon2D.makeBox(0.5, 2));
	walk(flat, vector(4, 0), 60);
	checkNear(toArray(flat.getFootPosition()), [5.5 - 0.4 - skin, -skin], 1e-6, "벽에서 겉두께만큼 떨어짐");
	check((flat.getCollisions() & E.CharacterCollision2D.sides) !== 0 && flat.getHits().length > 0, "옆이 막힘");

	// 계단: 0.25 짜리 여섯 칸을 빠르게도 느리게도 오르고, 내려올 때 땅에서 떨어지지 않는다.
	for (let index = 0; index < 6; ++index) {
		const height = 0.25 * (index + 1);
		createBody(world, fixed, vector(-10 - index * 0.4, -height / 2), E.Polygon2D.makeBox(5, height / 2));
	}
	for (const speed of [0.4, 3, 9]) {
		const climber = createController(-4, -0.02);
		walk(climber, vector(-speed, 0), Math.ceil(3.6 / speed / STEP), () => check(climber.isGrounded(), "계단에서 땅에"));
		checkNear(climber.getFootPosition().y, -1.5 - skin, 1e-6, "계단 꼭대기 " + speed);
		walk(climber, vector(speed, 0), Math.ceil(3.8 / speed / STEP), () => check(climber.isGrounded(), "내려오며 땅에 " + speed));
		checkNear(climber.getFootPosition().y, -skin, 1e-6, "계단 아래");
	}

	// 비탈: 35 도는 가로 속력 그대로 오르내리고, 55 도는 오르지 못하고 미끄러져 내린다.
	const rampLength = 10;
	for (const [degree, x] of [[35, 40], [55, 70]]) {
		const angle = degree * Math.PI / 180;
		const center = vector(x + rampLength * Math.cos(angle) + 0.5 * Math.sin(angle), -rampLength * Math.sin(angle) + 0.5 * Math.cos(angle));
		createBody(world, fixed, center, E.Polygon2D.makeBox(rampLength, 0.5), { angle: -angle });
	}
	createBody(world, fixed, vector(60, 0.5), E.Polygon2D.makeBox(30, 0.5));
	const gentle = 35 * Math.PI / 180;
	const hiker = createController(39, -0.02);
	walk(hiker, vector(3, 0), 120, () => check(hiker.isGrounded(), "비탈에서 땅에"));
	checkNear(hiker.getPosition().x, 45, 1e-3, "비탈에서도 가로 속력 그대로");
	checkNear(toArray(hiker.getGroundNormal()), [-Math.sin(gentle), -Math.cos(gentle)], 1e-6, "비탈의 법선");
	const rest = toArray(hiker.getPosition());
	walk(hiker, vector(0, 0), 60);
	checkNear(toArray(hiker.getPosition()), rest, 1e-6, "비탈에 가만히 섬");
	walk(hiker, vector(-6, 0), 40, () => check(hiker.isGrounded(), "내리막에서 땅에 붙음"));
	const steep = 55 * Math.PI / 180;
	const slider = createController(69, -0.02);
	walk(slider, vector(3, 0), 120);
	checkNear(slider.getFootPosition().y, -skin, 1e-6, "가파른 비탈은 벽");
	slider.setFootPosition(vector(74, -4 * Math.tan(steep) - 0.6));
	walk(slider, vector(0, 0), 40);
	check(!slider.isGrounded() && slider.getPosition().x < 73.7, "미끄러져 내림");
	walk(slider, vector(0, 0), 120);
	check(slider.isGrounded(), "비탈 아래에 섬");
	checkNear(slider.getFootPosition().y, -skin, 1e-6, "비탈 아래");

	// 천장에서 멈춘다.
	createBody(world, fixed, vector(20, -3), E.Polygon2D.makeBox(2, 0.5));
	const jumper = createController(20, -0.02);
	walk(jumper, vector(0, 0), 1);
	let isAboveHit = false;
	walk(jumper, vector(0, -6), 20, () => {
		isAboveHit ||= (jumper.getCollisions() & E.CharacterCollision2D.above) !== 0;
		check(jumper.getPosition().y - 0.9 - skin >= -2.5 - 1e-6, "천장을 넘지 않음");
	});
	check(isAboveHit, "천장에 닿음");

	// 한쪽만 막는 발판: 뛰어올라 지나가고, 떨어져 서고, 지나가기를 켜면 내려간다.
	createBody(world, fixed, vector(28, -1.5), E.Polygon2D.makeBox(2, 0.1), { shape: { isOneWay: true } });
	for (const speed of [6, 6.5, 7, 9]) {
		const climber = createController(28, -0.02);
		walk(climber, vector(0, 0), 1);
		walk(climber, vector(0, -speed), 180, () => check((climber.getCollisions() & E.CharacterCollision2D.above) === 0, "발판에 머리가 막히지 않음"));
		checkNear(climber.getFootPosition().y, -1.6 - skin, 1e-6, "발판 위에 섬 " + speed);
		walk(climber, vector(1, 0), 30, () => check(climber.isGrounded(), "발판 위를 걸음"));
		climber.setOneWayIgnored(true);
		check(climber.isOneWayIgnored(), "지나가기 값");
		walk(climber, vector(0, 0), 10);
		climber.setOneWayIgnored(false);
		walk(climber, vector(0, 0), 60);
		checkNear(climber.getFootPosition().y, -skin, 1e-6, "발판 아래로 내려감");
	}
	const passer = createController(24, -1);
	for (let index = 0; index < 120; ++index) {
		passer.moveBy(world, vector(0.05, 0));
	}
	checkNear(passer.getPosition().x, 30, 1e-9, "발판 옆으로 지나감");

	// 움직이는 발판과 벨트를 타고, 밀고 들어온 벽은 저절로 비킨다.
	const platform = createBody(world, kinematic, vector(100, -0.25), E.Polygon2D.makeBox(2, 0.25), { linearVelocity: vector(1, -0.5), shape: { isOneWay: true } });
	const rider = createController(100, -0.52);
	rider.moveBy(world, vector(0, 0.01));
	run(world, 120, () => {
		rider.followGround(world, STEP);
		rider.moveBy(world, vector(0, 0.01));
		check(rider.isGrounded(), "발판 위");
	});
	checkNear(toArray(rider.getFootPosition()), [102, -1.5 - skin], 0.001, "발판을 탐");
	checkNear(toArray(rider.getGroundVelocity(world)), [1, -0.5], 1e-9, "발판의 속도");
	platform.body.setLinearVelocity(vector(0, 0));
	createBody(world, fixed, vector(120, -0.25), E.Polygon2D.makeBox(10, 0.25), { shape: { surfaceSpeed: 2 } });
	const carried = createController(115, -0.52);
	carried.moveBy(world, vector(0, 0.01));
	run(world, 60, () => {
		carried.followGround(world, STEP);
		carried.moveBy(world, vector(0, 0.01));
	});
	checkNear(carried.getPosition().x, 117, 1e-6, "벨트에 실림");
	const pusher = createBody(world, kinematic, vector(140, -1.2), E.Polygon2D.makeBox(0.5, 1), { linearVelocity: vector(2, 0) });
	const pushed = createController(141.2, -0.02);
	pushed.setIgnoredBody(createBody(world, kinematic, vector(141.2, -1), E.Capsule2D.create(vector(0, -0.5), vector(0, 0.5), 0.4)).bodyId);
	run(world, 60, () => pushed.moveBy(world, vector(0, 0)));
	checkNear(pushed.getPosition().x, pusher.body.getPosition().x + 0.5 + 0.42, 1e-4, "벽에 밀림");

	// 사슬 땅의 이음매를 걸리지 않고 지난다.
	const chainDefinition = new E.ChainDefinition2D();
	for (let index = 0; index <= 100; ++index) {
		chainDefinition.points.push(vector(-100 + index * 0.3, -5));
	}
	world.createChain(world.createBody(new E.BodyDefinition2D()), chainDefinition);
	const surveyor = createController(-99, -5.02);
	walk(surveyor, vector(5, 0), 240, () => check(surveyor.isGrounded(), "사슬 위"));
	checkNear(toArray(surveyor.getFootPosition()), [-79, -5 - skin], 1e-6, "사슬 위를 곧게 걸음");
});

// 깨진 값은 받지 않거나 기본값으로 바꾸고, 월드는 계속 돈다.
test("brokenvalues", () => {
	for (const value of [NaN, Infinity, -Infinity, 1e300]) {
		const world = createWorld();
		createGround(world);
		const box = createBody(world, dynamic, vector(5, -0.5), E.Polygon2D.makeBox(0.5, 0.5));
		const broken = createBody(world, dynamic, vector(value, value), E.Circle2D.create(vector(0, 0), 0.5), { angle: value, linearVelocity: vector(value, 0), angularVelocity: value, linearDamping: value, gravityScale: value, shape: { density: value, friction: value, restitution: value, surfaceSpeed: value } });
		check(broken.shapeId !== null, "값이 깨진 몸");
		const geometryList = [E.Circle2D.create(vector(0, 0), value), E.Circle2D.create(vector(value, 0), 1), E.Capsule2D.create(vector(0, value), vector(0, 1), 0.5), E.Polygon2D.makeBox(value, 1), E.Segment2D.create(vector(0, 0), vector(value, 0)), E.Polygon2D.makeRoundedBox(1, 1, value)];
		for (const geometry of geometryList) {
			checkEqual(world.createShape(box.bodyId, new E.ShapeDefinition2D(), geometry), null, "깨진 모양 " + value);
		}
		checkEqual(E.Polygon2D.makePolygon([vector(0, 0), vector(value, 0), vector(0, 1)], 0), null, "깨진 다각형");
		box.body.setLinearVelocity(vector(value, 0));
		box.body.setAngularVelocity(value);
		box.body.setTransform(vector(value, 0), 0);
		box.body.applyForce(vector(value, 0), vector(0, 0), true);
		box.body.applyLinearImpulse(vector(0, 0), vector(value, 0), true);
		box.body.applyTorque(value, true);
		world.setGravity(vector(value, 0));
		const jointDefinition = new E.HingeJointDefinition2D();
		jointDefinition.bodyIdA = box.bodyId;
		jointDefinition.bodyIdB = broken.bodyId;
		jointDefinition.localAnchorA = vector(value, 0);
		checkEqual(world.createHingeJoint(jointDefinition), null, "깨진 닻");
		const all = new E.QueryFilter2D();
		checkEqual(world.castRayClosest(vector(value, 0), vector(1, 0), all), null, "깨진 광선");
		checkEqual(world.castShapeClosest(E.Circle2D.create(vector(0, 0), 1), vector(0, 0), value, vector(1, 0), all), null, "깨진 쓸기");
		const controller = new E.CharacterController2D(value, value);
		controller.setPosition(vector(value, 0));
		controller.setSlopeLimit(value);
		controller.moveBy(world, vector(value, 0.1));
		check(Number.isFinite(controller.getPosition().x) && Number.isFinite(controller.getPosition().y), "캐릭터 자리");
		for (let index = 0; index < 60; ++index) {
			world.step(index === 10 ? value : STEP, index === 20 ? value : 4);
		}
		checkNear(toArray(box.body.getPosition()), [5, -0.5], 0.01, "상자는 그대로 " + value);
	}
	const world = createWorld();
	const bodyId = world.createBody(new E.BodyDefinition2D());
	for (const geometry of [E.Circle2D.create(vector(0, 0), 0), E.Circle2D.create(vector(0, 0), -1), E.Polygon2D.makeBox(0, 1), E.Polygon2D.makeBox(-1, 1), E.Segment2D.create(vector(1, 1), vector(1, 1))]) {
		checkEqual(world.createShape(bodyId, new E.ShapeDefinition2D(), geometry), null, "크기 0 이거나 음수");
	}
	for (const [timeStep, subStepCount] of [[0, 4], [-1, 4], [NaN, 4], [5e-324, 4], [STEP, 0], [STEP, NaN]]) {
		world.step(timeStep, subStepCount);
	}
});

// 몸이 많아도 돌고, 같은 장면은 두 번 돌려도 비트까지 같다.
test("determinism", () => {
	function runScene() {
		const world = createWorld();
		createGround(world);
		const bodyList = [];
		for (let index = 0; index < 1200; ++index) {
			const geometry = [E.Polygon2D.makeBox(0.3, 0.3), E.Circle2D.create(vector(0, 0), 0.3), E.Capsule2D.create(vector(-0.2, 0), vector(0.2, 0), 0.2)][index % 3];
			bodyList.push(createBody(world, dynamic, vector((index % 40) * 0.7 - 14 + 0.01 * (index % 7), -0.5 - Math.floor(index / 40) * 0.7), geometry).body);
		}
		run(world, 60);
		check(world.getBroadPhaseTree().validate(), "넓은 단계 나무");
		return bodyList.map((body) => [...toArray(body.getPosition()), ...toArray(body.getLinearVelocity()), body.getAngularVelocity()]).flat();
	}
	const first = runScene();
	const second = runScene();
	check(first.every((value, index) => Number.isFinite(value) && Object.is(value, second[index])), "두 번이 같음");
});

// 만든 뒤에 몸의 종류를 바꾼다.
test("bodyType", () => {
	const types = E.BodyType2D;
	// 정적 발판 위에 잠든 상자: 발판이 동적 몸이 되면 상자도 깨어 같이 떨어진다.
	const world = createWorld();
	createGround(world);
	const ledge = createBody(world, types.static, vector(0, -5), E.Polygon2D.makeBox(2, 0.5));
	const rider = createBody(world, types.dynamic, vector(0, -6), E.Polygon2D.makeBox(0.5, 0.5));
	run(world, 120);
	check(!rider.body.isAwake() && world.getAwakeBodyCount() === 0, "상자가 잠듦");
	checkEqual(ledge.body.getMass(), 0, "정적 몸의 질량");
	check(world.setBodyType(ledge.bodyId, types.dynamic), "동적으로");
	check(ledge.body.getType() === types.dynamic && ledge.body.isAwake() && rider.body.isAwake(), "둘 다 깸");
	checkNear(ledge.body.getMass(), 4, 1e-9, "질량을 바로 셈함");
	run(world, 180);
	checkNear(Math.abs(ledge.body.getPosition().y), 0.5, 0.02, "발판이 바닥에");
	checkNear(Math.abs(rider.body.getPosition().y), 1.5, 0.03, "상자가 그 위에");

	// 동적에서 정적: 그 자리에 선다. 바닥과의 닿음이 끝나고 위의 상자는 그대로 얹혀 있다.
	check(world.setBodyType(ledge.bodyId, types.static), "정적으로");
	checkEqual(ledge.body.getMass(), 0, "다시 질량 0");
	check(!ledge.body.isAwake(), "정적 몸은 깨어 있지 않음");
	const restPosition = toArray(ledge.body.getPosition());
	world.step(STEP, 4);
	checkEqual(world.getContactEndEvents().length, 1, "바닥과의 닿음 끝");
	run(world, 120);
	checkEqual(toArray(ledge.body.getPosition()).join(), restPosition.join(), "자리가 그대로");
	checkNear(Math.abs(rider.body.getPosition().y), 1.5, 0.03, "상자도 그대로");

	// 날아가던 몸을 세우면 속도가 0 이고, 다시 풀면 거기서 떨어진다.
	const flying = createBody(world, types.dynamic, vector(20, -10), E.Polygon2D.makeBox(0.5, 0.5), { linearVelocity: vector(1, 2), angularVelocity: 3 });
	run(world, 5);
	world.setBodyType(flying.bodyId, types.static);
	checkEqual(toArray(flying.body.getLinearVelocity()).join(), [0, 0].join(), "멈춤");
	const stopped = toArray(flying.body.getPosition());
	run(world, 30);
	checkEqual(toArray(flying.body.getPosition()).join(), stopped.join(), "떠 있음");
	world.setBodyType(flying.bodyId, types.dynamic);
	run(world, 200);
	checkNear(Math.abs(flying.body.getPosition().y), 0.5, 0.02, "다시 떨어짐");

	// 바닥을 지나던 운동학 몸이 동적 몸이 되면 그때부터 바닥과 부딪힌다.
	const lift = createBody(world, types.kinematic, vector(-20, -0.4), E.Polygon2D.makeBox(0.5, 0.5));
	run(world, 3);
	check(!world.getContactBeginEvents().some((event) => event.shapeIdA.equals(lift.shapeId) || event.shapeIdB.equals(lift.shapeId)), "운동학 몸은 바닥과 닿지 않음");
	world.setBodyType(lift.bodyId, types.dynamic);
	world.step(STEP, 4);
	checkEqual(world.getContactBeginEvents().length, 1, "바닥과 닿기 시작");
	run(world, 120);
	checkNear(Math.abs(lift.body.getPosition().y), 0.5, 0.02, "바닥 위로 밀려 나옴");

	// 질량 중심이 원점과 다른 몸은 운동학 몸이 되어도 원점의 속도가 이어진다.
	const lopsided = createBody(world, types.dynamic, vector(30, -30), E.Circle2D.create(vector(1, 0), 0.5), { linearVelocity: vector(1, 2), angularVelocity: 3 });
	const before = toArray(lopsided.body.getWorldPointVelocity(lopsided.body.getPosition()));
	world.setBodyType(lopsided.bodyId, types.kinematic);
	checkNear(toArray(lopsided.body.getWorldPointVelocity(lopsided.body.getPosition())), before, 1e-12, "원점의 속도");
	checkNear(toArray(lopsided.body.getLinearVelocity()), before, 1e-12, "운동학 몸의 속도는 원점의 속도");
	world.setBodyType(lopsided.bodyId, types.dynamic);
	checkNear(toArray(lopsided.body.getWorldPointVelocity(lopsided.body.getPosition())), before, 1e-12, "돌아와도 같음");

	// 정적 몸에 붙은 센서: 안에 있는 정적 몸은 보지 않다가, 운동학 몸이 되면 들어오고, 돌아가면 나간다.
	const sensorWorld = createWorld();
	createBody(sensorWorld, types.static, vector(0, 0), E.Polygon2D.makeBox(2, 0.5), { shape: { isSensor: true } });
	const visitor = createBody(sensorWorld, types.static, vector(0, 0), E.Polygon2D.makeBox(0.5, 0.5), { shape: { enableSensorEvents: true } });
	sensorWorld.step(STEP, 4);
	checkEqual(sensorWorld.getSensorBeginEvents().length, 0, "정적끼리는 보지 않음");
	sensorWorld.setBodyType(visitor.bodyId, types.kinematic);
	sensorWorld.step(STEP, 4);
	checkEqual(sensorWorld.getSensorBeginEvents().length, 1, "들어옴");
	sensorWorld.setBodyType(visitor.bodyId, types.static);
	sensorWorld.step(STEP, 4);
	checkEqual(sensorWorld.getSensorEndEvents().length, 1, "나감");

	// 될 수 없는 것.
	check(world.setBodyType(ledge.bodyId, types.static), "같은 종류는 참");
	check(!world.setBodyType(ledge.bodyId, 7) && ledge.body.getType() === types.static, "없는 종류");
	world.destroyBody(ledge.bodyId);
	check(!world.setBodyType(ledge.bodyId, types.dynamic), "없앤 몸");
	check(world.getBroadPhaseTree().validate(), "넓은 단계 나무");
});

for (const [name, action] of testList) {
	if (argumentList.length > 0 && !argumentList.includes(name)) {
		continue;
	}
	action();
}
finish("2D 물리 시험");
