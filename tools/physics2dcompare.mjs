//==============================================================================
// 2D 물리의 두 엔진 견주기. (vanilla.js 와 러스트 vanilla-engine 이 같은 장면에 같은 수를 내는지)
// - 실행: node tools/physics2dcompare.mjs                     장면을 돌려 덤프를 찍는다.
//         node tools/physics2dcompare.mjs --write <파일>       덤프를 파일에 쓴다. (러스트 저장소의 src/physics2d/comparison.txt)
//         node tools/physics2dcompare.mjs --check <파일>       파일과 견준다. 다르면 첫 다른 줄을 찍고 끝 코드 1.
// - 장면: 땅 선분과 사슬, 상자 피라미드, 튀는 공, 캡슐, 둥근 육각형, 경첩 사슬, 바퀴 이음매 수레, 거리 용수철, 고정 이음매, 센서, 운동학 발판,
//   충격과 순간 이동. 600 걸음(1/60 초, 하위 걸음 4) 동안 걸음마다 사건 수를 적고, 100 걸음마다 질의(가장 가까운 광선, 모든 광선, 상자, 점, 모양 겹침)를 적고,
//   끝에 몸마다 자리, 회전, 속도를 f64 비트(16 진수)로 적는다.
//   이어서 작은 장면 여섯을 더 돌린다. 구름 저항(평지, 비탈, 사슬), 기능(미닫이, 용수철 목표, 한쪽만 막는 발판, 벨트, 총알, 세게 부딪힌 사건, 축 잠금, 질의),
//   캐릭터(계단, 비탈, 발판, 벨트), 깨진 값, 끄는 이음매(모터와 마우스), 몸 종류 바꾸기.
// - 러스트 쪽은 src/physics2d/tests.rs 의 같은 장면이 이 파일과 견준다. (cargo test)
//==============================================================================
import * as E from "../import.js";
import { Vector2 } from "../import.js";
import * as fs from "node:fs";

const System = globalThis;

//==============================================================================
// f64 를 16 진수 비트로.
//==============================================================================
function toBits(value) {
	const dataView = new System.DataView(new System.ArrayBuffer(8));
	dataView.setFloat64(0, value);
	return dataView.getBigUint64(0).toString(16).padStart(16, "0");
}

//==============================================================================
// 동적 몸 하나 만들기.
//==============================================================================
function createDynamicBody(world, x, y, angle) {
	const bodyDefinition = new E.BodyDefinition2D();
	bodyDefinition.type = E.BodyType2D.dynamic;
	bodyDefinition.position = Vector2.create(x, y);
	bodyDefinition.angle = angle;
	return world.createBody(bodyDefinition);
}

//==============================================================================
// 장면을 돌려 덤프 글을 돌려준다.
//==============================================================================
export function runComparisonScene() {
	const lineList = [];
	const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
	const shapeDefinition = new E.ShapeDefinition2D();

	// 땅.
	const groundId = world.createBody(new E.BodyDefinition2D());
	world.createShape(groundId, shapeDefinition, E.Segment2D.create(Vector2.create(-30, 0), Vector2.create(30, 0)));
	const chainDefinition = new E.ChainDefinition2D();
	chainDefinition.points = [Vector2.create(-30, -6), Vector2.create(-26, -1), Vector2.create(-22, 0)];
	world.createChain(groundId, chainDefinition);
	world.createShape(groundId, shapeDefinition, E.Polygon2D.makeOffsetBox(1, 0.25, Vector2.create(12, -2), 0.3));

	// 피라미드.
	const rowCount = 6;
	for (let row = 0; row < rowCount; ++row) {
		for (let column = 0; column < rowCount - row; ++column) {
			const x = (column - (rowCount - row) * 0.5) * 0.9 + 0.45;
			const y = -0.4 - row * 0.9;
			const bodyId = createDynamicBody(world, x, y, 0);
			world.createShape(bodyId, shapeDefinition, E.Polygon2D.makeBox(0.4, 0.4));
		}
	}

	// 튀는 공.
	const ballDefinition = new E.ShapeDefinition2D();
	ballDefinition.restitution = 0.4;
	ballDefinition.friction = 0.3;
	for (let index = 0; index < 5; ++index) {
		const bodyId = createDynamicBody(world, 6 + index * 0.7, -3 - index * 1.3, 0);
		world.createShape(bodyId, ballDefinition, E.Circle2D.create(Vector2.zero(), 0.3));
	}

	// 캡슐과 둥근 육각형.
	for (let index = 0; index < 3; ++index) {
		const bodyId = createDynamicBody(world, -6 + index * 1.5, -2 - index, 0.2 * index);
		world.createShape(bodyId, shapeDefinition, E.Capsule2D.create(Vector2.create(-0.5, 0), Vector2.create(0.5, 0), 0.2));
	}
	const hexagonPointList = [];
	for (let index = 0; index < 6; ++index) {
		const rotation = E.PhysicsMath2D.computeRotation(index * System.Math.PI / 3);
		hexagonPointList.push(Vector2.create(0.5 * rotation.cosine, 0.5 * rotation.sine));
	}
	const hexagon = E.Polygon2D.makePolygon(hexagonPointList, 0.05);
	const hexagonId = createDynamicBody(world, -9, -4, 0.1);
	world.createShape(hexagonId, shapeDefinition, hexagon);

	// 경첩 사슬.
	const anchorId = world.createBody(new E.BodyDefinition2D());
	let previousId = anchorId;
	for (let index = 0; index < 6; ++index) {
		const linkId = createDynamicBody(world, -14 + index * 0.8 + 0.4, -8, 0);
		world.createShape(linkId, shapeDefinition, E.Capsule2D.create(Vector2.create(-0.4, 0), Vector2.create(0.4, 0), 0.1));
		const jointDefinition = new E.HingeJointDefinition2D();
		jointDefinition.bodyIdA = previousId;
		jointDefinition.bodyIdB = linkId;
		jointDefinition.localAnchorA = previousId === anchorId ? Vector2.create(-14, -8) : Vector2.create(0.4, 0);
		jointDefinition.localAnchorB = Vector2.create(-0.4, 0);
		if (index === 0) {
			jointDefinition.enableLimit = true;
			jointDefinition.lowerAngle = -0.5;
			jointDefinition.upperAngle = 1.2;
		}
		world.createHingeJoint(jointDefinition);
		previousId = linkId;
	}

	// 수레.
	const chassisId = createDynamicBody(world, 16, -1.2, 0);
	world.createShape(chassisId, shapeDefinition, E.Polygon2D.makeBox(1, 0.25));
	for (let index = 0; index < 2; ++index) {
		const offsetX = index === 0 ? -0.7 : 0.7;
		const wheelId = createDynamicBody(world, 16 + offsetX, -0.5, 0);
		world.createShape(wheelId, shapeDefinition, E.Circle2D.create(Vector2.zero(), 0.35));
		const wheelDefinition = new E.WheelJointDefinition2D();
		wheelDefinition.bodyIdA = chassisId;
		wheelDefinition.bodyIdB = wheelId;
		wheelDefinition.localAnchorA = Vector2.create(offsetX, 0.7);
		wheelDefinition.hertz = 5;
		wheelDefinition.dampingRatio = 0.7;
		wheelDefinition.enableMotor = true;
		wheelDefinition.motorSpeed = -4;
		wheelDefinition.maxMotorTorque = 10;
		wheelDefinition.enableLimit = true;
		wheelDefinition.lowerTranslation = -0.3;
		wheelDefinition.upperTranslation = 0.3;
		world.createWheelJoint(wheelDefinition);
	}

	// 거리 용수철과 고정 이음매.
	const bobId = createDynamicBody(world, -18, -6, 0);
	world.createShape(bobId, shapeDefinition, E.Circle2D.create(Vector2.zero(), 0.25));
	const distanceDefinition = new E.DistanceJointDefinition2D();
	distanceDefinition.bodyIdA = anchorId;
	distanceDefinition.bodyIdB = bobId;
	distanceDefinition.localAnchorA = Vector2.create(-18, -9);
	distanceDefinition.length = 2;
	distanceDefinition.enableSpring = true;
	distanceDefinition.hertz = 2;
	distanceDefinition.dampingRatio = 0.2;
	distanceDefinition.enableLimit = true;
	distanceDefinition.minLength = 1;
	distanceDefinition.maxLength = 3;
	world.createDistanceJoint(distanceDefinition);
	const ropeBobId = createDynamicBody(world, -20, -7, 0);
	world.createShape(ropeBobId, shapeDefinition, E.Polygon2D.makeBox(0.2, 0.2));
	const ropeDefinition = new E.DistanceJointDefinition2D();
	ropeDefinition.bodyIdA = anchorId;
	ropeDefinition.bodyIdB = ropeBobId;
	ropeDefinition.localAnchorA = Vector2.create(-21, -9);
	ropeDefinition.length = 2.5;
	world.createDistanceJoint(ropeDefinition);
	const weldAId = createDynamicBody(world, 3, -6, 0);
	world.createShape(weldAId, shapeDefinition, E.Polygon2D.makeBox(0.5, 0.2));
	const weldBId = createDynamicBody(world, 4, -6, 0);
	world.createShape(weldBId, shapeDefinition, E.Polygon2D.makeBox(0.5, 0.2));
	const weldDefinition = new E.WeldJointDefinition2D();
	weldDefinition.bodyIdA = weldAId;
	weldDefinition.bodyIdB = weldBId;
	weldDefinition.localAnchorA = Vector2.create(0.5, 0);
	weldDefinition.localAnchorB = Vector2.create(-0.5, 0);
	weldDefinition.angularHertz = 3;
	weldDefinition.angularDampingRatio = 0.5;
	world.createWeldJoint(weldDefinition);

	// 센서와 운동학 발판.
	const sensorBodyId = world.createBody(new E.BodyDefinition2D());
	const sensorDefinition = new E.ShapeDefinition2D();
	sensorDefinition.isSensor = true;
	world.createShape(sensorBodyId, sensorDefinition, E.Polygon2D.makeOffsetBox(2, 1, Vector2.create(7.5, -1.5), 0));
	const platformDefinition = new E.BodyDefinition2D();
	platformDefinition.type = E.BodyType2D.kinematic;
	platformDefinition.position = Vector2.create(-3, -5);
	platformDefinition.linearVelocity = Vector2.create(1, 0);
	const platformId = world.createBody(platformDefinition);
	world.createShape(platformId, shapeDefinition, E.Polygon2D.makeBox(1.5, 0.2));
	const riderId = createDynamicBody(world, -3, -5.6, 0);
	world.createShape(riderId, shapeDefinition, E.Polygon2D.makeBox(0.3, 0.3));

	// 걸음.
	const queryFilter = new E.QueryFilter2D();
	for (let stepIndex = 0; stepIndex < 600; ++stepIndex) {
		if (stepIndex === 30) {
			const body = world.getBody(riderId);
			body.applyLinearImpulse(Vector2.create(0.5, -1), body.getWorldPoint(Vector2.create(0.1, 0)), true);
		}
		if (stepIndex % 120 === 60) {
			const platform = world.getBody(platformId);
			const velocity = platform.getLinearVelocity();
			platform.setLinearVelocity(Vector2.create(-velocity.x, 0));
		}
		if (stepIndex === 200) {
			const body = world.getBody(bobId);
			body.setTransform(Vector2.create(-17, -7), 0.5);
		}
		world.step(1 / 60, 4);
		const beginCount = world.getContactBeginEvents().length;
		const endCount = world.getContactEndEvents().length;
		const sensorBeginCount = world.getSensorBeginEvents().length;
		const sensorEndCount = world.getSensorEndEvents().length;
		if (beginCount + endCount + sensorBeginCount + sensorEndCount > 0) {
			lineList.push("step " + stepIndex + " events " + beginCount + " " + endCount + " " + sensorBeginCount + " " + sensorEndCount);
		}
		if (stepIndex % 100 === 99) {
			const hit = world.castRayClosest(Vector2.create(-30, -0.2), Vector2.create(60, 0), queryFilter);
			if (hit === null) {
				lineList.push("step " + stepIndex + " ray none");
			}
			else {
				lineList.push("step " + stepIndex + " ray " + hit.shapeId.getIndex() + " " + toBits(hit.fraction) + " " + toBits(hit.point.x) + " " + toBits(hit.normal.x) + " " + toBits(hit.normal.y));
			}
			lineList.push("step " + stepIndex + " awake " + world.getAwakeBodyCount() + " contacts " + world.getContactCount());
			// 질의: 모든 광선 맞음(돌려준 값 1 로 끝까지), 상자, 점, 모양 겹침. (부른 차례대로 모양 번호)
			const rayHitList = [];
			world.castRay(Vector2.create(-8, -3), Vector2.create(20, 2.5), queryFilter, (shapeId, point, normal, fraction) => {
				rayHitList.push(shapeId.getIndex() + ":" + toBits(fraction) + ":" + toBits(point.y) + ":" + toBits(normal.x));
				return 1;
			});
			lineList.push("step " + stepIndex + " rays " + rayHitList.join(" "));
			const aabbList = [];
			world.overlapAabb(E.AABB2D.create(-3, -4, 3, 0.5), queryFilter, (shapeId) => {
				aabbList.push(shapeId.getIndex());
				return true;
			});
			lineList.push("step " + stepIndex + " aabb " + aabbList.join(" "));
			const pointList = [];
			world.overlapPoint(Vector2.create(0.2, -0.5), queryFilter, (shapeId) => {
				pointList.push(shapeId.getIndex());
				return true;
			});
			lineList.push("step " + stepIndex + " point " + pointList.join(" "));
			const shapeList = [];
			world.overlapShape(E.Circle2D.create(Vector2.zero(), 1.2), Vector2.create(-1, -1.5), 0.3, queryFilter, (shapeId) => {
				shapeList.push(shapeId.getIndex());
				return shapeList.length < 4;
			});
			lineList.push("step " + stepIndex + " shape " + shapeList.join(" "));
		}
	}
	for (const bodyId of world.getBodyIds()) {
		const body = world.getBody(bodyId);
		const position = body.getPosition();
		const rotation = body.getRotation();
		const velocity = body.getLinearVelocity();
		const angularVelocity = body.getAngularVelocity();
		lineList.push("body " + bodyId.getIndex() + " " + toBits(position.x) + " " + toBits(position.y) + " " + toBits(rotation.cosine) + " " + toBits(rotation.sine) + " " + toBits(velocity.x) + " " + toBits(velocity.y) + " " + toBits(angularVelocity) + " " + (body.isAwake() ? 1 : 0));
	}
	const tree = world.getBroadPhaseTree();
	lineList.push("tree " + tree.getProxyCount() + " " + tree.getHeight() + " " + toBits(tree.getAreaRatio()));
	runRollingScene(lineList);
	runFeatureScene(lineList);
	runCharacterScene(lineList);
	runBrokenScene(lineList);
	runDriveScene(lineList);
	runSwitchScene(lineList);
	runLockScene(lineList);
	return lineList.join("\n") + "\n";
}

//==============================================================================
// 구름 저항 장면. (저항이 다른 원, 캡슐, 둥근 다각형이 평지, 비탈, 저항이 있는 사슬을 구른다)
//==============================================================================
function runRollingScene(lineList) {
	const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
	const groundId = world.createBody(new E.BodyDefinition2D());
	world.createShape(groundId, new E.ShapeDefinition2D(), E.Segment2D.create(Vector2.create(-60, 0), Vector2.create(20, 0)));
	world.createShape(groundId, new E.ShapeDefinition2D(), E.Segment2D.create(Vector2.create(20, 0), Vector2.create(60, 8)));
	const chainDefinition = new E.ChainDefinition2D();
	chainDefinition.rollingResistance = 0.05;
	for (let index = 0; index <= 20; ++index) {
		chainDefinition.points.push(Vector2.create(index * 3 - 30, 30 + 0.2 * ((index * 3) % 5)));
	}
	world.createChain(groundId, chainDefinition);
	const bodyIdList = [];
	for (let index = 0; index < 24; ++index) {
		const shapeDefinition = new E.ShapeDefinition2D();
		shapeDefinition.rollingResistance = [0, 0.02, 0.08, 0.3][index % 4];
		const radius = 0.25 + 0.05 * (index % 3);
		const x = [-50, 22, -26][index % 3] + 1.7 * index;
		const bodyDefinition = new E.BodyDefinition2D();
		bodyDefinition.type = E.BodyType2D.dynamic;
		bodyDefinition.position = Vector2.create(x, index % 3 === 1 ? (x - 20) * 0.2 - 0.5 : (index % 3 === 0 ? -radius : 29.2));
		bodyDefinition.linearVelocity = Vector2.create(3 - 0.4 * (index % 6), 0);
		bodyDefinition.angularVelocity = 4 - index % 5;
		const bodyId = world.createBody(bodyDefinition);
		let geometry = E.Circle2D.create(Vector2.create(0, 0.02 * (index % 2)), radius);
		if (index % 5 === 2) {
			geometry = E.Capsule2D.create(Vector2.create(-0.2, 0), Vector2.create(0.2, 0), radius);
		}
		else if (index % 5 === 4) {
			geometry = E.Polygon2D.makeRoundedBox(0.2, 0.2, 0.1);
		}
		world.createShape(bodyId, shapeDefinition, geometry);
		bodyIdList.push(bodyId);
	}
	for (let stepIndex = 0; stepIndex < 400; ++stepIndex) {
		world.step(1 / 60, 4);
		if (stepIndex === 150) {
			world.getShape(world.getBody(bodyIdList[1]).getShapeIds()[0]).setRollingResistance(0.5);
		}
		if (stepIndex % 100 !== 99) {
			continue;
		}
		for (const bodyId of bodyIdList) {
			const body = world.getBody(bodyId);
			const position = body.getPosition();
			const rotation = body.getRotation();
			const velocity = body.getLinearVelocity();
			lineList.push("roll " + stepIndex + " " + bodyId.getIndex() + " " + toBits(position.x) + " " + toBits(position.y) + " " + toBits(rotation.cosine) + " " + toBits(rotation.sine) + " " + toBits(velocity.x) + " " + toBits(velocity.y) + " " + toBits(body.getAngularVelocity()) + " " + (body.isAwake() ? 1 : 0));
		}
	}
}

//==============================================================================
// 몸의 상태 한 줄.
//==============================================================================
function describeBody(world, bodyId) {
	const body = world.getBody(bodyId);
	const position = body.getPosition();
	const rotation = body.getRotation();
	const velocity = body.getLinearVelocity();
	return [position.x, position.y, rotation.cosine, rotation.sine, velocity.x, velocity.y, body.getAngularVelocity()].map(toBits).join(" ") + " " + (body.isAwake() ? 1 : 0);
}

//==============================================================================
// 모양 하나를 단 몸 만들기.
//==============================================================================
function createSimpleBody(world, type, x, y, shapeDefinition, geometry) {
	const bodyDefinition = new E.BodyDefinition2D();
	bodyDefinition.type = type;
	bodyDefinition.position = Vector2.create(x, y);
	const bodyId = world.createBody(bodyDefinition);
	world.createShape(bodyId, shapeDefinition, geometry);
	return bodyId;
}

//==============================================================================
// 기능 장면. (미닫이와 용수철 목표, 한쪽만 막는 발판과 사슬, 벨트, 총알, 세게 부딪힌 사건, 축 잠금, 사슬 이음매, 모양 쓸기와 가장 가까운 점)
//==============================================================================
function runFeatureScene(lineList) {
	const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
	const plain = new E.ShapeDefinition2D();
	const groundId = world.createBody(new E.BodyDefinition2D());
	world.createShape(groundId, plain, E.Segment2D.create(Vector2.create(-60, 0), Vector2.create(0, 0)));
	const chainDefinition = new E.ChainDefinition2D();
	chainDefinition.friction = 0.1;
	for (let index = 0; index <= 60; ++index) {
		chainDefinition.points.push(Vector2.create(index, index < 30 ? 0 : 0.3 * E.PhysicsMath2D.computeRotation(index * 0.7).sine));
	}
	world.createChain(groundId, chainDefinition);
	const roofDefinition = new E.ChainDefinition2D();
	roofDefinition.isOneSided = true;
	roofDefinition.surfaceSpeed = 0.5;
	roofDefinition.points = [Vector2.create(5, -6), Vector2.create(8, -6.2), Vector2.create(11, -6), Vector2.create(14, -6)];
	world.createChain(groundId, roofDefinition);
	const roomDefinition = new E.ChainDefinition2D();
	roomDefinition.isLoop = true;
	roomDefinition.points = [Vector2.create(-60, -20), Vector2.create(-60, -30), Vector2.create(-60, -30), Vector2.create(-50, -30), Vector2.create(-50, -20)];
	world.createChain(groundId, roomDefinition);
	const oneWayDefinition = new E.ShapeDefinition2D();
	oneWayDefinition.isOneWay = true;
	world.createShape(groundId, oneWayDefinition, E.Polygon2D.makeOffsetBox(6, 0.1, Vector2.create(-10, -2), 0));
	const beltDefinition = new E.ShapeDefinition2D();
	beltDefinition.surfaceSpeed = 3;
	const beltId = createSimpleBody(world, E.BodyType2D.static, -30, -1, beltDefinition, E.Polygon2D.makeRoundedBox(4, 0.2, 0.1));

	const bodyIdList = [];
	const hitDefinition = new E.ShapeDefinition2D();
	hitDefinition.enableHitEvents = true;
	hitDefinition.restitution = 0.2;
	const geometryAt = (index) => [E.Polygon2D.makeBox(0.3, 0.2), E.Circle2D.create(Vector2.create(0.02, 0), 0.25), E.Capsule2D.create(Vector2.create(-0.2, 0), Vector2.create(0.2, 0.05), 0.2), E.Polygon2D.makeRoundedBox(0.2, 0.2, 0.05)][index % 4];
	for (let index = 0; index < 32; ++index) {
		const x = [-15 + 0.3 * index, -33 + 0.2 * index, 2 + 0.4 * index, 5.5 + 0.25 * index][index % 4];
		const bodyId = createSimpleBody(world, E.BodyType2D.dynamic, x, [-0.5, -3, -1, -5][index % 4] - 0.1 * index, hitDefinition, geometryAt(Math.floor(index / 4)));
		const body = world.getBody(bodyId);
		body.setLinearVelocity(Vector2.create([0.5, 0, 6, 0][index % 4], [-9, 0, 0, -6][index % 4]));
		body.setAngularVelocity(0.3 * (index % 5) - 0.6);
		body.setMotionLocks(index % 11 === 5 ? E.MotionLock2D.rotation : (index % 11 === 9 ? E.MotionLock2D.positionX : 0));
		bodyIdList.push(bodyId);
	}
	for (let index = 0; index < 6; ++index) {
		const bulletDefinition = new E.BodyDefinition2D();
		bulletDefinition.type = E.BodyType2D.dynamic;
		bulletDefinition.position = Vector2.create(-55, -25 + 0.5 * index);
		bulletDefinition.linearVelocity = Vector2.create(280 - 30 * index, 90 * index - 200);
		bulletDefinition.angularVelocity = 7 * index;
		bulletDefinition.isBullet = index % 2 === 0;
		bulletDefinition.gravityScale = 0;
		const bulletId = world.createBody(bulletDefinition);
		world.createShape(bulletId, hitDefinition, geometryAt(index));
		bodyIdList.push(bulletId);
	}

	// 이음매.
	const sliderId = createSimpleBody(world, E.BodyType2D.dynamic, 40, -10, plain, E.Polygon2D.makeBox(0.5, 0.5));
	const sliderDefinition = new E.SliderJointDefinition2D();
	sliderDefinition.bodyIdA = groundId;
	sliderDefinition.bodyIdB = sliderId;
	sliderDefinition.setWorldFrame(world, Vector2.create(40, -10), Vector2.create(1, -0.5));
	sliderDefinition.enableMotor = true;
	sliderDefinition.motorSpeed = 2;
	sliderDefinition.maxMotorForce = 60;
	sliderDefinition.enableLimit = true;
	sliderDefinition.lowerTranslation = -1;
	sliderDefinition.upperTranslation = 3;
	const sliderJointId = world.createSliderJoint(sliderDefinition);
	const swingId = createSimpleBody(world, E.BodyType2D.dynamic, 41, -11, plain, E.Capsule2D.create(Vector2.create(-0.5, 0), Vector2.create(0.5, 0), 0.1));
	const swingDefinition = new E.HingeJointDefinition2D();
	swingDefinition.bodyIdA = sliderId;
	swingDefinition.bodyIdB = swingId;
	swingDefinition.setWorldFrame(world, Vector2.create(40.5, -11));
	swingDefinition.enableSpring = true;
	swingDefinition.hertz = 2;
	swingDefinition.dampingRatio = 0.3;
	swingDefinition.targetAngle = -0.8;
	const swingJointId = world.createHingeJoint(swingDefinition);
	const springId = createSimpleBody(world, E.BodyType2D.dynamic, 45, -10, plain, E.Circle2D.create(Vector2.zero(), 0.4));
	const springDefinition = new E.SliderJointDefinition2D();
	springDefinition.bodyIdA = groundId;
	springDefinition.bodyIdB = springId;
	springDefinition.setWorldFrame(world, Vector2.create(45, -10), Vector2.create(0, 1));
	springDefinition.enableSpring = true;
	springDefinition.hertz = 1.5;
	springDefinition.dampingRatio = 0.1;
	springDefinition.targetTranslation = -1;
	const springJointId = world.createSliderJoint(springDefinition);
	bodyIdList.push(sliderId, swingId, springId);

	const queryFilter = new E.QueryFilter2D();
	for (let stepIndex = 0; stepIndex < 360; ++stepIndex) {
		if (stepIndex === 120) {
			world.getJoint(sliderJointId).setMotorSpeed(-3);
			world.getJoint(swingJointId).setSpringTarget(0.9);
			world.getJoint(springJointId).setLimits(-0.5, 0.5);
			world.getJoint(springJointId).setLimitEnabled(true);
			world.getShape(world.getBody(beltId).getShapeIds()[0]).setSurfaceSpeed(-2);
		}
		if (stepIndex === 200) {
			world.destroyBody(bodyIdList[0]);
			world.destroyBody(beltId);
			bodyIdList.splice(0, 1);
		}
		world.step(1 / 60, 4);
		const hitText = world.getContactHitEvents().map((event) => " " + event.shapeIdA.getIndex() + "-" + event.shapeIdB.getIndex() + ":" + toBits(event.approachSpeed) + ":" + toBits(event.impulse) + ":" + toBits(event.point.x)).join("");
		const eventCount = world.getContactBeginEvents().length + world.getContactEndEvents().length;
		if (eventCount > 0 || hitText !== "") {
			lineList.push("feature " + stepIndex + " events " + world.getContactBeginEvents().length + " " + world.getContactEndEvents().length + hitText);
		}
		if (stepIndex % 40 !== 39) {
			continue;
		}
		lineList.push("feature " + stepIndex + " joints " + [world.getJointTranslation(sliderJointId), world.getJointAngle(swingJointId), world.getJointTranslation(springJointId), world.getJoint(sliderJointId).getMotorTorque(240)].map(toBits).join(" "));
		for (const bodyId of bodyIdList) {
			lineList.push("feature " + stepIndex + " body " + bodyId.getIndex() + " " + describeBody(world, bodyId));
		}
		for (let index = 0; index < 4; ++index) {
			const origin = Vector2.create(-20 + 7 * index, -4 + 0.3 * index);
			const describeHit = (hit) => hit.shapeId.getIndex() + ":" + [hit.fraction, hit.point.x, hit.point.y, hit.normal.x, hit.normal.y].map(toBits).join(":");
			const castList = world.castShapeAll(geometryAt(index), origin, 0.4 * index, Vector2.create(12, 3.5), queryFilter);
			lineList.push("feature " + stepIndex + " casts " + castList.map(describeHit).join(" "));
			const castResult = world.castShapeClosest(geometryAt(index + 1), origin, 0.2, Vector2.create(0.5, 6), queryFilter);
			lineList.push("feature " + stepIndex + " cast " + (castResult === null ? "none" : describeHit(castResult)));
			const rayList = world.castRayAll(origin, Vector2.create(9, 3.8), queryFilter);
			lineList.push("feature " + stepIndex + " rays " + rayList.map(describeHit).join(" "));
			const closest = world.findClosestPoint(origin, 5, queryFilter);
			lineList.push("feature " + stepIndex + " closest " + (closest === null ? "none" : closest.shapeId.getIndex() + ":" + [closest.distance, closest.point.x, closest.point.y].map(toBits).join(":")));
			const overlapList = [];
			world.overlapShape(E.Polygon2D.makeBox(3, 1), Vector2.create(origin.x, -1), 0.1 * index, queryFilter, (shapeId) => {
				overlapList.push(shapeId.getIndex());
				return true;
			});
			lineList.push("feature " + stepIndex + " overlap " + overlapList.join(" "));
		}
	}
}

//==============================================================================
// 캐릭터 장면. (사슬 땅, 계단, 비탈, 천장, 한쪽만 막는 발판, 움직이고 도는 발판, 벨트, 동적 상자)
//==============================================================================
function runCharacterScene(lineList) {
	const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
	const plain = new E.ShapeDefinition2D();
	const groundId = world.createBody(new E.BodyDefinition2D());
	const chainDefinition = new E.ChainDefinition2D();
	for (let index = 0; index <= 40; ++index) {
		chainDefinition.points.push(Vector2.create(index - 20, 0.2 * E.PhysicsMath2D.computeRotation(index).sine));
	}
	world.createChain(groundId, chainDefinition);
	for (let index = 0; index < 5; ++index) {
		world.createShape(groundId, plain, E.Polygon2D.makeOffsetBox(3, 0.25, Vector2.create(6 + index * 0.6, -0.2 - 0.25 * index), 0));
	}
	world.createShape(groundId, plain, E.Polygon2D.makeOffsetBox(4, 0.3, Vector2.create(-14, -1), 0.6));
	world.createShape(groundId, plain, E.Polygon2D.makeOffsetBox(3, 0.3, Vector2.create(0, -4), 0));
	const oneWayDefinition = new E.ShapeDefinition2D();
	oneWayDefinition.isOneWay = true;
	world.createShape(groundId, oneWayDefinition, E.Polygon2D.makeOffsetBox(2, 0.1, Vector2.create(-6, -1.6), 0));
	const beltDefinition = new E.ShapeDefinition2D();
	beltDefinition.surfaceSpeed = 1.5;
	world.createShape(groundId, beltDefinition, E.Polygon2D.makeOffsetBox(2, 0.2, Vector2.create(-2, -0.2), 0));
	const platformId = createSimpleBody(world, E.BodyType2D.kinematic, 14, -1, plain, E.Polygon2D.makeBox(2, 0.2));
	world.getBody(platformId).setLinearVelocity(Vector2.create(0.3, -0.4));
	world.getBody(platformId).setAngularVelocity(0.15);
	createSimpleBody(world, E.BodyType2D.dynamic, 3, -2, plain, E.Polygon2D.makeBox(0.4, 0.4));

	const walkerList = [];
	for (let index = 0; index < 8; ++index) {
		const controller = new E.CharacterController2D(0.3 + 0.02 * index, 1.4);
		controller.setFootPosition(Vector2.create([-12, -7, -5, -1, 2, 5, 13, 14.5][index], -3));
		walkerList.push({ controller, fallSpeed: 0 });
	}
	for (let stepIndex = 0; stepIndex < 300; ++stepIndex) {
		world.step(1 / 60, 4);
		walkerList.forEach((walker, index) => {
			const { controller } = walker;
			controller.followGround(world, 1 / 60);
			walker.fallSpeed = controller.isGrounded() ? 0 : walker.fallSpeed + 10 / 60;
			if (stepIndex % 70 === 10 + index && controller.isGrounded()) {
				walker.fallSpeed = -7;
			}
			controller.setOneWayIgnored(stepIndex > 200 && stepIndex < 210);
			const speed = index >= 6 ? 0 : (Math.floor((stepIndex + index * 20) / 90) % 2 === 0 ? 2.5 : -3);
			controller.moveBy(world, Vector2.create(speed / 60, walker.fallSpeed / 60));
			if ((controller.getCollisions() & E.CharacterCollision2D.above) !== 0) {
				walker.fallSpeed = 0;
			}
			if (stepIndex % 10 === 9) {
				const position = controller.getPosition();
				const normal = controller.getGroundNormal();
				const velocity = controller.getGroundVelocity(world);
				lineList.push("walker " + stepIndex + " " + index + " " + [position.x, position.y, normal.x, normal.y, velocity.x, velocity.y].map(toBits).join(" ") + " " + controller.getCollisions() + " " + controller.getHits().map((hit) => hit.shapeId.getIndex()).join(","));
			}
		});
	}
}

//==============================================================================
// 깨진 값 장면. (NaN, 무한, 아주 큰 값을 넣어도 두 엔진이 같은 것을 받고 같은 것을 버리는지)
//==============================================================================
function runBrokenScene(lineList) {
	const queryFilter = new E.QueryFilter2D();
	for (const value of [System.Number.NaN, System.Number.POSITIVE_INFINITY, System.Number.NEGATIVE_INFINITY, 1e300]) {
		const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
		const groundId = world.createBody(new E.BodyDefinition2D());
		const plain = new E.ShapeDefinition2D();
		world.createShape(groundId, plain, E.Polygon2D.makeOffsetBox(20, 0.5, Vector2.create(0, 0.5), 0));
		const bodyIdList = [];
		for (let index = 0; index < 5; ++index) {
			bodyIdList.push(createSimpleBody(world, E.BodyType2D.dynamic, index * 2 - 4, -1, plain, E.Polygon2D.makeBox(0.5, 0.5)));
		}
		const brokenDefinition = new E.BodyDefinition2D();
		brokenDefinition.type = E.BodyType2D.dynamic;
		brokenDefinition.position = Vector2.create(value, 1);
		brokenDefinition.angle = value;
		brokenDefinition.linearVelocity = Vector2.create(0, value);
		brokenDefinition.angularVelocity = value;
		brokenDefinition.linearDamping = value;
		brokenDefinition.gravityScale = value;
		const brokenId = world.createBody(brokenDefinition);
		const brokenShapeDefinition = new E.ShapeDefinition2D();
		brokenShapeDefinition.density = value;
		brokenShapeDefinition.friction = value;
		brokenShapeDefinition.surfaceSpeed = value;
		brokenShapeDefinition.isOneWay = true;
		brokenShapeDefinition.oneWayDirection = Vector2.create(value, 0);
		const geometryList = [
			E.Circle2D.create(Vector2.zero(), value),
			E.Circle2D.create(Vector2.create(value, 0), 1),
			E.Capsule2D.create(Vector2.create(0, value), Vector2.create(0, 1), 0.5),
			E.Polygon2D.makeBox(value, 1),
			E.Polygon2D.makeRoundedBox(1, 1, value),
			E.Polygon2D.makeOffsetBox(1, 1, Vector2.zero(), value),
			E.Segment2D.create(Vector2.zero(), Vector2.create(0, value)),
			E.Polygon2D.makePolygon([Vector2.zero(), Vector2.create(value, 0), Vector2.create(0, 1)], 0),
			E.Circle2D.create(Vector2.zero(), 0),
			E.Capsule2D.create(Vector2.zero(), Vector2.zero(), 0.5),
		];
		lineList.push("broken shapes " + geometryList.map((geometry) => geometry === null ? "-" : world.createShape(brokenId, brokenShapeDefinition, geometry) === null ? 0 : 1).join(" "));
		const chainDefinition = new E.ChainDefinition2D();
		chainDefinition.points = [Vector2.zero(), Vector2.create(value, 0), Vector2.create(3, 0)];
		lineList.push("broken chain " + world.createChain(groundId, chainDefinition).length);
		const [first, second, third, fourth] = bodyIdList.map((bodyId) => world.getBody(bodyId));
		first.setLinearVelocity(Vector2.create(value, 0));
		first.setAngularVelocity(value);
		second.applyForce(Vector2.create(0, value), Vector2.create(1, 1), true);
		second.applyLinearImpulse(Vector2.create(0, 1), Vector2.create(value, 1), true);
		second.applyTorque(value, true);
		third.setTransform(Vector2.create(0, value), 0);
		third.setTransform(Vector2.create(0, -3), value);
		third.setTargetTransform(Vector2.create(0, value), 0, 1 / 60);
		fourth.setGravityScale(value);
		fourth.setLinearDamping(value);
		const shape = world.getShape(fourth.getShapeIds()[0]);
		shape.setFriction(value);
		shape.setRestitution(value);
		shape.setRollingResistance(value);
		shape.setSurfaceSpeed(value);
		const jointDefinition = new E.HingeJointDefinition2D();
		jointDefinition.bodyIdA = bodyIdList[3];
		jointDefinition.bodyIdB = bodyIdList[4];
		jointDefinition.localAnchorA = Vector2.create(1, 0);
		jointDefinition.localAnchorB = Vector2.create(value, 0);
		const brokenJointId = world.createHingeJoint(jointDefinition);
		jointDefinition.localAnchorB = Vector2.create(-1, 0);
		jointDefinition.motorSpeed = value;
		jointDefinition.enableMotor = true;
		jointDefinition.maxMotorTorque = 5;
		jointDefinition.enableLimit = true;
		jointDefinition.lowerAngle = -1;
		jointDefinition.upperAngle = value;
		const jointId = world.createHingeJoint(jointDefinition);
		world.getJoint(jointId).setMotorSpeed(value);
		world.getJoint(jointId).setSpringTarget(value);
		const sliderDefinition = new E.SliderJointDefinition2D();
		sliderDefinition.bodyIdA = bodyIdList[3];
		sliderDefinition.bodyIdB = bodyIdList[4];
		sliderDefinition.localAxisA = Vector2.create(value, 0);
		lineList.push("broken joints " + (brokenJointId === null ? 0 : 1) + " " + (jointId === null ? 0 : 1) + " " + (world.createSliderJoint(sliderDefinition) === null ? 0 : 1));
		world.setGravity(Vector2.create(0, value));
		const controller = new E.CharacterController2D(value, value);
		controller.setSkinWidth(value);
		controller.setStepHeight(value);
		controller.setSlopeLimit(value);
		controller.setGroundSnapDistance(value);
		controller.setUpDirection(Vector2.create(0, value));
		controller.setFootPosition(Vector2.create(6, -0.1));
		controller.setFootPosition(Vector2.create(value, -0.1));
		for (let stepIndex = 0; stepIndex < 90; ++stepIndex) {
			world.step(stepIndex === 10 ? value : 1 / 60, stepIndex === 20 ? value : 4);
			controller.moveBy(world, Vector2.create(stepIndex === 30 ? value : 0.01, 0.05));
		}
		const isRayNone = world.castRayClosest(Vector2.create(value, 0), Vector2.create(1, 0), queryFilter) === null;
		const isCastNone = world.castShapeClosest(E.Circle2D.create(Vector2.zero(), 1), Vector2.zero(), value, Vector2.create(1, 0), queryFilter) === null;
		const isClosestNone = world.findClosestPoint(Vector2.create(value, 0), 1, queryFilter) === null;
		lineList.push("broken queries " + [isRayNone, isCastNone, isClosestNone].map((isNone) => isNone ? 1 : 0).join(" "));
		const position = controller.getPosition();
		lineList.push("broken walker " + toBits(position.x) + " " + toBits(position.y));
		for (const bodyId of [...bodyIdList, brokenId]) {
			lineList.push("broken body " + bodyId.getIndex() + " " + describeBody(world, bodyId));
		}
	}
}

//==============================================================================
// 끄는 이음매 장면. (모터 이음매의 마찰, 도는 발판, 용수철, 두 동적 몸, 마우스 이음매로 상자 더미 헤집기, 깨진 값)
//==============================================================================
function runDriveScene(lineList) {
	const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
	const plain = new E.ShapeDefinition2D();
	const groundId = world.createBody(new E.BodyDefinition2D());
	world.createShape(groundId, plain, E.Polygon2D.makeOffsetBox(40, 0.5, Vector2.create(0, 0.5), 0));
	const bodyIdList = [];

	// 도는 발판과 그 위의 몸. (중력 없는 몸)
	const turntableId = createSimpleBody(world, E.BodyType2D.kinematic, -20, -10, plain, E.Circle2D.create(Vector2.zero(), 3));
	world.getBody(turntableId).setAngularVelocity(0.8);
	const riderId = createSimpleBody(world, E.BodyType2D.dynamic, -18, -10.5, plain, E.Polygon2D.makeBox(0.3, 0.2));
	world.getBody(riderId).setGravityScale(0);
	const rideDefinition = new E.MotorJointDefinition2D();
	rideDefinition.bodyIdA = turntableId;
	rideDefinition.bodyIdB = riderId;
	rideDefinition.localAnchorB = Vector2.create(0.1, 0.05);
	rideDefinition.maxMotorForce = 1.5;
	rideDefinition.maxMotorTorque = 0.2;
	const rideJointId = world.createMotorJoint(rideDefinition);

	// 용수철로 이은 두 동적 몸.
	const leadId = createSimpleBody(world, E.BodyType2D.dynamic, 10, -6, plain, E.Polygon2D.makeBox(0.6, 0.3));
	const followId = createSimpleBody(world, E.BodyType2D.dynamic, 12, -7, plain, E.Circle2D.create(Vector2.create(0.1, 0), 0.3));
	const followDefinition = new E.MotorJointDefinition2D();
	followDefinition.bodyIdA = leadId;
	followDefinition.bodyIdB = followId;
	followDefinition.setWorldFrame(world, Vector2.create(11.5, -6.5));
	followDefinition.linearHertz = 3;
	followDefinition.linearDampingRatio = 0.4;
	followDefinition.maxSpringForce = 25;
	followDefinition.angularHertz = 2;
	followDefinition.angularDampingRatio = 0.5;
	followDefinition.maxSpringTorque = 3;
	followDefinition.motorSpeed = 0.5;
	followDefinition.maxMotorTorque = 0.1;
	const followJointId = world.createMotorJoint(followDefinition);

	// 상자 더미와 마우스 이음매.
	for (let index = 0; index < 12; ++index) {
		bodyIdList.push(createSimpleBody(world, E.BodyType2D.dynamic, -2 + (index % 4) * 1.05, -0.5 - Math.floor(index / 4) * 1.02, plain, E.Polygon2D.makeBox(0.5, 0.5)));
	}
	const mouseDefinition = new E.MouseJointDefinition2D();
	mouseDefinition.bodyIdA = groundId;
	mouseDefinition.bodyIdB = bodyIdList[5];
	mouseDefinition.setWorldFrame(world, Vector2.create(-0.7, -1.7));
	let mouseJointId = null;

	// 한 축과 돌기가 잠긴 몸.
	const railDefinition = new E.BodyDefinition2D();
	railDefinition.type = E.BodyType2D.dynamic;
	railDefinition.position = Vector2.create(20, -5);
	railDefinition.motionLocks = E.MotionLock2D.positionX | E.MotionLock2D.rotation;
	const railId = world.createBody(railDefinition);
	world.createShape(railId, plain, E.Polygon2D.makeBox(0.4, 0.4));
	const railJointDefinition = new E.MouseJointDefinition2D();
	railJointDefinition.bodyIdA = groundId;
	railJointDefinition.bodyIdB = railId;
	railJointDefinition.target = Vector2.create(23, -8);
	railJointDefinition.hertz = 2;
	railJointDefinition.dampingRatio = 0.3;
	railJointDefinition.maxForce = 40;
	const railJointId = world.createMouseJoint(railJointDefinition);
	bodyIdList.push(turntableId, riderId, leadId, followId, railId);

	for (let stepIndex = 0; stepIndex < 360; ++stepIndex) {
		if (stepIndex === 40) {
			mouseJointId = world.createMouseJoint(mouseDefinition);
		}
		if (stepIndex > 40 && stepIndex < 240) {
			const phase = (stepIndex - 40) / 200;
			world.getJoint(mouseJointId).setTarget(Vector2.create(-0.7 + 6 * phase, -1.7 - 16 * phase * (1 - phase)));
		}
		if (stepIndex === 150) {
			world.getJoint(mouseJointId).setMaxSpringForce(15);
			world.getJoint(rideJointId).setLinearVelocity(Vector2.create(0.5, -0.25));
			world.getJoint(rideJointId).setMotorSpeed(-1);
			world.getJoint(followJointId).setAngularSpring(0, 0);
			world.getJoint(railJointId).setLinearSpring(5, 1);
		}
		if (stepIndex === 240) {
			world.destroyJoint(mouseJointId);
			world.getJoint(rideJointId).setMaxMotorForce(0);
			world.getJoint(followJointId).setMaxSpringTorque(0);
			world.getJoint(followJointId).setLinearSpring(0, 1);
			for (const value of [NaN, Infinity, 1e300]) {
				world.getJoint(railJointId).setTarget(Vector2.create(value, NaN));
				world.getJoint(railJointId).setMaxSpringForce(value);
				world.getJoint(rideJointId).setLinearVelocity(Vector2.create(Infinity, NaN));
			}
		}
		world.step(1 / 60, 4);
		if (stepIndex % 30 !== 29) {
			continue;
		}
		for (const bodyId of bodyIdList) {
			lineList.push("drive " + stepIndex + " body " + bodyId.getIndex() + " " + describeBody(world, bodyId));
		}
		const target = world.getJoint(railJointId).getTarget();
		const velocity = world.getJoint(rideJointId).getLinearVelocity();
		lineList.push("drive " + stepIndex + " joints " + [target.x, target.y, velocity.x, velocity.y, world.getJoint(rideJointId).getMotorTorque(240)].map(toBits).join(" "));
	}
	for (const value of [NaN, Infinity, 1e300]) {
		const brokenDefinition = new E.MotorJointDefinition2D();
		brokenDefinition.bodyIdA = bodyIdList[0];
		brokenDefinition.bodyIdB = bodyIdList[1];
		brokenDefinition.linearVelocity = Vector2.create(value, 1);
		brokenDefinition.maxMotorForce = value;
		brokenDefinition.linearHertz = value;
		brokenDefinition.angularHertz = value;
		brokenDefinition.maxSpringTorque = value;
		const isMotorMade = world.createMotorJoint(brokenDefinition) !== null;
		const brokenMouseDefinition = new E.MouseJointDefinition2D();
		brokenMouseDefinition.bodyIdA = groundId;
		brokenMouseDefinition.bodyIdB = bodyIdList[2];
		brokenMouseDefinition.target = Vector2.create(0, value);
		lineList.push("drive broken " + (isMotorMade ? 1 : 0) + " " + (world.createMouseJoint(brokenMouseDefinition) === null ? 0 : 1));
		for (let stepIndex = 0; stepIndex < 20; ++stepIndex) {
			world.step(1 / 60, 4);
		}
		for (const bodyId of bodyIdList) {
			lineList.push("drive broken body " + bodyId.getIndex() + " " + describeBody(world, bodyId));
		}
	}
}

//==============================================================================
// 축이 잠긴 몸에 건 이음매 장면. (종류마다 잠금 여덟과 닻 넷, 셋에 하나는 A 도 잠긴 동적 몸, 줄이 lock 으로 시작)
//==============================================================================
/**
 * @param { string[] } lineList
 */
function runLockScene(lineList) {
	const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
	const anchorList = [Vector2.create(1, 0), Vector2.create(0, 0.5), Vector2.create(0.3, 0.2), Vector2.create(0, 0)];
	const bodyIdList = [];
	for (let index = 0; index < 224; ++index) {
		const type = ["Distance", "Hinge", "Slider", "Weld", "Wheel", "Motor", "Mouse"][index % 7];
		const center = Vector2.create(index * 20, 0);
		const bodyDefinition = new E.BodyDefinition2D();
		bodyDefinition.position = center;
		if (index % 3 === 2) {
			bodyDefinition.type = E.BodyType2D.dynamic;
			bodyDefinition.motionLocks = (index * 5) % 8;
		}
		const firstId = world.createBody(bodyDefinition);
		world.createShape(firstId, new E.ShapeDefinition2D(), E.Polygon2D.makeBox(0.5, 0.5));
		bodyDefinition.type = E.BodyType2D.dynamic;
		bodyDefinition.motionLocks = System.Math.floor(index / 7) % 8;
		const secondId = world.createBody(bodyDefinition);
		world.createShape(secondId, new E.ShapeDefinition2D(), E.Polygon2D.makeBox(1, 0.5));
		const localAnchor = anchorList[System.Math.floor(index / 56)];
		const anchor = Vector2.create(center.x + localAnchor.x, localAnchor.y);
		const definition = new E[type + "JointDefinition2D"]();
		definition.bodyIdA = firstId;
		definition.bodyIdB = secondId;
		if (type === "Distance") {
			definition.localAnchorA = Vector2.create(1.5, -1);
			definition.localAnchorB = localAnchor;
			definition.length = 1.25;
		}
		else if (type === "Slider" || type === "Wheel") {
			definition.setWorldFrame(world, anchor, Vector2.create(0.6, 0.8));
		}
		else {
			definition.setWorldFrame(world, anchor);
		}
		if (type === "Motor") {
			definition.localAnchorA = Vector2.create(-1, 1.5);
			definition.linearHertz = 3;
		}
		else if (type === "Mouse") {
			definition.target = Vector2.create(center.x + 2, -1);
		}
		world["create" + type + "Joint"](definition);
		world.getBody(secondId).setAngularVelocity(2);
		bodyIdList.push(firstId, secondId);
	}
	for (let stepIndex = 0; stepIndex < 120; ++stepIndex) {
		world.step(1 / 60, 4);
		if (stepIndex !== 29 && stepIndex !== 119) {
			continue;
		}
		for (const bodyId of bodyIdList) {
			lineList.push("lock " + stepIndex + " " + bodyId.getIndex() + " " + describeBody(world, bodyId));
		}
	}
}

//==============================================================================
// 몸 종류 바꾸기 장면. (떨어지는 발판, 멈춰 세운 상자, 나르는 상자, 중심이 치우친 몸, 이음매로 매단 몸, 센서, 순간 이동과 함께)
//==============================================================================
function runSwitchScene(lineList) {
	const createTypedBody = (world, type, position, geometry) => {
		const bodyDefinition = new E.BodyDefinition2D();
		bodyDefinition.type = type;
		bodyDefinition.position = position;
		const bodyId = world.createBody(bodyDefinition);
		world.createShape(bodyId, new E.ShapeDefinition2D(), geometry);
		return bodyId;
	};
	const { static: fixed, kinematic, dynamic } = E.BodyType2D;
	const world = new E.PhysicsWorld2D(new E.WorldDefinition2D(1));
	createTypedBody(world, fixed, Vector2.create(0, 0), E.Polygon2D.makeOffsetBox(40, 0.5, Vector2.create(0, 0.5), 0));
	const ledgeId = createTypedBody(world, E.BodyType2D.static, Vector2.create(0, -4), E.Polygon2D.makeBox(3, 0.25));
	const bodyIdList = [ledgeId];
	for (let index = 0; index < 9; ++index) {
		bodyIdList.push(createTypedBody(world, dynamic, Vector2.create(-1.1 + (index % 3) * 1.1, -4.75 - Math.floor(index / 3) * 1.01), E.Polygon2D.makeBox(0.5, 0.5)));
	}
	const lopsidedId = createTypedBody(world, E.BodyType2D.dynamic, Vector2.create(8, -9), E.Circle2D.create(Vector2.create(0.4, 0), 0.4));
	world.getBody(lopsidedId).setAngularVelocity(2);
	const hookId = createTypedBody(world, E.BodyType2D.static, Vector2.create(-8, -9), E.Polygon2D.makeBox(0.2, 0.2));
	const hangingId = createTypedBody(world, E.BodyType2D.dynamic, Vector2.create(-6, -9), E.Polygon2D.makeBox(0.4, 0.3));
	const ropeDefinition = new E.DistanceJointDefinition2D();
	ropeDefinition.bodyIdA = hookId;
	ropeDefinition.bodyIdB = hangingId;
	ropeDefinition.length = 2;
	world.createDistanceJoint(ropeDefinition);
	const sensorDefinition = new E.ShapeDefinition2D();
	sensorDefinition.isSensor = true;
	world.createShape(hookId, sensorDefinition, E.Polygon2D.makeBox(3, 3));
	const visitorDefinition = new E.ShapeDefinition2D();
	visitorDefinition.enableSensorEvents = true;
	world.createShape(hangingId, visitorDefinition, E.Polygon2D.makeBox(0.1, 0.6));
	bodyIdList.push(lopsidedId, hookId, hangingId);

	const switchList = [
		[100, ledgeId, dynamic], [130, bodyIdList[3], fixed], [170, bodyIdList[3], kinematic], [210, bodyIdList[3], dynamic],
		[30, lopsidedId, kinematic], [45, lopsidedId, dynamic], [60, hangingId, fixed], [80, hangingId, dynamic], [120, hookId, dynamic], [125, hangingId, kinematic], [160, hangingId, dynamic],
		[220, ledgeId, fixed], [250, ledgeId, kinematic], [290, ledgeId, dynamic],
	];
	for (let stepIndex = 0; stepIndex < 420; ++stepIndex) {
		for (const [switchStep, bodyId, type] of switchList) {
			if (switchStep === stepIndex) {
				world.setBodyType(bodyId, type);
			}
		}
		if (stepIndex === 170) {
			world.getBody(bodyIdList[3]).setLinearVelocity(Vector2.create(0.5, -1));
		}
		if (stepIndex === 250) {
			world.getBody(ledgeId).setAngularVelocity(0.5);
		}
		if (stepIndex === 300) {
			world.getBody(bodyIdList[5]).setTransform(Vector2.create(3, -4), 0.3);
			world.setBodyType(bodyIdList[5], fixed);
		}
		world.step(1 / 60, 4);
		const countList = [world.getContactBeginEvents(), world.getContactEndEvents(), world.getSensorBeginEvents(), world.getSensorEndEvents()].map((eventList) => eventList.length);
		lineList.push("switch " + stepIndex + " " + countList.join(" ") + " " + world.getContactCount() + " " + world.getAwakeBodyCount());
		if (stepIndex % 20 !== 19) {
			continue;
		}
		for (const bodyId of bodyIdList) {
			const body = world.getBody(bodyId);
			lineList.push("switch " + stepIndex + " body " + bodyId.getIndex() + " " + body.getType() + " " + toBits(body.getMass()) + " " + describeBody(world, bodyId));
		}
	}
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
