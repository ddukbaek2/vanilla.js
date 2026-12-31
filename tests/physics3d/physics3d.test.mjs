//==============================================================================
// 3D 물리 시험. (node tests/physics3d/physics3d.test.mjs)
// - 두 엔진 비교 장면은 tools/physics3dcompare.mjs --check 로 따로 본다. (러스트 판 comparison.txt 와 비트까지 같은지)
// - 러스트 판 src/physics3d/tests.rs 의 같은 이름 시험과 같은 입력, 같은 기댓값을 본다.
//==============================================================================
import { TerrainData, Quaternion, Vector3 } from "../../import.js";
import * as E from "../../import.js";
import { PhysicsMath2D } from "../../src/base/physicsmath2d.js";
import { DistanceWork3D, computeDistance } from "../../src/physics3d/distance3d.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const STEP = 1 / 60;
const argumentList = process.argv.slice(2);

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
// 월드 만들기. (바꿀 값만 넘긴다)
//==============================================================================
function createWorld(options = {}) {
	const worldDefinition = new E.WorldDefinition3D(1);
	Object.assign(worldDefinition, options);
	return new E.PhysicsWorld3D(worldDefinition);
}

//==============================================================================
// 몸 하나와 모양 하나 만들기. (options.shape 는 모양 정의에 넣을 값)
//==============================================================================
function createBody(world, type, position, geometry, options = {}) {
	const bodyDefinition = new E.BodyDefinition3D();
	bodyDefinition.type = type;
	bodyDefinition.position = position;
	const { shape, ...bodyOptions } = options;
	Object.assign(bodyDefinition, bodyOptions);
	const bodyId = world.createBody(bodyDefinition);
	const shapeDefinition = new E.ShapeDefinition3D();
	Object.assign(shapeDefinition, shape ?? {});
	const shapeId = world.createShape(bodyId, shapeDefinition, geometry);
	return { bodyId, shapeId, body: world.getBody(bodyId) };
}

//==============================================================================
// 윗면이 y = 0 인 넓은 바닥.
//==============================================================================
function createGround(world, shape = {}) {
	return createBody(world, E.BodyType3D.static, vector(0, -0.5, 0), E.Box3D.makeBox(50, 0.5, 50), { shape });
}

//==============================================================================
// 평평한 격자 메시. (한 변 size 를 count 칸으로, 높이는 heightAt)
//==============================================================================
function createGridMesh(size, count, heightAt) {
	const positions = [];
	const indices = [];
	for (let row = 0; row <= count; ++row) {
		for (let column = 0; column <= count; ++column) {
			const x = (column / count - 0.5) * size;
			const z = (row / count - 0.5) * size;
			positions.push(x, heightAt(x, z), z);
		}
	}
	const width = count + 1;
	for (let row = 0; row < count; ++row) {
		for (let column = 0; column < count; ++column) {
			const first = row * width + column;
			indices.push(first, first + width, first + width + 1, first, first + width + 1, first + 1);
		}
	}
	return E.TriangleMesh3D.create(positions, indices);
}

//==============================================================================
// 걸음 여럿 돌리기.
//==============================================================================
function runWorld(world, count) {
	for (let index = 0; index < count; ++index) {
		world.step(STEP, 4);
	}
}

const testList = [];
function test(name, action) {
	testList.push([name, action]);
}

// 축 회전과 오일러 회전은 식과 같고, 텐서의 역은 되돌린다.
test("math", () => {
	const rotation = E.PhysicsMath3D.computeRotation(vector(0, 0, 2), 0.5 * Math.PI);
	checkNear(toArray(E.PhysicsMath3D.rotateVector(rotation, vector(1, 0, 0))), [0, 1, 0], 1e-15, "z 축 90 도");
	checkNear(toArray(E.PhysicsMath3D.inverseRotateVector(rotation, vector(0, 1, 0))), [1, 0, 0], 1e-15, "거꾸로");
	const euler = E.PhysicsMath3D.computeEulerRotation(0.3, -0.7, 1.1);
	const engineEuler = Quaternion.createFromEuler(0.3, -0.7, 1.1);
	checkNear([euler.x, euler.y, euler.z, euler.w], [engineEuler.x, engineEuler.y, engineEuler.z, engineEuler.w], 1e-15, "오일러");
	const tensor = E.InertiaTensor3D.create(4, 5, 6, 0.5, -0.3, 0.2);
	const input = vector(0.7, -1.2, 0.4);
	checkNear(toArray(tensor.inverse().multiplyVector(tensor.multiplyVector(input))), toArray(input), 1e-14, "역텐서");
	const rotated = E.InertiaTensor3D.create(1, 2, 3, 0, 0, 0).rotate(rotation);
	checkNear([rotated.xx, rotated.yy, rotated.zz, rotated.xy], [2, 1, 3, 0], 1e-14, "돌린 텐서");
});

// 볼록 껍질: 속의 점과 겹친 점을 버리고, 한 평면의 삼각형을 합친다.
test("hull", () => {
	const cubePoints = [];
	for (let index = 0; index < 8; ++index) {
		cubePoints.push(vector(index & 1 ? 1 : -1, index & 2 ? 2 : -2, index & 4 ? 3 : -3));
	}
	for (let index = 0; index < 50; ++index) {
		cubePoints.push(vector(Math.sin(index) * 0.9, Math.cos(index * 1.7) * 1.9, Math.sin(index * 2.3) * 2.9));
	}
	// 면 위와 모서리 위의 점, 겹친 점.
	cubePoints.push(vector(1, 0, 0), vector(1, 2, 0), vector(1, 1.5, -2), vector(-1, -2, -3));
	const cube = E.ConvexHull3D.makeHull(cubePoints);
	check(cube.getVertexCount() === 8 && cube.getFaceCount() === 6, "상자 껍질 " + cube.getVertexCount() + " " + cube.getFaceCount());
	checkNear(cube.getVolume(), 48, 1e-10, "상자 부피");
	const spherePoints = [];
	for (let index = 0; index < 400; ++index) {
		const y = 1 - 2 * (index + 0.5) / 400;
		const radius = Math.sqrt(1 - y * y);
		spherePoints.push(vector(Math.cos(index * 2.399963) * radius, y, Math.sin(index * 2.399963) * radius));
	}
	const small = E.ConvexHull3D.makeHull(spherePoints, 24);
	const large = E.ConvexHull3D.makeHull(spherePoints, 64);
	check(small.getVertexCount() <= 24 && large.getVertexCount() <= 64, "꼭짓점 한도");
	check(small.getVolume() < large.getVolume() && large.getVolume() > 0.85 * 4 / 3 * Math.PI && large.getVolume() < 4 / 3 * Math.PI, "공 껍질 부피 " + small.getVolume() + " " + large.getVolume());
	check(large.getVertexCount() - (3 * large.getVertexCount() - 6) + large.getFaceCount() <= 2, "오일러 수");
	check(E.ConvexHull3D.makeHull([vector(0, 0, 0), vector(1, 0, 0), vector(0, 1, 0), vector(1, 1, 0)]) === null, "평평한 점");
	check(E.ConvexHull3D.makeHull([vector(0, 0, 0), vector(1, 0, 0), vector(0, 1, 0)]) === null, "점 셋");
});

// 질량, 질량 중심, 관성 텐서를 식과 견준다.
test("inertia", () => {
	const world = createWorld();
	const density = { density: 2 };
	const sphere = createBody(world, E.BodyType3D.dynamic, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { shape: density }).body;
	const sphereMass = 2 * 4 / 3 * Math.PI * 0.125;
	checkNear(sphere.getMass(), sphereMass, 1e-14, "공 질량");
	checkNear(sphere.getLocalInertiaTensor().xx, 0.4 * sphereMass * 0.25, 1e-14, "공 관성");
	const box = createBody(world, E.BodyType3D.dynamic, vector(0, 0, 0), E.Box3D.makeBox(0.5, 1, 1.5), { shape: density }).body;
	checkNear(box.getMass(), 12, 1e-13, "상자 질량");
	const boxInertia = box.getLocalInertiaTensor();
	checkNear([boxInertia.xx, boxInertia.yy, boxInertia.zz, boxInertia.xy, boxInertia.xz, boxInertia.yz], [13, 10, 5, 0, 0, 0], 1e-12, "상자 관성");
	// 점 무리로 지은 같은 상자는 같은 값이다.
	const points = [];
	for (let index = 0; index < 8; ++index) {
		points.push(vector(index & 1 ? 0.5 : -0.5, index & 2 ? 1 : -1, index & 4 ? 1.5 : -1.5));
	}
	const hullInertia = createBody(world, E.BodyType3D.dynamic, vector(0, 0, 0), E.ConvexHull3D.makeHull(points), { shape: density }).body.getLocalInertiaTensor();
	checkNear([hullInertia.xx, hullInertia.yy, hullInertia.zz], [13, 10, 5], 1e-12, "다면체 관성");
	// 캡슐: 식을 가늘게 자른 원판의 합과 견준다.
	const capsule = createBody(world, E.BodyType3D.dynamic, vector(0, 0, 0), E.Capsule3D.create(vector(0, -0.6, 0), vector(0, 0.6, 0), 0.4)).body;
	let mass = 0;
	let axial = 0;
	let lateral = 0;
	const sliceCount = 200000;
	for (let index = 0; index < sliceCount; ++index) {
		const y = -1 + 2 * (index + 0.5) / sliceCount;
		const beyond = Math.max(0, Math.abs(y) - 0.6);
		const radiusSquared = 0.16 - beyond * beyond;
		const slice = Math.PI * radiusSquared * 2 / sliceCount;
		mass += slice;
		axial += 0.5 * slice * radiusSquared;
		lateral += slice * (0.25 * radiusSquared + y * y);
	}
	const capsuleInertia = capsule.getLocalInertiaTensor();
	checkNear([capsule.getMass(), capsuleInertia.yy, capsuleInertia.xx, capsuleInertia.zz], [mass, axial, lateral, lateral], 1e-9, "캡슐 질량과 관성");
	// 합친 몸: 두 상자를 붙인 것은 긴 상자 하나와 같다. 밀도가 다르면 중심이 옮겨진다.
	const pairId = world.createBody(Object.assign(new E.BodyDefinition3D(), { type: E.BodyType3D.dynamic }));
	const pairDefinition = new E.ShapeDefinition3D();
	world.createShape(pairId, pairDefinition, E.Box3D.makeOffsetBox(0.5, 0.5, 0.5, vector(-0.5, 0, 0), Quaternion.identity()));
	const secondShapeId = world.createShape(pairId, pairDefinition, E.Box3D.makeOffsetBox(0.5, 0.5, 0.5, vector(0.5, 0, 0), E.PhysicsMath3D.computeRotation(vector(1, 0, 0), 0.5 * Math.PI)));
	const pair = world.getBody(pairId);
	const pairInertia = pair.getLocalInertiaTensor();
	checkNear([pair.getMass(), pairInertia.xx, pairInertia.yy, pairInertia.zz], [2, 2 * (1 + 1) / 12, 2 * (4 + 1) / 12, 2 * (4 + 1) / 12], 1e-13, "합친 몸");
	world.destroyShape(secondShapeId);
	checkNear(toArray(pair.getLocalCenterOfMass()), [-0.5, 0, 0], 1e-14, "모양을 뺀 뒤 중심");
	const heavyDefinition = new E.ShapeDefinition3D();
	heavyDefinition.density = 3;
	world.createShape(pairId, heavyDefinition, E.Box3D.makeOffsetBox(0.5, 0.5, 0.5, vector(0.5, 0, 0), Quaternion.identity()));
	checkNear(toArray(pair.getLocalCenterOfMass()), [0.25, 0, 0], 1e-14, "밀도가 다른 중심");
	checkNear(pair.getLocalInertiaTensor().yy, 1 / 6 + 0.75 * 0.75 + 3 / 6 + 3 * 0.25 * 0.25, 1e-13, "평행축");
});

// 자유 낙하는 하위 걸음 적분의 값과 같고, 떨어진 공, 상자, 캡슐, 다면체가 제 높이에 멈춘다.
test("fall", () => {
	const world = createWorld();
	const free = createBody(world, E.BodyType3D.dynamic, vector(0, 100, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5)).body;
	for (let index = 0; index < 60; ++index) {
		world.step(STEP, 4);
	}
	// 반 걸음 앞선 오일러: y = y0 - g h h n (n + 1) / 2.
	checkNear(free.getPosition().y, 100 - 10 * (1 / 240) ** 2 * 240 * 241 / 2, 1e-10, "자유 낙하 거리");
	checkNear(free.getLinearVelocity().y, -10, 1e-11, "자유 낙하 속도");
	createGround(world);
	const sphere = createBody(world, E.BodyType3D.dynamic, vector(0, 2, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5)).body;
	const box = createBody(world, E.BodyType3D.dynamic, vector(3, 2, 0), E.Box3D.makeBox(0.5, 0.25, 0.5)).body;
	const capsule = createBody(world, E.BodyType3D.dynamic, vector(6, 2, 0), E.Capsule3D.create(vector(-0.5, 0, 0), vector(0.5, 0, 0), 0.3)).body;
	const tetrahedron = E.ConvexHull3D.makeHull([vector(-1, 0, -1), vector(1, 0, -1), vector(0, 0, 1), vector(0, 1.5, 0)]);
	const hull = createBody(world, E.BodyType3D.dynamic, vector(10, 2, 0), tetrahedron).body;
	free.setTransform(vector(-3, 20, 0), Quaternion.identity());
	free.setLinearVelocity(vector(0, 0, 0));
	for (let index = 0; index < 360; ++index) {
		world.step(STEP, 4);
	}
	const heightList = [sphere, box, capsule, hull, free].map((body) => body.getPosition().y);
	checkNear(heightList, [0.5, 0.25, 0.3, 0, 0.5], 0.002, "멈춘 높이");
	check(world.getAwakeBodyCount() === 0, "모두 잠듦");
	check(world.getBroadPhaseTree().validate(), "넓은 단계 나무");
});

// 상자 10 층이 10 초 뒤에도 서 있다. (잠자기를 꺼도)
test("stack", () => {
	const world = createWorld({ enableSleep: false });
	createGround(world);
	const bodyList = [];
	for (let index = 0; index < 10; ++index) {
		bodyList.push(createBody(world, E.BodyType3D.dynamic, vector(0, 0.5 + index, 0), E.Box3D.makeBox(0.5, 0.5, 0.5)).body);
	}
	for (let index = 0; index < 600; ++index) {
		world.step(STEP, 4);
	}
	for (let index = 0; index < 10; ++index) {
		const position = bodyList[index].getPosition();
		checkNear([position.x, position.y, position.z], [0, 0.5 + index, 0], 0.03, "층 " + index);
		check(bodyList[index].getWorldVector(vector(0, 1, 0)).y > 0.9999, "기울기 " + index);
	}
	checkNear(toArray(bodyList[9].getLinearVelocity()), [0, 0, 0], 0.001, "꼭대기 속도");
	// 틈을 두고 떨어뜨려 쌓은 탑도 떨지 않고 잠든다.
	for (let count = 1; count <= 10; ++count) {
		for (const gap of [1.02, 1.1, 1.2]) {
			const towerWorld = createWorld();
			createGround(towerWorld);
			for (let index = 0; index < count; ++index) {
				createBody(towerWorld, E.BodyType3D.dynamic, vector(0, 0.5 + index * gap, 0), E.Box3D.makeBox(0.5, 0.5, 0.5));
			}
			let stepCount = 0;
			while (towerWorld.getAwakeBodyCount() > 0 && stepCount < 300) {
				towerWorld.step(STEP, 4);
				++stepCount;
			}
			check(stepCount < 300, "탑 " + count + " 층 틈 " + gap + " 이 잠듦");
		}
	}
});

// 비탈: 마찰이 기울기의 탄젠트보다 크면 서고, 작으면 g (sin - mu cos) 로 미끄러진다.
test("incline", () => {
	const angle = 0.4;
	const tangent = Math.tan(angle);
	for (const [friction, isSliding] of [[tangent * 1.05, false], [tangent * 0.95, true], [0.2, true]]) {
		const world = createWorld({ enableSleep: false });
		const rotation = E.PhysicsMath3D.computeRotation(vector(0, 0, 1), -angle);
		const shape = { friction };
		createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Box3D.makeBox(50, 0.5, 5), { rotation, shape });
		const start = E.PhysicsMath3D.rotateVector(rotation, vector(0, 0.75, 0));
		const box = createBody(world, E.BodyType3D.dynamic, start, E.Box3D.makeBox(0.5, 0.25, 0.5), { rotation, shape }).body;
		for (let index = 0; index < 30; ++index) {
			world.step(STEP, 4);
		}
		const speed0 = box.getLinearVelocity().length();
		for (let index = 0; index < 60; ++index) {
			world.step(STEP, 4);
		}
		const speed1 = box.getLinearVelocity().length();
		if (isSliding) {
			checkNear(speed1 - speed0, 10 * (Math.sin(angle) - friction * Math.cos(angle)), 0.01, "미끄러지는 가속도 " + friction);
		}
		else {
			checkNear(speed1, 0, 0.001, "서 있음 " + friction);
			checkNear(box.getPosition().distance(start), 0, 0.01, "제자리 " + friction);
		}
	}
});

// 반발: 튄 높이가 반발 계수의 제곱에 맞고, 0 이면 튀지 않는다.
test("restitution", () => {
	for (const restitution of [0, 0.5, 0.8]) {
		const world = createWorld();
		createGround(world);
		const ball = createBody(world, E.BodyType3D.dynamic, vector(0, 4.5, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { shape: { restitution } }).body;
		let hasHit = false;
		let bounceHeight = 0;
		for (let index = 0; index < 240; ++index) {
			world.step(STEP, 4);
			if (ball.getLinearVelocity().y > -0.01 && ball.getPosition().y < 0.7) {
				hasHit = true;
			}
			if (hasHit) {
				bounceHeight = Math.max(bounceHeight, ball.getPosition().y - 0.5);
			}
		}
		checkNear(bounceHeight, 4 * restitution * restitution, 0.12, "튄 높이 " + restitution);
	}
});

// 중력 없이 부딪히는 몸들의 운동량과 각운동량이 남는다.
test("momentum", () => {
	const world = createWorld({ gravity: vector(0, 0, 0), enableSleep: false });
	const bodyList = [
		createBody(world, E.BodyType3D.dynamic, vector(-3, 0.2, 0), E.Box3D.makeBox(0.5, 0.5, 0.5), { linearVelocity: vector(3, 0, 0), angularVelocity: vector(0, 1, 2), shape: { restitution: 0.5 } }).body,
		createBody(world, E.BodyType3D.dynamic, vector(0, 0, 0.1), E.Sphere3D.create(vector(0, 0, 0), 0.6), { linearVelocity: vector(-1, 0.1, 0), shape: { restitution: 0.5 } }).body,
		createBody(world, E.BodyType3D.dynamic, vector(3, -0.2, 0), E.Capsule3D.create(vector(0, -0.5, 0), vector(0, 0.5, 0), 0.4), { linearVelocity: vector(-2, 0, 0.2), angularVelocity: vector(1, 0, 0) }).body,
	];
	function measure() {
		let linear = vector(0, 0, 0);
		let angular = vector(0, 0, 0);
		for (const body of bodyList) {
			const momentum = body.getLinearVelocity().multiplyScalar(body.getMass());
			linear = linear.add(momentum);
			angular = angular.add(body.getAngularMomentum()).add(body.getWorldCenterOfMass().cross(momentum));
		}
		return [toArray(linear), toArray(angular)];
	}
	const [linearBefore, angularBefore] = measure();
	let contactCount = 0;
	for (let index = 0; index < 180; ++index) {
		world.step(STEP, 4);
		contactCount += world.getContactBeginEvents().length;
	}
	const [linearAfter, angularAfter] = measure();
	check(contactCount >= 2, "부딪힘 " + contactCount);
	checkNear(linearAfter, linearBefore, 1e-12, "운동량");
	checkNear(angularAfter, angularBefore, 0.05, "각운동량");
});

// 관성이 축마다 다른 몸이 홀로 돌면 각운동량이 끝자리까지 남고, 에너지가 거의 그대로이며, 가운데 축으로 돌면 뒤집힌다.
test("gyroscopic", () => {
	const world = createWorld({ gravity: vector(0, 0, 0), enableSleep: false });
	const body = createBody(world, E.BodyType3D.dynamic, vector(0, 0, 0), E.Box3D.makeBox(0.5, 1, 0.1), { angularVelocity: vector(5, 0.01, 0) }).body;
	const momentumBefore = toArray(body.getAngularMomentum());
	const energyBefore = body.getAngularMomentum().dot(body.getAngularVelocity());
	let lowest = 1;
	const startAxis = body.getWorldVector(vector(1, 0, 0));
	for (let index = 0; index < 1200; ++index) {
		world.step(STEP, 4);
		lowest = Math.min(lowest, body.getWorldVector(vector(1, 0, 0)).dot(startAxis));
	}
	checkNear(toArray(body.getAngularMomentum()), momentumBefore, 1e-10, "각운동량");
	checkNear(body.getAngularMomentum().dot(body.getAngularVelocity()) / energyBefore, 1, 0.01, "에너지");
	check(lowest < -0.95, "가운데 축 뒤집힘 " + lowest);
});

// 빠른 공이 얇은 벽(상자, 메시)을 뚫지 않는다. 끄면 뚫는다. 총알은 움직이는 얇은 판도 뚫지 않는다.
test("continuous", () => {
	const wallMesh = E.TriangleMesh3D.create([0, -5, -5, 0, 5, -5, 0, 5, 5, 0, -5, 5], [0, 2, 1, 0, 3, 2]);
	const geometryList = [E.Box3D.makeBox(0.01, 5, 5), wallMesh];
	for (const geometry of geometryList) {
		for (const speed of [60, 200, 390]) {
			for (const isContinuous of [true, false]) {
				const world = createWorld({ gravity: vector(0, 0, 0), enableContinuous: isContinuous });
				createBody(world, E.BodyType3D.static, vector(0, 0, 0), geometry);
				const ball = createBody(world, E.BodyType3D.dynamic, vector(-4.3, 0.1, 0.2), E.Sphere3D.create(vector(0, 0, 0), 0.1), { linearVelocity: vector(speed, 0, 0) }).body;
				const rod = createBody(world, E.BodyType3D.dynamic, vector(-4.3, 2, 0.2), E.Box3D.makeBox(0.02, 0.3, 0.02), { linearVelocity: vector(speed, 0, 0), angularVelocity: vector(0, 0, 40) }).body;
				let farthest = -100;
				let farthestRod = -100;
				for (let index = 0; index < 60; ++index) {
					world.step(STEP, 4);
					farthest = Math.max(farthest, ball.getPosition().x);
					farthestRod = Math.max(farthestRod, rod.getPosition().x);
				}
				if (isContinuous) {
					check(farthest < 0 && farthestRod < 0.05, "뚫지 않음 " + speed + " " + farthest + " " + farthestRod);
				}
				else {
					check(farthest > 1, "끄면 뚫음 " + speed + " " + farthest);
				}
			}
		}
	}
	for (const isBullet of [true, false]) {
		const world = createWorld({ gravity: vector(0, 0, 0) });
		const plate = createBody(world, E.BodyType3D.dynamic, vector(0, 0, 0), E.Box3D.makeBox(0.02, 2, 2)).body;
		const ball = createBody(world, E.BodyType3D.dynamic, vector(-4.3, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.1), { linearVelocity: vector(200, 0, 0), isBullet }).body;
		for (let index = 0; index < 30; ++index) {
			world.step(STEP, 4);
		}
		check((plate.getLinearVelocity().x > 0.1) === isBullet, "총알 " + isBullet + " " + plate.getLinearVelocity().x + " " + ball.getPosition().x);
	}
});

// 지형 자료로 지은 높이판은 배열을 나눠 쓰고, 광선과 놓인 공이 지형이 읽는 높이와 맞는다.
test("terrainheightfield", () => {
	const terrainData = TerrainData.create({ resolution: 33, width: 48, depth: 40 });
	terrainData.addHeightNoise({ x: 24, z: 20, radius: 100, strength: 1.5, falloff: 0 }, 17, 5);
	const heightField = E.HeightField3D.createFromTerrain(terrainData);
	checkEqual(heightField.getColumnCount(), 33, "x 쪽 점 수");
	checkEqual(heightField.getHeight(7, 21), terrainData.getHeight(7, 21), "점의 높이");
	const world = createWorld();
	const origin = vector(-24, 3, -20);
	createBody(world, E.BodyType3D.static, origin, heightField);
	for (const [x, z] of [[4.3, 9.1], [24, 20], [40.7, 33.3], [11.9, 2.2]]) {
		const hit = world.castRayClosest(vector(x - 24, 50, z - 20), vector(0, -100, 0), new E.QueryFilter3D());
		checkNear(hit.point.y, terrainData.readHeight(x, z) + 3, 1e-6, "광선의 높이");
	}
	const ball = createBody(world, E.BodyType3D.dynamic, vector(0, 8, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { angularDamping: 20, linearDamping: 1 }).body;
	for (let step = 0; step < 240; ++step) {
		world.step(STEP, 4);
	}
	const position = ball.getPosition();
	const ground = terrainData.readHeight(position.x + 24, position.z + 20) + 3;
	check(position.y - ground > 0.45 && position.y - ground < 0.7, "공이 땅 위에 있다 (" + (position.y - ground) + ")");
	// 고친 뒤에는 다시 짓는다.
	terrainData.raiseHeights({ x: 24, z: 20, radius: 5, strength: 9 });
	checkEqual(E.HeightField3D.createFromTerrain(terrainData).getHeightFieldData().maximumHeight, Math.max(...terrainData.getHeights()), "다시 지은 높이판의 범위");
	// 뚫린 칸은 광선도 공도 지나간다.
	terrainData.paintHoles({ x: 24, z: 20, radius: 3 });
	const holed = E.HeightField3D.createFromTerrain(terrainData);
	checkEqual([holed.isHole(16, 16), holed.isHole(3, 3), holed.isHole(-1, 0), heightField.isHole(16, 16)].join(), "true,false,false,false", "높이판의 구멍");
	const holedWorld = createWorld();
	createBody(holedWorld, E.BodyType3D.static, origin, holed);
	checkEqual(holedWorld.castRayClosest(vector(0, 50, 0), vector(0, -100, 0), new E.QueryFilter3D()), null, "구멍을 지나는 광선");
	check(holedWorld.castRayClosest(vector(10, 50, 0), vector(0, -100, 0), new E.QueryFilter3D()) !== null, "구멍 옆의 땅");
	const faller = createBody(holedWorld, E.BodyType3D.dynamic, vector(0, 20, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5)).body;
	for (let step = 0; step < 240; ++step) {
		holedWorld.step(STEP, 4);
	}
	check(faller.getPosition().y < -10, "구멍으로 떨어진다 (" + faller.getPosition().y + ")");
});

// 메시 바닥과 높이판 위를 구르는 공, 미끄러지는 상자와 캡슐이 삼각형 모서리에 걸리지 않는다.
test("meshroll", () => {
	const flatMesh = createGridMesh(40, 40, () => 0);
	const heights = new Array(41 * 41).fill(0);
	const flatField = E.HeightField3D.create(41, 41, heights, 1, 1);
	for (const [name, geometry, position] of [["메시", flatMesh, vector(0, 0, 0)], ["높이판", flatField, vector(-20, 0, -20)]]) {
		const world = createWorld({ enableSleep: false });
		createBody(world, E.BodyType3D.static, position, geometry, { shape: { friction: 0 } });
		const velocity = vector(8, 0, 3.1);
		const shapeList = [
			[E.Sphere3D.create(vector(0, 0, 0), 0.5), 0.5, vector(-15, 0.5, -8)],
			[E.Box3D.makeBox(0.5, 0.25, 0.4), 0.25, vector(-15, 0.25, -4)],
			[E.Capsule3D.create(vector(0, 0, -0.6), vector(0, 0, 0.6), 0.3), 0.3, vector(-15, 0.3, 0)],
			[E.ConvexHull3D.makeHull([vector(-0.5, 0, -0.5), vector(0.5, 0, -0.5), vector(0.5, 0, 0.5), vector(-0.5, 0, 0.5), vector(0, 0.6, 0)]), 0, vector(-15, 0, 4)],
		];
		const bodyList = shapeList.map(([shape, , start]) => createBody(world, E.BodyType3D.dynamic, start, shape, { linearVelocity: velocity, shape: { friction: 0 } }).body);
		let largestRise = 0;
		for (let index = 0; index < 180; ++index) {
			world.step(STEP, 4);
			for (let bodyIndex = 0; bodyIndex < bodyList.length; ++bodyIndex) {
				largestRise = Math.max(largestRise, Math.abs(bodyList[bodyIndex].getPosition().y - shapeList[bodyIndex][1]));
			}
		}
		check(largestRise < 0.003, name + " 위 들썩임 " + largestRise);
		for (const body of bodyList) {
			checkNear(toArray(body.getLinearVelocity()), [8, 0, 3.1], 0.001, name + " 위 속도");
			checkNear(body.getAngularVelocity().length(), 0, 0.001, name + " 위 각속도");
		}
	}
	// 마찰이 있는 바닥을 구르는 공은 미끄러지지 않고 구르는 속력(5/7)에 이른다.
	const world = createWorld({ enableSleep: false });
	createBody(world, E.BodyType3D.static, vector(0, 0, 0), flatMesh);
	const ball = createBody(world, E.BodyType3D.dynamic, vector(-15, 0.5, 0.3), E.Sphere3D.create(vector(0, 0, 0), 0.5), { linearVelocity: vector(7, 0, 0) }).body;
	for (let index = 0; index < 180; ++index) {
		world.step(STEP, 4);
	}
	checkNear(ball.getLinearVelocity().x, 5, 0.02, "구르는 속력");
	checkNear(ball.getAngularVelocity().z, -10, 0.05, "구르는 각속도");
	// 물결치는 땅에 떨어진 것들이 땅 밑으로 빠지지 않는다.
	const hillWorld = createWorld();
	const hill = (x, z) => Math.sin(x * 0.7) * 0.6 + Math.cos(z * 0.9) * 0.5;
	createBody(hillWorld, E.BodyType3D.static, vector(0, 0, 0), createGridMesh(24, 48, hill));
	const dropList = [];
	for (let index = 0; index < 27; ++index) {
		const geometry = [E.Sphere3D.create(vector(0, 0, 0), 0.3), E.Box3D.makeBox(0.3, 0.2, 0.4), E.Capsule3D.create(vector(-0.3, 0, 0), vector(0.3, 0, 0), 0.2)][index % 3];
		dropList.push(createBody(hillWorld, E.BodyType3D.dynamic, vector((index % 9) * 1.5 - 6, 3 + index * 0.1, Math.floor(index / 9) * 2 - 2), geometry).body);
	}
	// 땅의 가장자리를 넘어 굴러 떨어진 것은 넘은 다음부터 보지 않는다.
	let buriedCount = 0;
	const isOutList = dropList.map(() => false);
	for (let index = 0; index < 600; ++index) {
		hillWorld.step(STEP, 4);
		for (let bodyIndex = 0; bodyIndex < dropList.length; ++bodyIndex) {
			const position = dropList[bodyIndex].getPosition();
			isOutList[bodyIndex] ||= Math.abs(position.x) > 11.5 || Math.abs(position.z) > 11.5;
			if (!isOutList[bodyIndex] && position.y < hill(position.x, position.z) + 0.1) {
				++buriedCount;
			}
		}
	}
	check(buriedCount === 0, "땅 밑으로 빠진 걸음 " + buriedCount);
	check(isOutList.filter((isOut) => isOut).length <= 3, "땅 밖으로 나간 몸 " + isOutList.filter((isOut) => isOut).length);
});

// 구름 저항: 구르는 공은 저항 x 중력 / 1.4 로 느려져 멈추고, 기본(0)은 멈추지 않는다.
test("rolling", () => {
	const speed = 2;
	const radius = 0.5;
	const resistance = 0.05;
	const rollBall = (shape, groundShape, stepCount) => {
		const world = createWorld();
		createGround(world, groundShape);
		const ball = createBody(world, E.BodyType3D.dynamic, vector(0, radius, 0), E.Sphere3D.create(vector(0, 0, 0), radius), { linearVelocity: vector(speed, 0, 0), angularVelocity: vector(0, 0, -speed / radius), shape });
		for (let index = 0; index < stepCount; ++index) {
			world.step(STEP, 4);
		}
		return ball.body;
	};
	const freeBall = rollBall({}, {}, 600);
	check(freeBall.getLinearVelocity().x > 1.98 && freeBall.isAwake(), "저항이 없으면 계속 구름 " + freeBall.getLinearVelocity().x);
	const deceleration = resistance * 10 / 1.4;
	const slowBall = rollBall({ rollingResistance: resistance }, {}, 180);
	checkNear(slowBall.getLinearVelocity().x, speed - deceleration * 3, 0.02, "느려진 속력");
	checkNear(slowBall.getAngularVelocity().z, -slowBall.getLinearVelocity().x / radius, 0.01, "미끄러지지 않고 구름");
	for (const body of [rollBall({ rollingResistance: resistance }, {}, 600), rollBall({}, { rollingResistance: resistance }, 600)]) {
		checkNear(body.getPosition().x, speed * speed / (2 * deceleration), 0.05, "멈춘 자리");
		check(body.getLinearVelocity().length() === 0 && !body.isAwake(), "멈춰 잠듦");
	}

	// 비탈: 저항이 비탈의 기울기(tan)보다 크면 공이 서고, 작으면 굴러 내려간다.
	const slopeAngle = 0.15;
	for (const [slopeResistance, isStill] of [[0.2, true], [0.1, false]]) {
		const world = createWorld();
		createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Box3D.makeBox(20, 0.5, 20), { rotation: Quaternion.createFromEuler(0, 0, slopeAngle) });
		const ball = createBody(world, E.BodyType3D.dynamic, vector(-Math.sin(slopeAngle), Math.cos(slopeAngle), 0), E.Sphere3D.create(vector(0, 0, 0), radius), { shape: { rollingResistance: slopeResistance } });
		for (let index = 0; index < 180; ++index) {
			world.step(STEP, 4);
		}
		check(isStill ? Math.abs(ball.body.getPosition().x + Math.sin(slopeAngle)) < 0.01 : ball.body.getPosition().x < -0.5, "비탈 " + slopeResistance + " " + ball.body.getPosition().x);
	}

	// 캡슐, 제자리 돌기, 회전축을 잠근 공도 멈춘다. 상자에는 걸리지 않는다.
	const world = createWorld();
	createGround(world);
	const shape = { rollingResistance: 0.1 };
	const capsule = createBody(world, E.BodyType3D.dynamic, vector(0, 0.3, 0), E.Capsule3D.create(vector(0, 0, -0.5), vector(0, 0, 0.5), 0.3), { linearVelocity: vector(1.5, 0, 0), angularVelocity: vector(0, 0, -5), shape });
	const spinner = createBody(world, E.BodyType3D.dynamic, vector(0, 0.5, 5), E.Sphere3D.create(vector(0, 0, 0), 0.5), { angularVelocity: vector(0, 6, 0), shape });
	const planar = createBody(world, E.BodyType3D.dynamic, vector(0, 0.5, -5), E.Sphere3D.create(vector(0, 0, 0), 0.5), { linearVelocity: vector(1.5, 0, 0), angularVelocity: vector(0, 0, -3), motionLocks: E.MotionLock3D.rotationX | E.MotionLock3D.rotationY, shape });
	for (let index = 0; index < 420; ++index) {
		world.step(STEP, 4);
	}
	for (const [name, body] of [["캡슐", capsule.body], ["제자리 돌기", spinner.body], ["축 잠금", planar.body]]) {
		check(body.getLinearVelocity().length() === 0 && body.getAngularVelocity().length() === 0, name + " 멈춤 " + body.getLinearVelocity().length() + " " + body.getAngularVelocity().length());
	}
	const slideBox = (boxShape) => {
		const boxWorld = createWorld();
		createGround(boxWorld);
		const box = createBody(boxWorld, E.BodyType3D.dynamic, vector(0, 0.5, 0), E.Box3D.makeBox(0.5, 0.5, 0.5), { linearVelocity: vector(3, 0, 0), shape: boxShape });
		for (let index = 0; index < 60; ++index) {
			boxWorld.step(STEP, 4);
		}
		return toArray(box.body.getPosition());
	};
	check(slideBox({}).every((value, index) => Object.is(value, slideBox(shape)[index])), "상자는 그대로");
	const shapeData = world.getShape(capsule.shapeId);
	shapeData.setRollingResistance(-1);
	check(shapeData.getRollingResistance() === 0, "음수는 0");
});

// 광선, 모양 쓸기, 겹침, 가장 가까운 점의 답이 식으로 구한 값과 같다.
test("queries", () => {
	const world = createWorld();
	const filter = new E.QueryFilter3D();
	const sphereId = createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 1)).shapeId;
	const boxFilter = new E.CollisionFilter3D();
	boxFilter.categoryBits = 0x0002;
	const boxId = createBody(world, E.BodyType3D.static, vector(5, 0, 0), E.Box3D.makeBox(0.5, 1, 1), { shape: { filter: boxFilter } }).shapeId;
	const capsuleId = createBody(world, E.BodyType3D.static, vector(10, 0, 0), E.Capsule3D.create(vector(0, -1, 0), vector(0, 1, 0), 0.5)).shapeId;
	const hullId = createBody(world, E.BodyType3D.static, vector(15, 0, 0), E.ConvexHull3D.makeHull([vector(-1, 0, 0), vector(1, 0, 0), vector(0, 1, 0), vector(0, -1, 0), vector(0, 0, 1), vector(0, 0, -1)])).shapeId;
	const meshId = createBody(world, E.BodyType3D.static, vector(0, -5, 0), createGridMesh(40, 10, () => 0)).shapeId;
	const fieldId = createBody(world, E.BodyType3D.static, vector(20, -3, -5), E.HeightField3D.create(11, 11, new Array(121).fill(0).map((value, index) => (index % 11) * 0.1), 1, 1)).shapeId;

	const hitList = world.castRayAll(vector(-5, 0.6, 0), vector(25, 0, 0), filter);
	check(hitList.length === 4 && hitList[0].shapeId === sphereId && hitList[1].shapeId === boxId && hitList[2].shapeId === capsuleId && hitList[3].shapeId === hullId, "모든 광선 차례");
	checkNear(hitList.map((hit) => hit.point.x), [-0.8, 4.5, 9.5, 14.6], 1e-12, "광선 자리");
	checkNear(toArray(hitList[0].normal), [-0.8, 0.6, 0], 1e-12, "공 법선");
	checkNear(toArray(hitList[1].normal), [-1, 0, 0], 1e-12, "상자 법선");
	checkNear(hitList[1].fraction, 9.5 / 25, 1e-12, "광선 몫");
	const closest = world.castRayClosest(vector(20, 0.3, 0), vector(-25, 0, 0), filter);
	check(closest.shapeId === hullId, "거꾸로 가장 가까운 것");
	const noBox = new E.QueryFilter3D();
	noBox.maskBits = 0x0001;
	check(world.castRayClosest(vector(3, 0, 0), vector(4, 0, 0), noBox) === null, "거르기");
	check(world.castRayClosest(vector(0, 0, 0), vector(2, 0, 0), filter) === null, "속에서 쏜 광선");
	// 캡슐의 반구와 메시, 높이판.
	const capHit = world.castRayClosest(vector(10.3, 5, 0), vector(0, -10, 0), filter);
	checkNear([capHit.point.y, capHit.normal.x, capHit.normal.y], [1.4, 0.6, 0.8], 1e-12, "캡슐 반구");
	const meshHit = world.castRayClosest(vector(2.2, 3, 3.3), vector(1, -10, 0), filter);
	check(meshHit.shapeId === meshId, "메시");
	checkNear([meshHit.fraction, meshHit.point.x, meshHit.normal.y], [0.8, 3, 1], 1e-12, "메시 자리");
	check(world.castRayClosest(vector(2.2, -6, 3.3), vector(0, 5, 0), filter) === null, "메시 뒷면");
	const fieldHit = world.castRayClosest(vector(24.5, 5, 0.3), vector(0, -20, 0), filter);
	check(fieldHit.shapeId === fieldId, "높이판");
	checkNear([fieldHit.point.y, fieldHit.normal.x], [-2.55, -0.1 / Math.sqrt(1.01)], 1e-12, "높이판 자리");

	// 쓸기: 반지름 0.5 인 공을 공, 상자, 메시, 기운 높이판에.
	const probe = E.Sphere3D.create(vector(0, 0, 0), 0.5);
	const still = Quaternion.identity();
	const sphereCast = world.castShapeClosest(probe, vector(-5, 0.9, 0), still, vector(10, 0, 0), filter);
	checkNear([sphereCast.fraction * 10 - 5, sphereCast.normal.y], [-1.2, 0.6], 1e-6, "공 쓸기");
	const boxCast = world.castShapeClosest(E.Box3D.makeBox(0.25, 0.25, 0.25), vector(5, 5, 0), still, vector(0, -10, 0), filter);
	checkNear([5 - boxCast.fraction * 10, boxCast.normal.y], [1.25, 1], 1e-9, "상자 쓸기");
	const cornerCast = world.castShapeClosest(E.Box3D.makeBox(0.5, 0.5, 0.5), vector(5, 5, 0), E.PhysicsMath3D.computeRotation(vector(1, 0, 0), 0.25 * Math.PI), vector(0, -10, 0), filter);
	checkNear(5 - cornerCast.fraction * 10, 1 + Math.sqrt(0.5), 1e-9, "모서리로 쓸기");
	const meshCast = world.castShapeClosest(probe, vector(3.3, 0, 7.7), still, vector(0, -10, 0), filter);
	checkNear([meshCast.fraction * 10, meshCast.normal.y], [4.5, 1], 1e-6, "메시 쓸기");
	const fieldCast = world.castShapeClosest(probe, vector(24.5, 5, 0.3), still, vector(0, -20, 0), filter);
	checkNear(5 - fieldCast.fraction * 20, -2.55 + 0.5 * Math.sqrt(1.01), 1e-6, "높이판 쓸기");
	check(world.castShapeAll(probe, vector(-5, 0, 0), still, vector(25, 0, 0), filter).length === 4, "모든 쓸기");
	const insideCast = world.castShapeClosest(probe, vector(0.2, 0, 0), still, vector(1, 0, 0), filter);
	check(insideCast.fraction === 0 && insideCast.normal.x === -1, "겹쳐 시작한 쓸기");
	check(world.castShapeClosest(probe, vector(0, 1.5, 0), still, vector(3, 0, 0), noBox) === null, "닿은 채 옆으로 쓸기");

	// 겹침.
	function collect(action) {
		const foundList = [];
		action((shapeId) => {
			foundList.push(shapeId.getIndex());
			return true;
		});
		return foundList.sort((first, second) => first - second).join(",");
	}
	check(collect((found) => world.overlapPoint(vector(10.3, 1.3, 0), filter, found)) === String(capsuleId.getIndex()), "점 겹침");
	check(collect((found) => world.overlapPoint(vector(10.4, 1.4, 0), filter, found)) === "", "점 겹침 없음");
	check(collect((found) => world.overlapShape(probe, vector(5, 1.49, 0), still, filter, found)) === String(boxId.getIndex()), "모양 겹침");
	check(collect((found) => world.overlapShape(probe, vector(5, 1.51, 0), still, filter, found)) === "", "모양 겹침 없음");
	check(collect((found) => world.overlapShape(probe, vector(3, -4.6, 3), still, filter, found)) === String(meshId.getIndex()), "메시 겹침");
	check(collect((found) => world.overlapAabb(E.AABB3D.create(-1, -1, -1, 6, 1, 1), filter, found)) === sphereId.getIndex() + "," + boxId.getIndex(), "상자 겹침");

	// 가장 가까운 점.
	const nearSphere = world.findClosestPoint(vector(-3, 0, 4), 10, filter);
	check(nearSphere.shapeId === sphereId, "가장 가까운 모양");
	checkNear([nearSphere.distance, nearSphere.point.x, nearSphere.point.z], [4, -0.6, 0.8], 1e-12, "공의 가장 가까운 점");
	checkNear(toArray(world.getShape(boxId).getClosestPoint(vector(7, 3, 0.5))), [5.5, 1, 0.5], 1e-12, "상자의 가장 가까운 점");
	checkNear(toArray(world.getShape(meshId).getClosestPoint(vector(1.3, 2, -7.7))), [1.3, -5, -7.7], 1e-12, "메시의 가장 가까운 점");
	checkNear(toArray(world.getShape(meshId).getClosestPoint(vector(30, 2, 0))), [20, -5, 0], 1e-12, "메시 밖의 가장 가까운 점");
	check(world.findClosestPoint(vector(0, 30, 0), 5, filter) === null, "멀면 없음");
	check(world.findClosestPoint(vector(0.2, 0, 0), 5, filter).distance === 0, "속이면 거리 0");
});

// 잠들고, 부딪히면 섬째 깨고, 닿기 시작과 끝, 센서, 맞은 세기 사건이 난다.
test("events", () => {
	const world = createWorld();
	const groundId = createGround(world).shapeId;
	const sensor = createBody(world, E.BodyType3D.static, vector(0, 2, 0), E.Box3D.makeBox(1, 0.5, 1), { shape: { isSensor: true } }).shapeId;
	const first = createBody(world, E.BodyType3D.dynamic, vector(0, 4, 0), E.Box3D.makeBox(0.5, 0.5, 0.5), { shape: { enableHitEvents: true } });
	const counts = { begin: 0, end: 0, sensorBegin: 0, sensorEnd: 0, hit: 0 };
	let hitEvent = null;
	let sensorEvent = null;
	function run(stepCount) {
		for (let index = 0; index < stepCount; ++index) {
			world.step(STEP, 4);
			counts.begin += world.getContactBeginEvents().length;
			counts.end += world.getContactEndEvents().length;
			counts.sensorBegin += world.getSensorBeginEvents().length;
			counts.sensorEnd += world.getSensorEndEvents().length;
			for (const event of world.getContactHitEvents()) {
				counts.hit += 1;
				hitEvent = hitEvent ?? event;
			}
			for (const event of world.getSensorBeginEvents()) {
				sensorEvent = sensorEvent ?? event;
			}
		}
	}
	run(180);
	check(counts.sensorBegin === 1 && counts.sensorEnd === 1, "센서 드나듦 " + JSON.stringify(counts));
	check(sensorEvent.sensorShapeId === sensor && sensorEvent.visitorShapeId === first.shapeId, "센서 짝");
	check(counts.begin === 1 && counts.end === 0 && counts.hit === 1, "닿음과 세기 " + JSON.stringify(counts));
	check(hitEvent.shapeIdA === groundId && hitEvent.shapeIdB === first.shapeId, "맞은 짝");
	checkNear(hitEvent.approachSpeed, Math.sqrt(2 * 10 * 3.5), 0.2, "맞은 속력");
	checkNear(hitEvent.impulse, hitEvent.approachSpeed, 0.6, "맞은 충격");
	checkNear([hitEvent.point.y, hitEvent.normal.y], [0, 1], 0.02, "맞은 자리");
	check(!first.body.isAwake(), "잠듦");
	// 옆에 붙은 것까지 섬째 깬다.
	const second = createBody(world, E.BodyType3D.dynamic, vector(0, 1.5, 0), E.Box3D.makeBox(0.5, 0.5, 0.5));
	run(120);
	check(!first.body.isAwake() && !second.body.isAwake(), "둘 다 잠듦");
	second.body.applyLinearImpulseToCenter(vector(0.01, 0, 0), true);
	run(1);
	check(first.body.isAwake() && second.body.isAwake(), "섬째 깨기");
	run(120);
	const ball = createBody(world, E.BodyType3D.dynamic, vector(-3, 0.5, 0), E.Sphere3D.create(vector(0, 0, 0), 0.3), { linearVelocity: vector(8, 0, 0), gravityScale: 0 });
	run(60);
	check(first.body.getPosition().x > 0.01, "맞아 밀림 " + first.body.getPosition().x);
	const endBefore = counts.end;
	world.destroyBody(ball.bodyId);
	world.destroyBody(first.bodyId);
	run(1);
	check(counts.end >= endBefore && world.getBody(first.bodyId) === null && second.body.isAwake(), "없앤 뒤");
	run(120);
	checkNear(second.body.getPosition().y, 0.5, 0.01, "받침이 없어져 떨어짐");
});

// advance 의 사건. (한 프레임에 여러 걸음을 돌아도, 걸음이 없는 프레임이 끼어도 사건마다 한 번)
test("advanceevents", () => {
	for (const framesPerSecond of [16, 64, 256]) {
		const world = createWorld();
		world.setFixedStepSeconds(1 / 64);
		createGround(world);
		createBody(world, E.BodyType3D.static, vector(0, 2, 0), E.Box3D.makeBox(2, 0.5, 2), { shape: { isSensor: true } });
		createBody(world, E.BodyType3D.dynamic, vector(0, 4, 0), E.Box3D.makeBox(0.25, 0.25, 0.25), { shape: { enableHitEvents: true } });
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

// 두 상자의 거리는 답의 법선으로 잰 틈과 같다. (그 틈은 참 거리의 아래 한계다)
test("distance", () => {
	let state = 5;
	function random(low, high) {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return low + (high - low) * state / 4294967296;
	}
	function createCorners() {
		const parts = [random(-1, 1), random(-1, 1), random(-1, 1), random(-1, 1)];
		const length = Math.sqrt(parts[0] * parts[0] + parts[1] * parts[1] + parts[2] * parts[2] + parts[3] * parts[3]);
		const rotation = Quaternion.create(parts[0] / length, parts[1] / length, parts[2] / length, parts[3] / length);
		const half = [random(0.1, 2), random(0.1, 2), random(0.1, 2)];
		const corners = new Float64Array(24);
		for (let index = 0; index < 8; ++index) {
			const corner = vector(index & 1 ? half[0] : -half[0], index & 2 ? half[1] : -half[1], index & 4 ? half[2] : -half[2]);
			corners.set(toArray(E.PhysicsMath3D.rotateVector(rotation, corner)), index * 3);
		}
		return corners;
	}
	const work = new DistanceWork3D();
	let apartCount = 0;
	let worst = 0;
	for (let round = 0; round < 100000; ++round) {
		const first = createCorners();
		const second = createCorners();
		const direction = [random(-1, 1), random(-1, 1), random(-1, 1)];
		const scale = random(0, 5) / Math.sqrt(direction[0] * direction[0] + direction[1] * direction[1] + direction[2] * direction[2]);
		const offset = direction.map((value) => value * scale);
		computeDistance(first, 8, second, 8, offset[0], offset[1], offset[2], work);
		if (work.distance === 0) {
			continue;
		}
		apartCount += 1;
		let highest = -Infinity;
		let lowest = Infinity;
		for (let index = 0; index < 24; index += 3) {
			highest = Math.max(highest, first[index] * work.normalX + first[index + 1] * work.normalY + first[index + 2] * work.normalZ);
			lowest = Math.min(lowest, (second[index] + offset[0]) * work.normalX + (second[index + 1] + offset[1]) * work.normalY + (second[index + 2] + offset[2]) * work.normalZ);
		}
		worst = Math.max(worst, Math.abs(work.distance - (lowest - highest)));
	}
	check(apartCount > 40000, "떨어진 짝 " + apartCount);
	check(worst < 0.000001, "틈과 거리의 차이 " + worst);
});

// 겉면에서 안으로 쏜 광선은 어느 모양이든 몫 0 으로 맞고, 밖으로 쏜 것은 맞지 않는다.
test("raysurface", () => {
	const pyramid = E.ConvexHull3D.makeHull([vector(-1, 1, -1), vector(1, 1, -1), vector(1, 1, 1), vector(-1, 1, 1), vector(0, -1, 0)]);
	const geometryList = [E.Box3D.makeBox(1, 1, 1), pyramid, E.Sphere3D.create(vector(0, 0, 0), 1), E.Capsule3D.create(vector(-1, 0, 0), vector(1, 0, 0), 1)];
	const world = createWorld();
	const filter = new E.QueryFilter3D();
	geometryList.forEach((geometry, index) => {
		const shapeId = createBody(world, E.BodyType3D.static, vector(index * 10, 0, 0), geometry).shapeId;
		const hit = world.castRayClosest(vector(index * 10, 1, 0), vector(0, -5, 0), filter);
		check(hit !== null && hit.shapeId === shapeId && hit.fraction === 0, "안으로 " + index);
		checkNear(toArray(hit.normal), [0, 1, 0], 1e-12, "법선 " + index);
		check(world.castRayClosest(vector(index * 10, 1, 0), vector(0, 5, 0), filter) === null, "밖으로 " + index);
	});
});

// 걸음 사이에 없앤 모양의 닿기 끝과 센서 나감도 다음 걸음의 사건에 한 번 든다.
test("endevents", () => {
	for (const isShapeOnly of [false, true]) {
		const world = createWorld({ gravity: vector(0, 0, 0) });
		const sensor = createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Box3D.makeBox(3, 3, 3), { shape: { isSensor: true } }).shapeId;
		const wall = createBody(world, E.BodyType3D.static, vector(-1, 0, 0), E.Box3D.makeBox(0.5, 0.5, 0.5)).shapeId;
		const visitor = createBody(world, E.BodyType3D.dynamic, vector(-0.001, 0, 0), E.Box3D.makeBox(0.5, 0.5, 0.5));
		world.step(STEP, 4);
		check(world.getContactBeginEvents().length === 1 && world.getSensorBeginEvents().length === 1, "시작");
		if (isShapeOnly) {
			world.destroyShape(visitor.shapeId);
		}
		else {
			world.destroyBody(visitor.bodyId);
		}
		world.step(STEP, 4);
		const contactEndList = world.getContactEndEvents();
		const sensorEndList = world.getSensorEndEvents();
		check(contactEndList.length === 1 && sensorEndList.length === 1, "끝 " + contactEndList.length + " " + sensorEndList.length);
		check([contactEndList[0].shapeIdA, contactEndList[0].shapeIdB].includes(wall) && [contactEndList[0].shapeIdA, contactEndList[0].shapeIdB].includes(visitor.shapeId), "닿았던 짝");
		check(sensorEndList[0].sensorShapeId === sensor && sensorEndList[0].visitorShapeId === visitor.shapeId, "나간 짝");
		world.step(STEP, 4);
		check(world.getContactEndEvents().length === 0 && world.getSensorEndEvents().length === 0, "한 번만");
	}
});

// 잠든 몸의 받침을 옮기거나 거르면 깨어 떨어진다.
test("wakesupport", () => {
	for (const type of [E.BodyType3D.static, E.BodyType3D.kinematic]) {
		for (const isFiltered of [false, true]) {
			const world = createWorld();
			const support = createBody(world, type, vector(0, -0.5, 0), E.Box3D.makeBox(5, 0.5, 5));
			const sleeper = createBody(world, E.BodyType3D.dynamic, vector(0, 0.5, 0), E.Box3D.makeBox(0.5, 0.5, 0.5)).body;
			for (let step = 0; step < 200; ++step) {
				world.step(STEP, 4);
			}
			check(!sleeper.isAwake(), "잠듦");
			if (isFiltered) {
				const filter = new E.CollisionFilter3D();
				filter.maskBits = 0;
				world.getShape(support.shapeId).setFilter(filter);
			}
			else {
				support.body.setTransform(vector(0, -50, 0), Quaternion.identity());
			}
			for (let step = 0; step < 60; ++step) {
				world.step(STEP, 4);
			}
			check(sleeper.getPosition().y < -4, "떨어짐 " + type + " " + isFiltered + " " + sleeper.getPosition().y);
		}
	}
});

// 한꺼번에 옮긴 받침 위의 몸만 깬다. (옮기지 않은 받침 위의 몸은 잠든 채)
test("wakemovedsupports", () => {
	const world = createWorld();
	const pairList = Array.from({ length: 12 }, (_, index) => ({
		support: createBody(world, E.BodyType3D.static, vector(index * 4, -0.5, 0), E.Box3D.makeBox(1, 0.5, 1)).body,
		sleeper: createBody(world, E.BodyType3D.dynamic, vector(index * 4, 0.5, 0), E.Box3D.makeBox(0.5, 0.5, 0.5)).body,
	}));
	for (let step = 0; step < 200; ++step) {
		world.step(STEP, 4);
	}
	check(pairList.every(({ sleeper }) => !sleeper.isAwake()), "잠듦");
	pairList.forEach(({ support }, index) => index % 3 !== 0 && support.setTransform(vector(index * 4, -50, 0), Quaternion.identity()));
	for (let step = 0; step < 60; ++step) {
		world.step(STEP, 4);
	}
	pairList.forEach(({ sleeper }, index) => check(index % 3 !== 0 ? sleeper.getPosition().y < -4 : !sleeper.isAwake(), `옮긴 받침 위만 떨어진다 ${index}`));
});

// 축 잠금, 중력 배율, 감쇠, 힘과 돌림힘, 운동학 몸, 거르기.
test("control", () => {
	const world = createWorld({ enableSleep: false });
	createGround(world);
	const locked = createBody(world, E.BodyType3D.dynamic, vector(0, 3, 0), E.Box3D.makeBox(0.5, 0.5, 0.5), { motionLocks: E.MotionLock3D.positionX | E.MotionLock3D.rotationY | E.MotionLock3D.rotationZ, linearVelocity: vector(5, 0, 1) }).body;
	locked.applyAngularImpulse(vector(0.1, 0.1, 0.1), true);
	const floating = createBody(world, E.BodyType3D.dynamic, vector(5, 3, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { gravityScale: 0, linearDamping: 1, linearVelocity: vector(0, 1, 0) }).body;
	const spinner = createBody(world, E.BodyType3D.dynamic, vector(10, 3, 0), E.Box3D.makeBox(0.5, 0.5, 0.5), { gravityScale: 0 }).body;
	const elevator = createBody(world, E.BodyType3D.kinematic, vector(-5, 1, 0), E.Box3D.makeBox(1, 0.1, 1), { linearVelocity: vector(0, 1, 0), angularVelocity: vector(0, 0.5, 0) }).body;
	const rider = createBody(world, E.BodyType3D.dynamic, vector(-5, 1.3, 0.5), E.Box3D.makeBox(0.2, 0.2, 0.2)).body;
	for (let index = 0; index < 60; ++index) {
		spinner.applyTorque(vector(0, 1, 0), true);
		spinner.applyForceToCenter(vector(2, 0, 0), true);
		world.step(STEP, 4);
	}
	check(locked.getPosition().x === 0, "x 잠금");
	check(locked.getAngularVelocity().y === 0 && locked.getAngularVelocity().z === 0, "회전 잠금");
	checkNear(floating.getLinearVelocity().y, 1 / (1 + 1 / 240) ** 240, 1e-12, "감쇠");
	checkNear(spinner.getLinearVelocity().x, 2, 1e-12, "힘");
	checkNear(spinner.getAngularVelocity().y, 6, 1e-12, "돌림힘");
	checkNear(elevator.getPosition().y, 2, 1e-12, "운동학 자리");
	const angle = 0.5;
	checkNear([rider.getPosition().x + 5, rider.getPosition().y, rider.getPosition().z], [Math.sin(angle) * 0.5, 2.3, Math.cos(angle) * 0.5], 0.02, "발판에 탄 몸");
	elevator.setTargetTransform(vector(-5, 2.5, 0), E.PhysicsMath3D.computeRotation(vector(0, 1, 0), 0.7), STEP);
	world.step(STEP, 4);
	checkNear(toArray(elevator.getPosition()), [-5, 2.5, 0], 1e-12, "목표 자리");
	checkNear(E.PhysicsMath3D.rotateVector(elevator.getRotation(), vector(1, 0, 0)).z, -Math.sin(0.7), 1e-12, "목표 돌림");
	// 돌림을 모두 잠근 상자는 모서리로 떨어져도 넘어지지 않는다.
	const upright = createBody(world, E.BodyType3D.dynamic, vector(0, 3, 8), E.Capsule3D.create(vector(0, -0.5, 0), vector(0, 0.5, 0), 0.3), { motionLocks: E.MotionLock3D.rotation, linearVelocity: vector(2, 0, 0) }).body;
	const ghostFilter = new E.CollisionFilter3D();
	ghostFilter.maskBits = 0x0002;
	const ghost = createBody(world, E.BodyType3D.dynamic, vector(20, 3, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { shape: { filter: ghostFilter } }).body;
	for (let index = 0; index < 90; ++index) {
		world.step(STEP, 4);
	}
	checkNear(upright.getPosition().y, 0.8, 0.005, "선 캡슐");
	check(upright.getWorldVector(vector(0, 1, 0)).y === 1, "넘어지지 않음");
	check(ghost.getPosition().y < -3, "거르기로 바닥을 지나감");
	check(world.createShape(createBody(world, E.BodyType3D.dynamic, vector(0, 50, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5)).bodyId, new E.ShapeDefinition3D(), createGridMesh(2, 2, () => 0)) === null, "동적 몸에 메시");
});

//==============================================================================
// 이음매 정의에 두 몸과 월드 틀 넣기.
//==============================================================================
function joinBodies(world, definition, first, second, anchor, axis, secondAxis = null, options = {}) {
	definition.bodyIdA = first.bodyId;
	definition.bodyIdB = second.bodyId;
	definition.setWorldFrame(world, anchor, axis, secondAxis);
	Object.assign(definition, options);
	return definition;
}

// 거리와 공 이음매: 막대 추의 길이와 주기가 식과 같고, 긴 사슬이 늘어나지 않고, 원뿔과 비틀림 한도가 지켜진다.
test("pendulum", () => {
	const world = createWorld({ enableSleep: false });
	const ceiling = createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.05));
	const angle = 0.1;
	const bob = createBody(world, E.BodyType3D.dynamic, vector(2 * Math.sin(angle), -2 * Math.cos(angle), 0), E.Sphere3D.create(vector(0, 0, 0), 0.05));
	const rod = new E.DistanceJointDefinition3D();
	rod.bodyIdA = ceiling.bodyId;
	rod.bodyIdB = bob.bodyId;
	rod.length = 2;
	const rodId = world.createDistanceJoint(rod);
	const crossingList = [];
	let previousX = bob.body.getPosition().x;
	for (let index = 0; index < 600; ++index) {
		world.step(STEP, 4);
		const x = bob.body.getPosition().x;
		if (previousX > 0 && x <= 0) {
			crossingList.push((index + previousX / (previousX - x)) * STEP);
		}
		previousX = x;
		checkNear(bob.body.getPosition().length(), 2, 0.001, "막대 길이");
	}
	const period = (crossingList[crossingList.length - 1] - crossingList[0]) / (crossingList.length - 1);
	checkNear(period, 2 * Math.PI * Math.sqrt(2 / 10) * (1 + angle * angle / 16), 0.01, "주기");
	checkNear(world.getJointTranslation(rodId), 2, 0.001, "거리 이음매 길이");

	// 고리 열둘의 사슬. (끝 고리는 네 배 무겁다)
	const chainWorld = createWorld({ enableSleep: false });
	let previous = createBody(chainWorld, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.05));
	const linkList = [];
	for (let index = 0; index < 12; ++index) {
		const link = createBody(chainWorld, E.BodyType3D.dynamic, vector(index * 0.5 + 0.25, 0, 0), E.Capsule3D.create(vector(-0.2, 0, 0), vector(0.2, 0, 0), 0.05), { shape: { density: index === 11 ? 4 : 1 } });
		chainWorld.createBallJoint(joinBodies(chainWorld, new E.BallJointDefinition3D(), previous, link, vector(index * 0.5, 0, 0), vector(1, 0, 0)));
		linkList.push([previous, link]);
		previous = link;
	}
	let largestGap = 0;
	let restGap = 0;
	for (let index = 0; index < 1200; ++index) {
		chainWorld.step(STEP, 4);
		for (let link = 1; link < linkList.length; ++link) {
			const [first, second] = linkList[link];
			const gap = first.body.getWorldPoint(vector(0.25, 0, 0)).distance(second.body.getWorldPoint(vector(-0.25, 0, 0)));
			largestGap = Math.max(largestGap, gap);
			restGap = index >= 900 ? Math.max(restGap, gap) : 0;
		}
	}
	check(largestGap < 0.05 && restGap < 0.02, "사슬 벌어짐 " + largestGap + " " + restGap);
	check(previous.body.getPosition().y < -3, "사슬이 늘어짐 " + previous.body.getPosition().y);

	// 원뿔 0.5, 비틀림 0.3 한도.
	const limitWorld = createWorld({ enableSleep: false });
	const base = createBody(limitWorld, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.05));
	const arm = createBody(limitWorld, E.BodyType3D.dynamic, vector(1, 0, 0), E.Box3D.makeBox(1, 0.1, 0.2));
	const ballId = limitWorld.createBallJoint(joinBodies(limitWorld, new E.BallJointDefinition3D(), base, arm, vector(0, 0, 0), vector(1, 0, 0), null, { enableConeLimit: true, coneAngle: 0.5, enableTwistLimit: true, lowerTwistAngle: -0.3, upperTwistAngle: 0.3 }));
	for (let index = 0; index < 240; ++index) {
		arm.body.applyTorque(arm.body.getWorldVector(vector(0.5, 0, 0)), true);
		limitWorld.step(STEP, 4);
	}
	const direction = arm.body.getWorldVector(vector(1, 0, 0));
	checkNear(Math.acos(direction.x), 0.5, 0.02, "원뿔 한도");
	checkNear(limitWorld.getJointAngle(ballId), 0.3, 0.02, "비틀림 한도");
});

// 경첩: 축을 지키고, 모터가 정한 속력에 이르고, 한도에서 멈추고, 용수철이 목표로 끈다.
test("hinge", () => {
	const world = createWorld({ gravity: vector(0, 0, 0), enableSleep: false });
	const frame = createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Box3D.makeBox(0.05, 1, 0.05));
	const door = createBody(world, E.BodyType3D.dynamic, vector(0.6, 0, 0), E.Box3D.makeBox(0.5, 0.9, 0.05));
	const definition = joinBodies(world, new E.HingeJointDefinition3D(), frame, door, vector(0.05, 0, 0), vector(0, 1, 0), null, { enableMotor: true, maxMotorTorque: 5, motorSpeed: 1.5 });
	const jointId = world.createHingeJoint(definition);
	const joint = world.getJoint(jointId);
	for (let index = 0; index < 60; ++index) {
		world.step(STEP, 4);
	}
	checkNear(toArray(door.body.getAngularVelocity()), [0, 1.5, 0], 0.001, "모터 속력");
	checkNear(world.getJointAngle(jointId), 1.5, 0.02, "모터로 돈 각도");
	joint.setLimitEnabled(true);
	joint.setLimits(-0.5, 2);
	door.body.applyAngularImpulse(vector(3, 0, 1), true);
	for (let index = 0; index < 120; ++index) {
		world.step(STEP, 4);
	}
	checkNear(world.getJointAngle(jointId), 2, 0.005, "위 한도");
	checkNear(toArray(door.body.getWorldVector(vector(0, 1, 0))), [0, 1, 0], 0.002, "경첩 축");
	checkNear(toArray(door.body.getWorldPoint(vector(-0.55, 0, 0))), [0.05, 0, 0], 0.001, "경첩 닻");
	checkNear(joint.getMotorTorque(240), 5, 1e-9, "한도에 막힌 모터의 돌림힘");
	joint.setMotorEnabled(false);
	joint.setSpringEnabled(true);
	joint.setSpringHertz(2);
	joint.setSpringDampingRatio(1);
	joint.setSpringTarget(0.7);
	for (let index = 0; index < 180; ++index) {
		world.step(STEP, 4);
	}
	checkNear(world.getJointAngle(jointId), 0.7, 0.001, "용수철 목표");
	world.destroyJoint(jointId);
	check(world.getJoint(jointId) === null && world.getJointCount() === 0, "이음매 없애기");
	door.body.setLinearVelocity(vector(1, 0, 0));
	world.step(STEP, 4);
	checkNear(door.body.getLinearVelocity().x, 1, 1e-12, "풀린 문");
});

// 미닫이와 고정: 옆으로 새거나 돌지 않고, 용수철은 식의 길이만큼 처지고, 한도와 모터가 맞고, 고정한 팔이 제자리에 있다.
test("slider", () => {
	const world = createWorld({ enableSleep: false });
	const rail = createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.05));
	const axis = vector(0, 1, 0);
	// 용수철: k = m w w 라 처짐은 g / (w w) 다.
	const hanging = createBody(world, E.BodyType3D.dynamic, vector(2, 0, 0), E.Box3D.makeBox(0.2, 0.2, 0.2));
	const springId = world.createSliderJoint(joinBodies(world, new E.SliderJointDefinition3D(), rail, hanging, vector(2, 0, 0), axis, null, { enableSpring: true, hertz: 1, dampingRatio: 1 }));
	// 모터로 올려 위 한도에.
	const lift = createBody(world, E.BodyType3D.dynamic, vector(5, 0, 0), E.Box3D.makeBox(0.2, 0.2, 0.2));
	const liftId = world.createSliderJoint(joinBodies(world, new E.SliderJointDefinition3D(), rail, lift, vector(5.5, 0, 0), axis, null, { enableMotor: true, maxMotorForce: 5, motorSpeed: 0.5, enableLimit: true, lowerTranslation: -1, upperTranslation: 1.2 }));
	// 벽에 붙인 팔.
	const beam = createBody(world, E.BodyType3D.dynamic, vector(9, 0, 0), E.Box3D.makeBox(1, 0.1, 0.1));
	world.createWeldJoint(joinBodies(world, new E.WeldJointDefinition3D(), rail, beam, vector(8, 0, 0), vector(1, 0, 0)));
	for (let index = 0; index < 60; ++index) {
		lift.body.applyForceToCenter(vector(3, 0, 2), true);
		world.step(STEP, 4);
	}
	checkNear(lift.body.getLinearVelocity().y, 0.5, 0.001, "모터 속력");
	for (let index = 0; index < 300; ++index) {
		world.step(STEP, 4);
	}
	checkNear(world.getJointTranslation(springId), -10 / (2 * Math.PI) ** 2, 0.002, "용수철 처짐");
	checkNear(world.getJointTranslation(liftId), 1.2, 0.002, "위 한도");
	checkNear(toArray(lift.body.getPosition()), [5, 1.2, 0], 0.003, "옆으로 새지 않음");
	checkNear(lift.body.getRotation().w, 1, 1e-6, "돌지 않음");
	checkNear(toArray(beam.body.getPosition()), [9, 0, 0], 0.01, "고정한 팔");
	check(beam.body.getWorldVector(vector(1, 0, 0)).x > 0.9999, "고정한 팔의 돌림");
});

// 바퀴 넷 달린 차가 정한 속력으로 달리고, 앞바퀴를 꺾으면 돌고, 용수철이 차체를 받친다.
test("vehicle", () => {
	const world = createWorld({ enableSleep: false });
	createGround(world);
	const chassis = createBody(world, E.BodyType3D.dynamic, vector(0, 1, 0), E.Box3D.makeBox(1.2, 0.2, 0.6), { shape: { density: 2 } });
	const wheelList = [];
	const jointList = [];
	for (const [x, z] of [[0.9, 0.75], [0.9, -0.75], [-0.9, 0.75], [-0.9, -0.75]]) {
		const wheel = createBody(world, E.BodyType3D.dynamic, vector(x, 0.6, z), E.Sphere3D.create(vector(0, 0, 0), 0.35), { shape: { friction: 1 } });
		const isRear = x < 0;
		const definition = joinBodies(world, new E.WheelJointDefinition3D(), chassis, wheel, vector(x, 0.6, z), vector(0, 1, 0), vector(0, 0, 1), { hertz: 4, dampingRatio: 0.7, enableLimit: true, lowerTranslation: -0.2, upperTranslation: 0.2, enableMotor: isRear, maxMotorTorque: 8, motorSpeed: -8 });
		jointList.push(world.createWheelJoint(definition));
		wheelList.push(wheel);
	}
	for (let index = 0; index < 360; ++index) {
		world.step(STEP, 4);
	}
	checkNear(chassis.body.getLinearVelocity().x, 8 * 0.35, 0.05, "바퀴 속력 x 반지름");
	checkNear(chassis.body.getLinearVelocity().z, 0, 0.02, "곧게 달림");
	check(chassis.body.getPosition().y > 0.6 && chassis.body.getPosition().y < 0.85, "용수철이 받침 " + chassis.body.getPosition().y);
	check(chassis.body.getWorldVector(vector(0, 1, 0)).y > 0.998, "차체가 바름");
	world.getJoint(jointList[0]).setSteeringAngle(0.3);
	world.getJoint(jointList[1]).setSteeringAngle(0.3);
	for (let index = 0; index < 120; ++index) {
		world.step(STEP, 4);
	}
	checkNear(world.getJointAngle(jointList[0]), 0.3, 0.02, "꺾은 각도");
	const heading = chassis.body.getWorldVector(vector(1, 0, 0));
	check(Math.abs(heading.z) > 0.5, "돌아감 " + heading.z);
	// 두 바퀴 축 사이 거리 1.8 을 꺾은 각도의 탄젠트로 나눈 것이 도는 반지름이다. (구르는 각속도로 견준다)
	const speed = chassis.body.getLinearVelocity().length();
	checkNear(chassis.body.getAngularVelocity().y, speed * Math.sin(Math.atan(Math.tan(0.3) / 2)) / 0.9, 0.12, "도는 각속도");
	// 바퀴를 없애면 이음매도 없어지고 차체가 땅에 내려앉는다.
	for (const wheel of wheelList) {
		world.destroyBody(wheel.bodyId);
	}
	check(world.getJointCount() === 0, "이음매도 없어짐");
	for (let index = 0; index < 120; ++index) {
		world.step(STEP, 4);
	}
	checkNear(chassis.body.getPosition().y, 0.2, 0.01, "내려앉음");
});

// 모터 이음매: 정한 힘까지만 속도를 맞추고, 용수철이 자리와 돌림을 반 바퀴 떨어진 데서도 따라가게 한다.
test("motorjoint", () => {
	const world = createWorld({ gravity: vector(0, 0, 0), enableSleep: false });
	const floor = createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.1));
	const puck = createBody(world, E.BodyType3D.dynamic, vector(5, 0, 1), E.Box3D.makeBox(0.5, 0.5, 0.5), { linearVelocity: vector(3, 0, 4), angularVelocity: vector(1, 2, 2) });
	const definition = new E.MotorJointDefinition3D();
	checkEqual(world.createMotorJoint(definition), null, "몸이 없는 정의");
	definition.bodyIdA = floor.bodyId;
	definition.bodyIdB = puck.bodyId;
	definition.maxMotorForce = 2 * puck.body.getMass();
	definition.maxMotorTorque = 1000;
	const joint = world.getJoint(world.createMotorJoint(definition));
	checkEqual(joint.getType(), E.JointType3D.motor, "종류");
	runWorld(world, 60);
	// 속도 5 에서 초당 2 씩 줄고 방향은 그대로다.
	checkNear(toArray(puck.body.getLinearVelocity()), [1.8, 0, 2.4], 1e-6, "마찰이 줄인 속도");
	checkNear(toArray(puck.body.getAngularVelocity()), [0, 0, 0], 1e-9, "마찰이 멈춘 돌기");
	runWorld(world, 120);
	checkNear(toArray(puck.body.getLinearVelocity()), [0, 0, 0], 1e-9, "멈춤");
	joint.setLinearVelocity(vector(0, -1, 0.5));
	joint.setAngularVelocity(vector(0, 2, 0));
	runWorld(world, 120);
	checkNear(toArray(puck.body.getLinearVelocity()), [0, -1, 0.5], 1e-6, "정한 속도");
	checkNear(toArray(puck.body.getAngularVelocity()), [0, 2, 0], 1e-6, "정한 각속도");
	checkNear(toArray(joint.getLinearVelocity()), [0, -1, 0.5], 0, "속도 반환");
	checkNear(toArray(joint.getAngularVelocity()), [0, 2, 0], 0, "각속도 반환");

	// 속도 쪽을 끄고 용수철로 바닥의 원점에 데려온다. 끈 쪽의 힘은 남지 않는다.
	joint.setMaxMotorForce(0);
	joint.setMaxMotorTorque(0);
	runWorld(world, 1);
	const coasting = puck.body.getLinearVelocity();
	runWorld(world, 30);
	checkNear(toArray(puck.body.getLinearVelocity()), toArray(coasting), 1e-12, "끈 뒤에는 밀지 않음");
	joint.setLinearSpring(2, 1);
	joint.setAngularSpring(2, 1);
	runWorld(world, 240);
	checkNear(toArray(puck.body.getPosition()), [0, 0, 0], 1e-4, "용수철이 데려온 자리");
	checkNear(Math.abs(puck.body.getRotation().w), 1, 1e-6, "용수철이 맞춘 돌림");

	// 꼭 반 바퀴, 거의 반 바퀴 돌아간 데서도 제 돌림으로 돌아온다.
	for (const [axis, angle] of [[vector(1, 0, 0), Math.PI], [vector(0, 1, 0), Math.PI], [vector(0, 0, 1), Math.PI], [vector(0.6, 0, 0.8), Math.PI], [vector(0.6, 0.8, 0), 3.1], [vector(0, 0.6, -0.8), 2]]) {
		const sine = Math.sin(angle / 2);
		puck.body.setTransform(vector(0, 0, 0), Quaternion.create(axis.x * sine, axis.y * sine, axis.z * sine, Math.cos(angle / 2)));
		puck.body.setLinearVelocity(vector(0, 0, 0));
		puck.body.setAngularVelocity(vector(0, 0, 0));
		runWorld(world, 240);
		checkNear(Math.abs(puck.body.getRotation().w), 1, 1e-6, "반 바퀴에서 돌아옴 " + toArray(axis) + " " + angle);
	}

	// 용수철의 힘 한도: 중력보다 약하면 떨어지고, 세면 처지기만 한다.
	const lift = createWorld();
	const anchor = createBody(lift, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.1));
	const weight = createBody(lift, E.BodyType3D.dynamic, vector(0, 0, 0), E.Box3D.makeBox(0.5, 0.5, 0.5));
	const springDefinition = new E.MotorJointDefinition3D();
	springDefinition.bodyIdA = anchor.bodyId;
	springDefinition.bodyIdB = weight.bodyId;
	springDefinition.setWorldFrame(lift, vector(0, 0, 0));
	springDefinition.linearHertz = 3;
	springDefinition.maxSpringForce = 5 * weight.body.getMass();
	const springId = lift.createMotorJoint(springDefinition);
	runWorld(lift, 60);
	checkNear(weight.body.getLinearVelocity().y, -5, 0.2, "힘이 모자라 떨어짐");
	lift.getJoint(springId).setMaxSpringForce(Infinity);
	runWorld(lift, 240);
	checkNear(weight.body.getPosition().y, -10 / ((2 * Math.PI * 3) ** 2), 1e-3, "처진 자리");

	// 두 동적 몸이면 서로 반대로 밀려 운동량이 그대로고, 저절로 돌지 않는다.
	const space = createWorld({ gravity: vector(0, 0, 0), enableSleep: false });
	const left = createBody(space, E.BodyType3D.dynamic, vector(-2, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5));
	const right = createBody(space, E.BodyType3D.dynamic, vector(2, 1, 1), E.Sphere3D.create(vector(0, 0, 0), 1));
	const pairDefinition = new E.MotorJointDefinition3D();
	pairDefinition.bodyIdA = left.bodyId;
	pairDefinition.bodyIdB = right.bodyId;
	pairDefinition.localAnchorA = vector(3, 0, 0);
	pairDefinition.linearHertz = 1;
	space.createMotorJoint(pairDefinition);
	runWorld(space, 600);
	checkNear(toArray(left.body.getWorldPoint(vector(3, 0, 0))), toArray(right.body.getPosition()), 1e-3, "맞춘 상대 자리");
	checkNear(left.body.getLinearVelocity().x * left.body.getMass() + right.body.getLinearVelocity().x * right.body.getMass(), 0, 1e-9, "운동량");
	checkNear(toArray(left.body.getAngularVelocity()), [0, 0, 0], 1e-6, "저절로 돌지 않음");

	// 도는 발판 위의 몸은 발판이 끄는 대로 돈다.
	const turntable = createBody(space, E.BodyType3D.kinematic, vector(100, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 1), { angularVelocity: vector(0, 0.5, 0) });
	const rider = createBody(space, E.BodyType3D.dynamic, vector(103, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5));
	const rideDefinition = new E.MotorJointDefinition3D();
	rideDefinition.bodyIdA = turntable.bodyId;
	rideDefinition.bodyIdB = rider.bodyId;
	rideDefinition.maxMotorForce = 10 * rider.body.getMass();
	rideDefinition.maxMotorTorque = 100;
	space.createMotorJoint(rideDefinition);
	runWorld(space, 120);
	checkNear(rider.body.getLinearVelocity().length(), 1.5, 0.02, "발판을 따라 도는 속력");
	checkNear(toArray(rider.body.getAngularVelocity()), [0, 0.5, 0], 1e-6, "발판을 따라 도는 각속도");
});

// 마우스 이음매: 잡은 점이 목표로 가고, 벽에 걸리고, 힘 한도를 지키고, 자던 몸을 깨운다.
// 제자리에 잠긴 몸을 가운데가 아닌 곳에서 끌어도 폭주하지 않고 잡은 점이 목표 쪽으로 돈다.
test("lockedjoint", () => {
	const world = createWorld({ gravity: vector(0, 0, 0) });
	const holder = createBody(world, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.1));
	const locks = E.MotionLock3D.positionX | E.MotionLock3D.positionY | E.MotionLock3D.positionZ;
	const dial = createBody(world, E.BodyType3D.dynamic, vector(0, 5, 0), E.Box3D.makeBox(1, 0.5, 0.5), { motionLocks: locks });
	const definition = new E.MouseJointDefinition3D();
	definition.bodyIdA = holder.bodyId;
	definition.bodyIdB = dial.bodyId;
	definition.setWorldFrame(world, vector(1, 5, 0));
	definition.target = vector(0, 8, 0);
	world.createMouseJoint(definition);
	let fastest = 0;
	for (let step = 0; step < 600; ++step) {
		world.step(STEP, 4);
		fastest = Math.max(fastest, Math.hypot(...toArray(dial.body.getAngularVelocity())));
	}
	check(fastest < 100, "가장 빠른 회전 " + fastest);
	checkNear(toArray(dial.body.getPosition()), [0, 5, 0], 1e-9, "잠긴 자리");
	checkNear(toArray(dial.body.getWorldPoint(vector(1, 0, 0))), [0, 6, 0], 0.05, "목표 쪽으로 돈 잡은 점");
});

test("mousejoint", () => {
	const world = createWorld();
	const ground = createGround(world);
	const box = createBody(world, E.BodyType3D.dynamic, vector(0, 0.5, 0), E.Box3D.makeBox(0.5, 0.5, 0.5));
	runWorld(world, 180);
	checkEqual(box.body.isAwake(), false, "잠든 상자");
	const definition = new E.MouseJointDefinition3D();
	definition.bodyIdA = ground.bodyId;
	definition.bodyIdB = box.bodyId;
	definition.setWorldFrame(world, vector(0.4, 0.9, 0.3));
	checkNear(toArray(definition.localAnchorB), [0.4, 0.4, 0.3], 2e-3, "잡은 자리");
	const jointId = world.createMouseJoint(definition);
	const joint = world.getJoint(jointId);
	checkEqual(joint.getType(), E.JointType3D.mouse, "종류");
	checkEqual(joint.getTarget().x, 0.4, "처음 목표");
	joint.setTarget(vector(3, 4, -2));
	runWorld(world, 300);
	checkEqual(joint.getTarget().z, -2, "옮긴 목표");
	const sag = 10 / ((2 * Math.PI * 4) ** 2);
	checkNear(toArray(box.body.getWorldPoint(definition.localAnchorB)), [3, 4 - sag, -2], 0.02, "목표에 온 잡은 점");

	// 땅 밑을 가리켜도 뚫지 않는다. (땅은 이음매의 A 지만 부딪힌다)
	joint.setTarget(vector(3, -1, -2));
	runWorld(world, 240);
	check(box.body.getPosition().y > 0.4, "땅을 뚫지 않음 " + box.body.getPosition().y);

	// 힘이 무게보다 작으면 못 든다. 깨진 목표는 받지 않는다.
	joint.setTarget(vector(3, 5, -2));
	joint.setTarget(vector(NaN, 0, 0));
	joint.setTarget(vector(0, 0, Infinity));
	joint.setMaxSpringForce(5 * box.body.getMass());
	runWorld(world, 120);
	check(box.body.getPosition().y < 1.3, "못 듦 " + box.body.getPosition().y);
	checkEqual(joint.getTarget().x, 3, "깨진 목표를 받지 않음");
	world.destroyJoint(jointId);
	runWorld(world, 180);
	checkNear(box.body.getPosition().y, 0.5, 0.02, "놓은 뒤");
	definition.target = vector(0, 0, NaN);
	checkEqual(world.createMouseJoint(definition), null, "깨진 정의");

	// 움직이는 몸을 A 로 주어도 A 는 밀리지 않는다.
	const space = createWorld({ gravity: vector(0, 0, 0) });
	const holder = createBody(space, E.BodyType3D.dynamic, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5));
	const pulled = createBody(space, E.BodyType3D.dynamic, vector(5, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5));
	const pullDefinition = new E.MouseJointDefinition3D();
	pullDefinition.bodyIdA = holder.bodyId;
	pullDefinition.bodyIdB = pulled.bodyId;
	pullDefinition.setWorldFrame(space, vector(5, 0, 0));
	pullDefinition.target = vector(5, 3, 1);
	space.createMouseJoint(pullDefinition);
	runWorld(space, 120);
	checkNear(toArray(pulled.body.getPosition()), [5, 3, 1], 1e-3, "끌린 몸");
	checkNear(toArray(holder.body.getPosition()), [0, 0, 0], 0, "밀리지 않은 A");

	// 축이 잠기고 돌지 않는 몸은 남은 축으로만 끌린다.
	const locks = E.MotionLock3D.positionX | E.MotionLock3D.rotation;
	const railed = createBody(space, E.BodyType3D.dynamic, vector(20, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { motionLocks: locks });
	pullDefinition.bodyIdB = railed.bodyId;
	pullDefinition.setWorldFrame(space, vector(20, 0, 0));
	pullDefinition.target = vector(25, 3, 1);
	space.createMouseJoint(pullDefinition);
	runWorld(space, 120);
	checkNear(toArray(railed.body.getPosition()), [20, 3, 1], 1e-3, "남은 축으로 끌린 몸");

	// 같은 몸을 고정, 공 이음매로 매달면 남은 축이 떨어지지 않게 잡는다.
	const hanging = createWorld();
	const ceiling = createBody(hanging, E.BodyType3D.static, vector(0, 0, 0), E.Sphere3D.create(vector(0, 0, 0), 0.1));
	const lamp = createBody(hanging, E.BodyType3D.dynamic, vector(0, -2, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { motionLocks: locks });
	hanging.createWeldJoint(joinBodies(hanging, new E.WeldJointDefinition3D(), ceiling, lamp, vector(0, -2, 0), vector(1, 0, 0)));
	const bell = createBody(hanging, E.BodyType3D.dynamic, vector(4, -2, 0), E.Sphere3D.create(vector(0, 0, 0), 0.5), { motionLocks: locks | E.MotionLock3D.positionZ });
	hanging.createBallJoint(joinBodies(hanging, new E.BallJointDefinition3D(), ceiling, bell, vector(4, -2, 0), vector(1, 0, 0)));
	runWorld(hanging, 120);
	checkNear(toArray(lamp.body.getPosition()), [0, -2, 0], 0.01, "잠긴 몸을 매단 자리");
	checkNear(toArray(bell.body.getPosition()), [4, -2, 0], 0.01, "두 축이 잠긴 몸을 매단 자리");
});

// 캐릭터: 평지와 벽 미끄러짐, 계단, 비탈 한도, 땅 붙기, 천장, 움직이는 발판.
test("character", () => {
	const world = createWorld();
	createGround(world);
	const skin = 0.02;
	// 이동을 여러 번 하고 끝 상태를 본다. (중력까지 넣는다)
	function walk(controller, velocity, count, each = null) {
		let verticalSpeed = velocity.y;
		for (let index = 0; index < count; ++index) {
			verticalSpeed = controller.isGrounded() && index > 0 ? 0 : verticalSpeed - 10 * STEP;
			controller.moveBy(world, vector(velocity.x * STEP, verticalSpeed * STEP, velocity.z * STEP));
			if (each !== null) {
				each(index);
			}
		}
	}
	function createController(x, y, z) {
		const controller = new E.CharacterController3D(0.4, 1.8);
		controller.setFootPosition(vector(x, y, z));
		return controller;
	}

	// 떨어져 서고, 가로 속력 그대로 걷는다.
	const flat = createController(0, 1, 0);
	walk(flat, vector(0, 0, 0), 60);
	check(flat.isGrounded() && flat.getCollisions() === E.CharacterCollision3D.below, "섬");
	checkNear(toArray(flat.getFootPosition()), [0, skin, 0], 1e-6, "겉두께만큼 뜸");
	walk(flat, vector(3, 0, 0), 60, () => check(flat.isGrounded(), "걷는 동안 땅에"));
	checkNear(toArray(flat.getFootPosition()), [3, skin, 0], 1e-6, "걸은 거리");
	check(flat.getHits().length === 1 && flat.getGroundShapeId() !== null, "선 땅");

	// 벽: 비스듬히 밀면 벽을 따라가고, 두 벽의 귀퉁이에서는 멈춘다.
	createBody(world, E.BodyType3D.static, vector(6, 2, 0), E.Box3D.makeBox(0.5, 2, 4));
	createBody(world, E.BodyType3D.static, vector(4, 2, 4.5), E.Box3D.makeBox(3, 2, 0.5));
	walk(flat, vector(4, 0, 2), 60);
	checkNear(flat.getPosition().x, 5.5 - 0.4 - skin, 1e-6, "벽에서 겉두께만큼 떨어짐");
	checkNear(flat.getPosition().z, 2, 1e-6, "벽을 따라 미끄러짐");
	check((flat.getCollisions() & E.CharacterCollision3D.sides) !== 0, "옆이 막힘");
	walk(flat, vector(4, 0, 4), 60);
	checkNear(toArray(flat.getFootPosition()), [5.08, skin, 3.58], 1e-6, "귀퉁이");
	const corner = toArray(flat.getPosition());
	walk(flat, vector(4, 0, 4), 30);
	checkNear(toArray(flat.getPosition()), corner, 1e-9, "귀퉁이에서 떨지 않음");

	// 계단: 0.25 짜리 여섯 칸을 빠르게도 느리게도 오르고, 내려올 때 땅에서 떨어지지 않는다.
	for (let index = 0; index < 6; ++index) {
		const height = 0.25 * (index + 1);
		createBody(world, E.BodyType3D.static, vector(-5 - index * 0.4 - 5, height / 2, 10), E.Box3D.makeBox(5, height / 2, 1));
	}
	for (const speed of [0.4, 3, 9]) {
		const climber = createController(-4, 0.02, 10);
		walk(climber, vector(-speed, 0, 0), Math.ceil(3.6 / speed / STEP), () => check(climber.isGrounded(), "계단에서 땅에"));
		checkNear(climber.getFootPosition().y, 1.5 + skin, 1e-6, "계단 꼭대기 " + speed);
		let largestDrop = 0;
		let previousHeight = climber.getFootPosition().y;
		walk(climber, vector(speed, 0, 0), Math.ceil(3.8 / speed / STEP), () => {
			check(climber.isGrounded(), "내려오며 땅에 " + speed);
			largestDrop = Math.max(largestDrop, previousHeight - climber.getFootPosition().y);
			previousHeight = climber.getFootPosition().y;
		});
		checkNear(climber.getFootPosition().y, skin, 1e-6, "계단 아래");
	}
	// 턱 높이보다 높은 상자는 오르지 못한다.
	createBody(world, E.BodyType3D.static, vector(0, 0.2, -10), E.Box3D.makeBox(1, 0.2, 1));
	const blocked = createController(-3, 0.02, -10);
	walk(blocked, vector(3, 0, 0), 120);
	checkNear(blocked.getFootPosition().y, skin, 1e-6, "높은 턱");
	check(blocked.getPosition().x < -1.3, "높은 턱 앞에 섬 " + blocked.getPosition().x);
	blocked.setStepHeight(0.45);
	walk(blocked, vector(3, 0, 0), 30);
	checkNear(blocked.getFootPosition().y, 0.4 + skin, 1e-6, "턱 높이를 올리면 오름");

	// 비탈: 35 도는 가로 속력 그대로 오르내리고, 55 도는 오르지 못하고 위에 두면 미끄러져 내린다.
	const rampLength = 10;
	for (const [degree, z] of [[35, 20], [55, 30]]) {
		const angle = degree * Math.PI / 180;
		// 윗면이 (0, 0, z) 를 지나 x 쪽으로 올라간다.
		const center = vector(rampLength * Math.cos(angle) + 0.5 * Math.sin(angle), rampLength * Math.sin(angle) - 0.5 * Math.cos(angle), z);
		createBody(world, E.BodyType3D.static, center, E.Box3D.makeBox(rampLength, 0.5, 2), { rotation: E.PhysicsMath3D.computeRotation(vector(0, 0, 1), angle) });
	}
	const gentle = 35 * Math.PI / 180;
	const hiker = createController(-1, 0.02, 20);
	walk(hiker, vector(3, 0, 0), 120, () => check(hiker.isGrounded(), "비탈에서 땅에"));
	checkNear(hiker.getPosition().x, 5, 1e-3, "비탈에서도 가로 속력 그대로");
	checkNear(toArray(hiker.getGroundNormal()), [-Math.sin(gentle), Math.cos(gentle), 0], 1e-6, "비탈의 법선");
	// 비탈에 닿은 반구 가운데의 높이. (비탈에서 반지름과 겉두께만큼)
	checkNear(hiker.getFootPosition().y + 0.4, 5 * Math.tan(gentle) + 0.42 / Math.cos(gentle), 1e-4, "비탈 위 높이");
	const rest = toArray(hiker.getPosition());
	walk(hiker, vector(0, 0, 0), 60);
	checkNear(toArray(hiker.getPosition()), rest, 1e-6, "비탈에 가만히 섬");
	walk(hiker, vector(-6, 0, 0), 40, () => check(hiker.isGrounded(), "내리막에서 땅에 붙음"));
	// 붙기를 끄면 계단을 내려오다 뜬다.
	const loose = createController(-9, 1.52, 10);
	loose.setGroundSnapDistance(0);
	loose.moveBy(world, vector(0, -0.01, 0));
	check(loose.isGrounded(), "계단 위에 섬");
	let airborneCount = 0;
	walk(loose, vector(6, 0, 0), 60, () => {
		airborneCount += loose.isGrounded() ? 0 : 1;
	});
	check(airborneCount > 5, "붙기를 끄면 계단에서 뜸 " + airborneCount);
	const steep = 55 * Math.PI / 180;
	const slider = createController(-1, 0.02, 30);
	walk(slider, vector(3, 0, 0), 120);
	checkNear(slider.getFootPosition().y, skin, 1e-6, "가파른 비탈은 벽");
	slider.setFootPosition(vector(4, 4 * Math.tan(steep) + 0.6, 30));
	const slideStart = slider.getPosition();
	walk(slider, vector(0, 0, 0), 40);
	const slid = slider.getPosition().subtract(slideStart);
	check(!slider.isGrounded() && slid.x < -0.3 && slid.y < -0.5, "미끄러져 내림 " + toArray(slid));
	walk(slider, vector(0, 0, 0), 120);
	check(slider.isGrounded(), "비탈 아래에 섬");
	checkNear(slider.getFootPosition().y, skin, 1e-6, "비탈 아래");

	// 점프와 천장: 위로 옮기는 동안은 땅에 붙지 않고, 천장에서 멈춘다.
	createBody(world, E.BodyType3D.static, vector(20, 3, 0), E.Box3D.makeBox(2, 0.5, 2));
	const jumper = createController(20, 0.02, 0);
	walk(jumper, vector(0, 0, 0), 1);
	let isAboveHit = false;
	walk(jumper, vector(0, 6, 0), 20, () => {
		isAboveHit ||= (jumper.getCollisions() & E.CharacterCollision3D.above) !== 0;
		check(jumper.getPosition().y + 0.9 + skin <= 2.5 + 1e-6, "천장을 넘지 않음");
	});
	check(isAboveHit, "천장에 닿음");
	walk(jumper, vector(0, 0, 0), 90);
	check(jumper.isGrounded(), "다시 섬");

	// 움직이는 발판: 땅을 따라가면 함께 가고, 밀고 들어온 벽은 저절로 비킨다.
	const platform = createBody(world, E.BodyType3D.kinematic, vector(20, 0.25, 10), E.Box3D.makeBox(2, 0.25, 2), { linearVelocity: vector(1, 0.5, 0) });
	const rider = createController(20, 0.52, 10);
	rider.moveBy(world, vector(0, -0.01, 0));
	for (let index = 0; index < 120; ++index) {
		world.step(STEP, 4);
		rider.followGround(world, STEP);
		rider.moveBy(world, vector(0, -0.01, 0));
		check(rider.isGrounded(), "발판 위");
	}
	checkNear(toArray(rider.getFootPosition()), [22, 0.5 + 1 + skin, 10], 0.001, "발판을 탐");
	checkNear(platform.body.getPosition().x, 22, 1e-6, "발판");
	checkNear(toArray(rider.getGroundVelocity(world)), [1, 0.5, 0], 1e-9, "발판의 속도");
	const pusher = createBody(world, E.BodyType3D.kinematic, vector(18, 1.2, -20), E.Box3D.makeBox(0.5, 1, 2), { linearVelocity: vector(2, 0, 0) });
	const pushed = createController(19.2, 0.02, -20);
	pushed.setIgnoredBody(createBody(world, E.BodyType3D.kinematic, vector(19.2, 1, -20), E.Capsule3D.create(vector(0, -0.5, 0), vector(0, 0.5, 0), 0.4)).bodyId);
	for (let index = 0; index < 60; ++index) {
		world.step(STEP, 4);
		pushed.moveBy(world, vector(0, -0.05, 0));
	}
	checkNear(pushed.getPosition().x, pusher.body.getPosition().x + 0.5 + 0.42, 1e-4, "벽에 밀림");

	// 메시 바닥의 안쪽 모서리에 걸리지 않는다.
	createBody(world, E.BodyType3D.static, vector(-30, 1, -30), createGridMesh(20, 20, () => 0));
	const surveyor = createController(-36, 1.02, -34);
	walk(surveyor, vector(4, 0, 3.1), 120, () => {
		check(surveyor.isGrounded(), "메시 위");
	});
	checkNear(toArray(surveyor.getFootPosition()), [-28, 1 + skin, -34 + 6.2], 1e-3, "메시 위를 곧게 걸음");
});

// 맵에서 흔한 길: 지형의 비탈, 계단, 좁은 틈, 벽과 바닥의 이음매, 비탈 한도, 움직이는 발판, 높은 데서 떨어지기.
test("mapwalk", () => {
	const skin = 0.02;
	const place = (world, geometry, position = vector(0, 0, 0)) => createBody(world, E.BodyType3D.static, position, geometry);
	const createCharacter = (x, y, z) => {
		const controller = new E.CharacterController3D(0.4, 1.8);
		controller.setFootPosition(vector(x, y, z));
		return controller;
	};
	const walk = (world, controller, velocity, count, each = null) => {
		let verticalSpeed = velocity.y;
		for (let index = 0; index < count; ++index) {
			verticalSpeed = controller.isGrounded() && index > 0 ? 0 : verticalSpeed - 10 * STEP;
			controller.moveBy(world, vector(velocity.x * STEP, verticalSpeed * STEP, velocity.z * STEP));
			if (each !== null) {
				each(controller);
			}
		}
	};

	// 지형: 오르내리는 동안 땅에서 뜨지도 묻히지도 않는다.
	const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	for (let row = 0; row < 65; ++row) {
		for (let column = 0; column < 65; ++column) {
			terrainData.setHeight(column, row, 2 * PhysicsMath2D.computeSine(column * 0.25) * PhysicsMath2D.computeCosine(row * 0.2) + 0.15 * PhysicsMath2D.computeSine(column * 1.7 + row * 2.3));
		}
	}
	const terrainWorld = createWorld();
	place(terrainWorld, E.HeightField3D.createFromTerrain(terrainData));
	for (const [speedX, speedZ] of [[4, 0], [2.8, 2.8], [0, 7]]) {
		const hiker = createCharacter(4, 4, 4);
		walk(terrainWorld, hiker, vector(0, 0, 0), 90);
		walk(terrainWorld, hiker, vector(speedX, 0, speedZ), 400, () => {
			const foot = hiker.getFootPosition();
			const gap = foot.y - terrainData.readHeight(foot.x, foot.z);
			check(hiker.isGrounded() && gap > 0 && gap < 0.13, "지형 위 " + gap);
		});
		check(hiker.getPosition().x + hiker.getPosition().z > 8 + (speedX + speedZ) * 400 * STEP * 0.95, "지형에서 멈추지 않음");
	}
	// 떨어지기: 캐릭터와 빠른 강체가 지형을 뚫지 않는다. (지형 밖으로 나간 것은 보지 않는다)
	for (let index = 0; index < 40; ++index) {
		const x = 8 + (index * 7.31) % 48;
		const z = 8 + (index * 3.77) % 48;
		const faller = createCharacter(x, 40 + index * 4, z);
		walk(terrainWorld, faller, vector(1, 0, 0.5), 400);
		const foot = faller.getFootPosition();
		check(faller.isGrounded() && foot.y > terrainData.readHeight(foot.x, foot.z), "떨어진 캐릭터 " + index);
	}
	const fallerList = [];
	for (let index = 0; index < 24; ++index) {
		const geometry = [E.Sphere3D.create(vector(0, 0, 0), 0.1), E.Box3D.makeBox(0.1, 0.1, 0.1), E.Capsule3D.create(vector(0, -0.2, 0), vector(0, 0.2, 0), 0.1)][index % 3];
		fallerList.push(createBody(terrainWorld, E.BodyType3D.dynamic, vector(20 + (index * 7.31) % 24, 60 + index * 3, 20 + (index * 3.77) % 24), geometry, { linearVelocity: vector(0, -80, 0) }).body);
	}
	for (let step = 0; step < 300; ++step) {
		terrainWorld.step(STEP, 4);
		for (const faller of fallerList) {
			const { x, y, z } = faller.getPosition();
			check(x < 0 || x > 64 || z < 0 || z > 64 || y > terrainData.readHeight(x, z) - 0.1, "떨어진 강체 " + x + " " + y + " " + z);
		}
	}

	// 계단: 한 칸 0.25, 비스듬히 오르고 내려온다.
	const stairWorld = createWorld();
	createGround(stairWorld);
	for (let index = 0; index < 10; ++index) {
		place(stairWorld, E.Box3D.makeBox(10, (index + 1) * 0.125, 20), vector(12 + index * 0.3, (index + 1) * 0.125, 0));
	}
	const climber = createCharacter(0, 0.05, 0);
	walk(stairWorld, climber, vector(0, 0, 0), 10);
	walk(stairWorld, climber, vector(2.6, 0, 1.4), 200, () => check(climber.isGrounded(), "계단에서 땅에"));
	checkNear(climber.getFootPosition().y, 2.5 + skin, 0.005, "계단 위");
	walk(stairWorld, climber, vector(-2.6, 0, -1.4), 200, () => check(climber.isGrounded(), "내려오며 땅에"));
	checkNear(climber.getFootPosition().y, skin, 0.005, "계단 아래");

	// 틈: 지름과 겉두께보다 넓으면 어긋나게 들어가도 지나고, 좁으면 막힌다.
	for (const [gap, offset, isOpen] of [[0.86, 0, true], [0.86, 0.3, true], [1, 0.3, true], [0.8, 0, false]]) {
		const world = createWorld();
		createGround(world);
		place(world, E.Box3D.makeBox(1, 2, 5), vector(4, 2, gap / 2 + 5));
		place(world, E.Box3D.makeBox(1, 2, 5), vector(4, 2, -gap / 2 - 5));
		const walker = createCharacter(0, 0.05, offset);
		walk(world, walker, vector(3, 0, 0), 200);
		check((walker.getPosition().x > 5.5) === isOpen, "틈 " + gap + " " + offset + " " + walker.getPosition().x);
	}

	// 이음매: 상자를 이은 바닥은 곧게, 상자와 삼각형을 이은 벽은 밀면서도 앞으로 간다.
	const seamWorld = createWorld();
	for (let row = 0; row < 14; ++row) {
		for (let column = 0; column < 14; ++column) {
			place(seamWorld, E.Box3D.makeBox(0.5, 0.25, 0.5), vector(column, -0.25, row));
		}
	}
	const surveyor = createCharacter(1, 0.05, 1);
	walk(seamWorld, surveyor, vector(0, 0, 0), 10);
	walk(seamWorld, surveyor, vector(4, 0, 3.1), 150, () => check(surveyor.isGrounded(), "상자 바닥 위"));
	checkNear(toArray(surveyor.getFootPosition()), [11, skin, 8.75], 1e-3, "상자 바닥을 곧게 걸음");
	const wallPositions = [];
	const wallIndices = [];
	for (let row = 0; row <= 6; ++row) {
		for (let column = 0; column <= 40; ++column) {
			wallPositions.push(column * 0.5, row * 0.5, 0);
			if (row < 6 && column < 40) {
				const first = row * 41 + column;
				wallIndices.push(first, first + 42, first + 1, first, first + 41, first + 42);
			}
		}
	}
	const wallWorld = createWorld();
	createGround(wallWorld);
	place(wallWorld, E.TriangleMesh3D.create(wallPositions, wallIndices), vector(0, 0, 2));
	for (let index = 0; index < 40; ++index) {
		place(wallWorld, E.Box3D.makeBox(0.25, 1.5, 0.25), vector(index * 0.5, 1.5, -2));
	}
	for (const side of [1, -1]) {
		const pusher = createCharacter(1, 0.05, 0);
		walk(wallWorld, pusher, vector(3, 0, 2.5 * side), 200);
		checkNear(pusher.getPosition().x, 11, 0.02, "이은 벽을 따라감 " + side);
	}

	// 비탈: 한도(45 도) 아래는 오르고 위는 막힌다.
	for (const [degree, isOpen] of [[30, true], [44, true], [46, false]]) {
		const angle = degree * Math.PI / 180;
		const world = createWorld();
		createGround(world);
		const { cosine, sine } = PhysicsMath2D.computeRotation(angle);
		createBody(world, E.BodyType3D.static, vector(2 + 10 * cosine + 0.5 * sine, 10 * sine - 0.5 * cosine, 0), E.Box3D.makeBox(10, 0.5, 10), { rotation: E.PhysicsMath3D.computeRotation(vector(0, 0, 1), angle) });
		const walker = createCharacter(0, 0.05, 0);
		walk(world, walker, vector(3, 0, 0), 150);
		check((walker.getFootPosition().y > 1) === isOpen, "비탈 " + degree + " " + walker.getFootPosition().y);
	}

	// 발판: 옆과 위아래로 오가고 도는 발판 위에서 제자리에 있다.
	const platformWorld = createWorld();
	const platform = createBody(platformWorld, E.BodyType3D.kinematic, vector(0, 2, 0), E.Box3D.makeBox(2, 0.25, 2)).body;
	const rider = createCharacter(1, 2.3, 0);
	walk(platformWorld, rider, vector(0, 0, 0), 5);
	for (let step = 1; step <= 400; ++step) {
		const time = step * STEP;
		platform.setTargetTransform(vector(3 * PhysicsMath2D.computeSine(time), 2 + 1.5 * PhysicsMath2D.computeSine(time * 2), 0), E.PhysicsMath3D.computeRotation(vector(0, 1, 0), time), STEP);
		platformWorld.step(STEP, 4);
		rider.followGround(platformWorld, STEP);
		rider.moveBy(platformWorld, vector(0, -0.003, 0));
		check(rider.isGrounded(), "발판 위 " + step);
	}
	const local = platform.getLocalPoint(rider.getFootPosition());
	checkNear(toArray(local), [1, 0.25 + skin, 0], 0.005, "발판의 같은 자리");
});

// 같은 장면을 두 번 돌리면 비트까지 같다.
test("determinism", () => {
	function runScene() {
		const world = createWorld();
		createBody(world, E.BodyType3D.static, vector(0, 0, 0), createGridMesh(20, 20, (x, z) => 0.1 * Math.sin(x) * Math.cos(z)));
		const bodyList = [];
		for (let index = 0; index < 60; ++index) {
			const geometry = [E.Box3D.makeBox(0.3, 0.3, 0.3), E.Sphere3D.create(vector(0, 0, 0), 0.3), E.Capsule3D.create(vector(0, -0.2, 0), vector(0, 0.2, 0), 0.2)][index % 3];
			bodyList.push(createBody(world, E.BodyType3D.dynamic, vector((index % 4) * 0.7 - 1, 1 + index * 0.35, (index % 5) * 0.6 - 1), geometry).body);
		}
		for (let index = 0; index < 180; ++index) {
			world.step(STEP, 4);
		}
		return bodyList.map((body) => [...toArray(body.getPosition()), ...toArray(body.getLinearVelocity()), body.getRotation().w]).flat();
	}
	const first = runScene();
	const second = runScene();
	check(first.every((value, index) => Object.is(value, second[index])), "두 번이 같음");
});

// 만든 뒤에 몸의 종류를 바꾼다.
test("bodyType", () => {
	const types = E.BodyType3D;
	// 정적 발판 위에 잠든 상자: 발판이 동적 몸이 되면 상자도 깨어 같이 떨어진다.
	const world = createWorld();
	createGround(world);
	const ledge = createBody(world, types.static, vector(0, 5, 0), E.Box3D.makeBox(2, 0.5, 2));
	const rider = createBody(world, types.dynamic, vector(0, 6, 0), E.Box3D.makeBox(0.5, 0.5, 0.5));
	runWorld(world, 120);
	check(!rider.body.isAwake() && world.getAwakeBodyCount() === 0, "상자가 잠듦");
	checkEqual(ledge.body.getMass(), 0, "정적 몸의 질량");
	check(world.setBodyType(ledge.bodyId, types.dynamic), "동적으로");
	check(ledge.body.getType() === types.dynamic && ledge.body.isAwake() && rider.body.isAwake(), "둘 다 깸");
	checkNear(ledge.body.getMass(), 16, 1e-9, "질량을 바로 셈함");
	runWorld(world, 180);
	checkNear(Math.abs(ledge.body.getPosition().y), 0.5, 0.02, "발판이 바닥에");
	checkNear(Math.abs(rider.body.getPosition().y), 1.5, 0.03, "상자가 그 위에");

	// 동적에서 정적: 그 자리에 선다. 바닥과의 닿음이 끝나고 위의 상자는 그대로 얹혀 있다.
	check(world.setBodyType(ledge.bodyId, types.static), "정적으로");
	checkEqual(ledge.body.getMass(), 0, "다시 질량 0");
	check(!ledge.body.isAwake(), "정적 몸은 깨어 있지 않음");
	const restPosition = toArray(ledge.body.getPosition());
	world.step(STEP, 4);
	checkEqual(world.getContactEndEvents().length, 1, "바닥과의 닿음 끝");
	runWorld(world, 120);
	checkEqual(toArray(ledge.body.getPosition()).join(), restPosition.join(), "자리가 그대로");
	checkNear(Math.abs(rider.body.getPosition().y), 1.5, 0.03, "상자도 그대로");

	// 날아가던 몸을 세우면 속도가 0 이고, 다시 풀면 거기서 떨어진다.
	const flying = createBody(world, types.dynamic, vector(20, 10, 0), E.Box3D.makeBox(0.5, 0.5, 0.5), { linearVelocity: vector(1, 2, 0), angularVelocity: vector(0, 0, 3) });
	runWorld(world, 5);
	world.setBodyType(flying.bodyId, types.static);
	checkEqual(toArray(flying.body.getLinearVelocity()).join(), [0, 0, 0].join(), "멈춤");
	const stopped = toArray(flying.body.getPosition());
	runWorld(world, 30);
	checkEqual(toArray(flying.body.getPosition()).join(), stopped.join(), "떠 있음");
	world.setBodyType(flying.bodyId, types.dynamic);
	runWorld(world, 200);
	checkNear(Math.abs(flying.body.getPosition().y), 0.5, 0.02, "다시 떨어짐");

	// 바닥을 지나던 운동학 몸이 동적 몸이 되면 그때부터 바닥과 부딪힌다.
	const lift = createBody(world, types.kinematic, vector(-20, 0.4, 0), E.Box3D.makeBox(0.5, 0.5, 0.5));
	runWorld(world, 3);
	check(!world.getContactBeginEvents().some((event) => event.shapeIdA.equals(lift.shapeId) || event.shapeIdB.equals(lift.shapeId)), "운동학 몸은 바닥과 닿지 않음");
	world.setBodyType(lift.bodyId, types.dynamic);
	world.step(STEP, 4);
	checkEqual(world.getContactBeginEvents().length, 1, "바닥과 닿기 시작");
	runWorld(world, 120);
	checkNear(Math.abs(lift.body.getPosition().y), 0.5, 0.02, "바닥 위로 밀려 나옴");

	// 질량 중심이 원점과 다른 몸은 운동학 몸이 되어도 원점의 속도가 이어진다.
	const lopsided = createBody(world, types.dynamic, vector(30, 30, 0), E.Sphere3D.create(vector(1, 0, 0), 0.5), { linearVelocity: vector(1, 2, 0), angularVelocity: vector(0, 0, 3) });
	const before = toArray(lopsided.body.getWorldPointVelocity(lopsided.body.getPosition()));
	world.setBodyType(lopsided.bodyId, types.kinematic);
	checkNear(toArray(lopsided.body.getWorldPointVelocity(lopsided.body.getPosition())), before, 1e-12, "원점의 속도");
	checkNear(toArray(lopsided.body.getLinearVelocity()), before, 1e-12, "운동학 몸의 속도는 원점의 속도");
	world.setBodyType(lopsided.bodyId, types.dynamic);
	checkNear(toArray(lopsided.body.getWorldPointVelocity(lopsided.body.getPosition())), before, 1e-12, "돌아와도 같음");

	// 정적 몸에 붙은 센서: 안에 있는 정적 몸은 보지 않다가, 운동학 몸이 되면 들어오고, 돌아가면 나간다.
	const sensorWorld = createWorld();
	createBody(sensorWorld, types.static, vector(0, 0, 0), E.Box3D.makeBox(2, 0.5, 2), { shape: { isSensor: true } });
	const visitor = createBody(sensorWorld, types.static, vector(0, 0, 0), E.Box3D.makeBox(0.5, 0.5, 0.5), { shape: { enableSensorEvents: true } });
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
	const terrain = createBody(world, types.static, vector(0, 0, 60), createGridMesh(4, 2, () => 0));
	check(!world.setBodyType(terrain.bodyId, types.dynamic) && terrain.body.getType() === types.static, "삼각형 메시는 동적 몸이 되지 못함");
	check(world.setBodyType(terrain.bodyId, types.kinematic), "운동학 몸은 됨");
	check(world.getBroadPhaseTree().validate(), "넓은 단계 나무");
});

for (const [name, action] of testList) {
	if (argumentList.length > 0 && !argumentList.includes(name)) {
		continue;
	}
	action();
}
finish("3D 물리 시험");
