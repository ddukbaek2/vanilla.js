//==============================================================================
// 3D 물리 두 엔진 견주기. (vanilla.js 와 러스트 vanilla-engine 이 같은 장면에 같은 수를 내는지)
// - 실행: node tools/physics3dcompare.mjs                     장면을 돌려 덤프를 찍는다.
//         node tools/physics3dcompare.mjs --write <파일>       덤프를 파일에 쓴다. (러스트 저장소의 src/physics3d/comparison.txt)
//         node tools/physics3dcompare.mjs --check <파일>       파일과 견준다. 다르면 첫 다른 줄을 찍고 끝 코드 1.
// - 장면: 물결치는 메시 땅과 높이판, 상자 벽, 공과 캡슐과 다면체 비, 합친 몸, 관성이 다른 몸, 센서, 운동학 발판, 총알과 얇은 벽, 축 잠금,
//   이음매 여섯 가지(사슬, 용수철 추, 문, 서랍, 고정, 수레), 걷고 뛰는 캐릭터 넷, 충격과 순간 이동과 없애기.
//   마지막에 구름 저항이 다른 공과 캡슐이 평지, 비탈, 메시를 구르는 작은 장면과, 쓸 수 없는 값(NaN, 무한, 아주 큰 수)을 넣는 장면, 몸 종류를 바꾸는 장면을 더 돌린다.
//   400 걸음(1/60 초, 하위 걸음 4) 동안 걸음마다 사건 수를 적고, 50 걸음마다 질의(광선, 쓸기, 겹침, 가장 가까운 점)와 접점 수를 적고,
//   끝에 다면체 자료와 몸마다 자리, 돌림, 속도, 확인용 선분의 합을 f64 비트(16 진수)로 적는다.
// - 러스트 쪽은 src/physics3d/tests.rs 의 같은 장면이 이 파일과 견준다. (cargo test)
//==============================================================================
import { Quaternion, Vector3 } from "../import.js";
import * as E from "../import.js";
import { PhysicsMath2D } from "../src/base/physicsmath2d.js";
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
// 벡터를 비트 글로.
//==============================================================================
function vectorBits(vector) {
	return toBits(vector.x) + " " + toBits(vector.y) + " " + toBits(vector.z);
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
// 동적 몸 하나 만들기.
//==============================================================================
function createDynamicBody(world, position, rotation, shapeDefinition, geometry) {
	const bodyDefinition = new E.BodyDefinition3D();
	bodyDefinition.type = E.BodyType3D.dynamic;
	bodyDefinition.position = position;
	bodyDefinition.rotation = rotation;
	const bodyId = world.createBody(bodyDefinition);
	world.createShape(bodyId, shapeDefinition, geometry);
	return bodyId;
}

//==============================================================================
// 장면을 돌려 덤프 글을 돌려준다.
//==============================================================================
export function runComparisonScene() {
	const lineList = [];
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
	const shapeDefinition = new E.ShapeDefinition3D();
	const identity = Quaternion.identity();
	const random = createRandom(12345);

	// 물결치는 메시 땅. (32 x 32 칸, 40 미터)
	const positions = [];
	const indices = [];
	for (let row = 0; row <= 32; ++row) {
		for (let column = 0; column <= 32; ++column) {
			const x = (column - 16) * 1.25;
			const z = (row - 16) * 1.25;
			positions.push(x, 0.4 * PhysicsMath2D.computeSine(0.5 * x) * PhysicsMath2D.computeCosine(0.4 * z), z);
		}
	}
	for (let row = 0; row < 32; ++row) {
		for (let column = 0; column < 32; ++column) {
			const first = row * 33 + column;
			indices.push(first, first + 33, first + 34, first, first + 34, first + 1);
		}
	}
	const groundId = world.createBody(new E.BodyDefinition3D());
	world.createShape(groundId, shapeDefinition, E.TriangleMesh3D.create(positions, indices));

	// 높이판. (메시 옆)
	const heights = [];
	for (let index = 0; index < 17 * 17; ++index) {
		heights.push(0.8 * random());
	}
	const fieldDefinition = new E.BodyDefinition3D();
	fieldDefinition.position = Vector3.create(20, -0.5, -8);
	fieldDefinition.rotation = E.PhysicsMath3D.computeRotation(Vector3.create(0, 0, 1), 0.05);
	const fieldId = world.createBody(fieldDefinition);
	world.createShape(fieldId, shapeDefinition, E.HeightField3D.create(17, 17, heights, 1, 1));

	// 평평한 바닥과 상자 벽.
	const floorDefinition = new E.BodyDefinition3D();
	floorDefinition.position = Vector3.create(0, 0.5, -30);
	const floorId = world.createBody(floorDefinition);
	world.createShape(floorId, shapeDefinition, E.Box3D.makeBox(10, 0.5, 5));
	for (let row = 0; row < 6; ++row) {
		for (let column = 0; column < 6 - row; ++column) {
			createDynamicBody(world, Vector3.create((column - (6 - row) * 0.5) * 1.02 + 0.5, 1.5 + row, -30), identity, shapeDefinition, E.Box3D.makeBox(0.5, 0.5, 0.5));
		}
	}

	// 섞인 모양 비.
	const hullPoints = [];
	for (let index = 0; index < 40; ++index) {
		hullPoints.push(Vector3.create(random() - 0.5, random() - 0.5, random() - 0.5));
	}
	const hull = E.ConvexHull3D.makeHull(hullPoints, 20);
	const bouncyDefinition = new E.ShapeDefinition3D();
	bouncyDefinition.restitution = 0.4;
	bouncyDefinition.friction = 0.3;
	bouncyDefinition.enableHitEvents = true;
	const rainIdList = [];
	for (let index = 0; index < 60; ++index) {
		const position = Vector3.create(random() * 8 - 4, 3 + index * 0.25, random() * 8 - 4);
		const rotation = E.PhysicsMath3D.computeEulerRotation(random() * 3, random() * 3, random() * 3);
		let geometry = hull;
		if (index % 4 === 0) {
			geometry = E.Sphere3D.create(Vector3.zero(), 0.35);
		}
		else if (index % 4 === 1) {
			geometry = E.Box3D.makeBox(0.3, 0.2, 0.4);
		}
		else if (index % 4 === 2) {
			geometry = E.Capsule3D.create(Vector3.create(0, -0.3, 0), Vector3.create(0, 0.3, 0), 0.2);
		}
		rainIdList.push(createDynamicBody(world, position, rotation, index % 5 === 0 ? bouncyDefinition : shapeDefinition, geometry));
	}
	for (let index = 0; index < 12; ++index) {
		const position = Vector3.create(23 + random() * 8, 3 + index * 0.4, random() * 8 - 4);
		const geometry = index % 3 === 0 ? E.Sphere3D.create(Vector3.zero(), 0.4) : (index % 3 === 1 ? hull : E.Capsule3D.create(Vector3.create(-0.4, 0, 0), Vector3.create(0.4, 0, 0), 0.25));
		rainIdList.push(createDynamicBody(world, position, identity, shapeDefinition, geometry));
	}

	// 합친 몸. (밀도가 다른 두 상자와 공)
	const compoundId = createDynamicBody(world, Vector3.create(-8, 4, 5), E.PhysicsMath3D.computeEulerRotation(0.3, 0.2, 0.1), shapeDefinition, E.Box3D.makeBox(1, 0.1, 0.1));
	const heavyDefinition = new E.ShapeDefinition3D();
	heavyDefinition.density = 4;
	world.createShape(compoundId, heavyDefinition, E.Sphere3D.create(Vector3.create(1.2, 0, 0), 0.25));
	world.createShape(compoundId, shapeDefinition, E.Box3D.makeOffsetBox(0.1, 0.5, 0.1, Vector3.create(-0.9, 0.5, 0), E.PhysicsMath3D.computeRotation(Vector3.create(0, 0, 1), 0.2)));

	// 중력 없이 홀로 도는 몸과 축을 잠근 몸.
	const spinnerId = createDynamicBody(world, Vector3.create(0, 30, 0), identity, shapeDefinition, E.Box3D.makeBox(0.5, 1, 0.1));
	world.getBody(spinnerId).setGravityScale(0);
	world.getBody(spinnerId).setAngularVelocity(Vector3.create(6, 0.02, 0.01));
	const lockedId = createDynamicBody(world, Vector3.create(-4, 5, 7), identity, shapeDefinition, E.Box3D.makeBox(0.3, 0.6, 0.2));
	world.getBody(lockedId).setMotionLocks(E.MotionLock3D.positionX | E.MotionLock3D.rotationZ);
	world.getBody(lockedId).applyAngularImpulse(Vector3.create(0.05, 0.02, 0.3), true);

	// 센서와 운동학 발판, 거기 탄 상자.
	const sensorDefinition = new E.ShapeDefinition3D();
	sensorDefinition.isSensor = true;
	const sensorBodyId = world.createBody(new E.BodyDefinition3D());
	world.createShape(sensorBodyId, sensorDefinition, E.Box3D.makeOffsetBox(3, 1, 3, Vector3.create(0, 2, 0), identity));
	const platformDefinition = new E.BodyDefinition3D();
	platformDefinition.type = E.BodyType3D.kinematic;
	platformDefinition.position = Vector3.create(-10, 3, -5);
	platformDefinition.linearVelocity = Vector3.create(0.8, 0, 0);
	platformDefinition.angularVelocity = Vector3.create(0, 0.5, 0);
	const platformId = world.createBody(platformDefinition);
	world.createShape(platformId, shapeDefinition, E.Box3D.makeBox(1.5, 0.1, 1.5));
	const riderId = createDynamicBody(world, Vector3.create(-10, 3.4, -4.5), identity, shapeDefinition, E.Box3D.makeBox(0.3, 0.3, 0.3));

	// 얇은 벽과 빠른 몸들.
	const wallDefinition = new E.BodyDefinition3D();
	wallDefinition.position = Vector3.create(0, 12, 20);
	const wallId = world.createBody(wallDefinition);
	world.createShape(wallId, shapeDefinition, E.Box3D.makeBox(0.02, 4, 4));
	const fastDefinition = new E.BodyDefinition3D();
	fastDefinition.type = E.BodyType3D.dynamic;
	fastDefinition.position = Vector3.create(-9.7, 12, 20);
	fastDefinition.linearVelocity = Vector3.create(150, 3, 1);
	fastDefinition.angularVelocity = Vector3.create(3, 5, 7);
	fastDefinition.isBullet = true;
	const fastId = world.createBody(fastDefinition);
	world.createShape(fastId, shapeDefinition, E.Box3D.makeBox(0.1, 0.05, 0.2));
	fastDefinition.position = Vector3.create(-12.3, 14, 20.5);
	const fastBallId = world.createBody(fastDefinition);
	world.createShape(fastBallId, bouncyDefinition, E.Sphere3D.create(Vector3.zero(), 0.1));

	// 이음매: 원뿔과 비틀림 한도가 있는 사슬, 용수철 추, 모터 문, 용수철 서랍, 휘는 고정, 수레.
	const railId = world.createBody(new E.BodyDefinition3D());
	const jointIdList = [];
	const joinBodies = (definition, first, second, anchor, axis, secondAxis) => {
		definition.bodyIdA = first;
		definition.bodyIdB = second;
		definition.setWorldFrame(world, anchor, axis, secondAxis);
		return definition;
	};
	let previousId = railId;
	for (let index = 0; index < 6; ++index) {
		const linkId = createDynamicBody(world, Vector3.create(15 + index * 0.6 + 0.3, 12, 15), identity, shapeDefinition, E.Capsule3D.create(Vector3.create(-0.25, 0, 0), Vector3.create(0.25, 0, 0), 0.08));
		const ballDefinition = joinBodies(new E.BallJointDefinition3D(), previousId, linkId, Vector3.create(15 + index * 0.6, 12, 15), Vector3.create(1, 0, 0), null);
		if (index > 0) {
			ballDefinition.enableConeLimit = true;
			ballDefinition.coneAngle = 0.6;
			ballDefinition.enableTwistLimit = true;
			ballDefinition.lowerTwistAngle = -0.2;
			ballDefinition.upperTwistAngle = 0.4;
		}
		jointIdList.push(world.createBallJoint(ballDefinition));
		previousId = linkId;
	}
	const bobId = createDynamicBody(world, Vector3.create(12, 10, 15), identity, shapeDefinition, E.Box3D.makeBox(0.3, 0.3, 0.3));
	const distanceDefinition = new E.DistanceJointDefinition3D();
	distanceDefinition.bodyIdA = railId;
	distanceDefinition.bodyIdB = bobId;
	distanceDefinition.localAnchorA = Vector3.create(11, 13, 15.5);
	distanceDefinition.localAnchorB = Vector3.create(0.3, 0.3, 0);
	distanceDefinition.length = 2;
	distanceDefinition.enableSpring = true;
	distanceDefinition.hertz = 1.5;
	distanceDefinition.dampingRatio = 0.1;
	distanceDefinition.enableLimit = true;
	distanceDefinition.minLength = 1.5;
	distanceDefinition.maxLength = 3.2;
	jointIdList.push(world.createDistanceJoint(distanceDefinition));
	const doorId = createDynamicBody(world, Vector3.create(9, 10, 15), E.PhysicsMath3D.computeEulerRotation(0.1, 0.3, 0.2), shapeDefinition, E.Box3D.makeBox(0.5, 0.8, 0.05));
	const hingeDefinition = joinBodies(new E.HingeJointDefinition3D(), railId, doorId, Vector3.create(8.5, 10, 15), Vector3.create(0.2, 1, 0.1), Vector3.create(1, 0, 0));
	hingeDefinition.enableMotor = true;
	hingeDefinition.maxMotorTorque = 3;
	hingeDefinition.motorSpeed = 2;
	hingeDefinition.enableLimit = true;
	hingeDefinition.lowerAngle = -1;
	hingeDefinition.upperAngle = 1.4;
	jointIdList.push(world.createHingeJoint(hingeDefinition));
	const drawerId = createDynamicBody(world, Vector3.create(6, 10, 15), identity, shapeDefinition, E.Box3D.makeBox(0.4, 0.2, 0.3));
	const sliderDefinition = joinBodies(new E.SliderJointDefinition3D(), railId, drawerId, Vector3.create(6.4, 10.2, 15), Vector3.create(1, 1, 0.5), null);
	sliderDefinition.enableSpring = true;
	sliderDefinition.hertz = 1.2;
	sliderDefinition.dampingRatio = 0.05;
	sliderDefinition.targetTranslation = 0.5;
	sliderDefinition.enableLimit = true;
	sliderDefinition.lowerTranslation = -0.4;
	sliderDefinition.upperTranslation = 0.9;
	jointIdList.push(world.createSliderJoint(sliderDefinition));
	const weldDefinition = joinBodies(new E.WeldJointDefinition3D(), drawerId, createDynamicBody(world, Vector3.create(6, 10.5, 15), identity, shapeDefinition, E.Box3D.makeBox(0.1, 0.3, 0.1)), Vector3.create(6, 10.2, 15), Vector3.create(0, 1, 0), null);
	weldDefinition.angularHertz = 5;
	weldDefinition.angularDampingRatio = 0.2;
	jointIdList.push(world.createWeldJoint(weldDefinition));
	const chassisId = createDynamicBody(world, Vector3.create(-6, 2, -30), identity, shapeDefinition, E.Box3D.makeBox(0.9, 0.2, 0.5));
	const wheelJointList = [];
	for (let index = 0; index < 4; ++index) {
		const x = index < 2 ? 0.7 : -0.7;
		const z = index % 2 === 0 ? 0.65 : -0.65;
		const wheelId = createDynamicBody(world, Vector3.create(-6 + x, 1.6, -30 + z), identity, shapeDefinition, E.Sphere3D.create(Vector3.zero(), 0.3));
		const wheelDefinition = joinBodies(new E.WheelJointDefinition3D(), chassisId, wheelId, Vector3.create(-6 + x, 1.6, -30 + z), Vector3.create(0, 1, 0), Vector3.create(0, 0, 1));
		wheelDefinition.hertz = 4;
		wheelDefinition.enableLimit = true;
		wheelDefinition.lowerTranslation = -0.2;
		wheelDefinition.upperTranslation = 0.2;
		wheelDefinition.enableMotor = index >= 2;
		wheelDefinition.maxMotorTorque = 4;
		wheelDefinition.motorSpeed = -5;
		wheelDefinition.steeringHertz = index < 2 ? 8 : 0;
		wheelJointList.push(world.createWheelJoint(wheelDefinition));
	}
	jointIdList.push(...wheelJointList);

	// 걷고 뛰는 캐릭터 넷. (40 걸음마다 방향을 바꾸고 가끔 뛴다)
	const directionList = [Vector3.create(1, 0, 0), Vector3.create(0.6, 0, 0.8), Vector3.create(-0.8, 0, 0.6), Vector3.create(0, 0, -1)];
	const walkerList = [];
	for (const footPosition of [Vector3.create(-12, 4, -10), Vector3.create(3, 4, 2), Vector3.create(26, 6, 0), Vector3.create(0, 4, 9)]) {
		const controller = new E.CharacterController3D(0.4, 1.8);
		controller.setFootPosition(footPosition);
		walkerList.push({ controller, verticalSpeed: 0 });
	}

	// 걸음.
	const queryFilter = new E.QueryFilter3D();
	for (let stepIndex = 0; stepIndex < 400; ++stepIndex) {
		if (stepIndex === 40) {
			const body = world.getBody(riderId);
			body.applyLinearImpulse(Vector3.create(0.02, 0.2, 0.03), body.getWorldPoint(Vector3.create(0.1, 0, 0.2)), true);
			world.getBody(lockedId).applyForce(Vector3.create(1, 2, 3), Vector3.create(-4, 1, 7), true);
		}
		if (stepIndex === 150) {
			world.getBody(rainIdList[7]).setTransform(Vector3.create(1, 6, 1), E.PhysicsMath3D.computeEulerRotation(0.5, 0.4, 0.3));
			world.getBody(platformId).setTargetTransform(Vector3.create(-8, 3.1, -5), E.PhysicsMath3D.computeRotation(Vector3.create(0, 1, 0), 1.3), 1 / 60);
		}
		if (stepIndex === 60) {
			world.getJoint(wheelJointList[0]).setSteeringAngle(0.35);
			world.getJoint(wheelJointList[1]).setSteeringAngle(0.35);
		}
		if (stepIndex === 260) {
			world.destroyJoint(jointIdList[3]);
			world.getJoint(jointIdList[7]).setMotorSpeed(-3);
		}
		if (stepIndex === 200) {
			world.destroyBody(rainIdList[3]);
			world.destroyBody(rainIdList[20]);
			rainIdList[3] = createDynamicBody(world, Vector3.create(0.5, 5, 0.5), identity, shapeDefinition, hull);
		}
		world.step(1 / 60, 4);
		const eventCounts = [world.getContactBeginEvents().length, world.getContactEndEvents().length, world.getContactHitEvents().length, world.getSensorBeginEvents().length, world.getSensorEndEvents().length];
		if (eventCounts.some((count) => count > 0)) {
			lineList.push("step " + stepIndex + " events " + eventCounts.join(" "));
		}
		for (const event of world.getContactHitEvents()) {
			lineList.push("step " + stepIndex + " hit " + event.shapeIdA.getIndex() + " " + event.shapeIdB.getIndex() + " " + vectorBits(event.point) + " " + toBits(event.approachSpeed) + " " + toBits(event.impulse));
		}
		for (let walkerIndex = 0; walkerIndex < walkerList.length; ++walkerIndex) {
			const walker = walkerList[walkerIndex];
			const controller = walker.controller;
			const direction = directionList[(System.Math.floor(stepIndex / 40) + walkerIndex) % 4];
			const isJumping = controller.isGrounded() && (stepIndex + walkerIndex * 13) % 71 === 70;
			walker.verticalSpeed = controller.isGrounded() ? (isJumping ? 4 : 0) : walker.verticalSpeed - 10 / 60;
			controller.followGround(world, 1 / 60);
			const collisions = controller.moveBy(world, Vector3.create(direction.x * 0.075, walker.verticalSpeed / 60, direction.z * 0.075));
			if (stepIndex % 10 === 9) {
				lineList.push("step " + stepIndex + " walker " + walkerIndex + " " + vectorBits(controller.getPosition()) + " " + vectorBits(controller.getGroundNormal()) + " " + (controller.isGrounded() ? 1 : 0) + " " + collisions + " " + controller.getHits().length);
			}
		}
		if (stepIndex % 50 !== 49) {
			continue;
		}
		lineList.push("step " + stepIndex + " awake " + world.getAwakeBodyCount() + " contacts " + world.getContactCount() + " points " + E.PhysicsDebugDraw3D.buildContacts(world).length);
		for (const hit of world.castRayAll(Vector3.create(-15, 1.5, -3), Vector3.create(45, -1, 5), queryFilter)) {
			lineList.push("step " + stepIndex + " ray " + hit.shapeId.getIndex() + " " + toBits(hit.fraction) + " " + vectorBits(hit.normal));
		}
		const downHit = world.castRayClosest(Vector3.create(26.3, 10, 1.7), Vector3.create(0.5, -20, 0.3), queryFilter);
		lineList.push("step " + stepIndex + " down " + downHit.shapeId.getIndex() + " " + vectorBits(downHit.point) + " " + vectorBits(downHit.normal));
		for (const hit of world.castShapeAll(E.Box3D.makeBox(0.4, 0.3, 0.2), Vector3.create(-6, 4, -2), E.PhysicsMath3D.computeEulerRotation(0.2, 0.3, 0.4), Vector3.create(12, -5, 3), queryFilter)) {
			lineList.push("step " + stepIndex + " cast " + hit.shapeId.getIndex() + " " + toBits(hit.fraction) + " " + vectorBits(hit.point) + " " + vectorBits(hit.normal));
		}
		const capsuleHit = world.castShapeClosest(E.Capsule3D.create(Vector3.create(0, -0.4, 0), Vector3.create(0, 0.4, 0), 0.3), Vector3.create(24, 8, 0), identity, Vector3.create(3, -20, 2), queryFilter);
		lineList.push("step " + stepIndex + " sweep " + capsuleHit.shapeId.getIndex() + " " + toBits(capsuleHit.fraction) + " " + vectorBits(capsuleHit.normal));
		const overlapList = [];
		world.overlapShape(hull, Vector3.create(0, 0.6, 0), identity, queryFilter, (shapeId) => {
			overlapList.push("h" + shapeId.getIndex());
			return true;
		});
		world.overlapAabb(E.AABB3D.create(-2, -1, -2, 1, 1.5, 1), queryFilter, (shapeId) => {
			overlapList.push("a" + shapeId.getIndex());
			return true;
		});
		world.overlapPoint(Vector3.create(0, 1.4, -30), queryFilter, (shapeId) => {
			overlapList.push("p" + shapeId.getIndex());
			return true;
		});
		lineList.push("step " + stepIndex + " overlap " + overlapList.join(" "));
		for (const point of [Vector3.create(2, 2, 2), Vector3.create(27, 3, 1), Vector3.create(-9, 1, 4)]) {
			const closest = world.findClosestPoint(point, 6, queryFilter);
			lineList.push("step " + stepIndex + " closest " + closest.shapeId.getIndex() + " " + toBits(closest.distance) + " " + vectorBits(closest.point));
		}
	}

	// 끝 상태.
	lineList.push("hull " + hull.getVertexCount() + " " + hull.getFaceCount() + " " + toBits(hull.getVolume()));
	for (const bodyId of world.getBodyIds()) {
		const body = world.getBody(bodyId);
		const rotation = body.getRotation();
		lineList.push("body " + bodyId.getIndex() + " " + vectorBits(body.getPosition()) + " " + toBits(rotation.x) + " " + toBits(rotation.y) + " " + toBits(rotation.z) + " " + toBits(rotation.w) + " " + vectorBits(body.getLinearVelocity()) + " " + vectorBits(body.getAngularVelocity()) + " " + (body.isAwake() ? 1 : 0));
	}
	for (const jointId of world.getJointIds()) {
		const joint = world.getJoint(jointId);
		lineList.push("joint " + jointId.getIndex() + " " + joint.getType() + " " + toBits(world.getJointAngle(jointId)) + " " + toBits(world.getJointTranslation(jointId)) + " " + toBits(joint.getMotorTorque(240)));
	}
	const compound = world.getBody(compoundId).getLocalInertiaTensor();
	lineList.push("tensor " + [compound.xx, compound.yy, compound.zz, compound.xy, compound.xz, compound.yz].map(toBits).join(" "));
	let sumX = 0;
	let sumY = 0;
	let sumZ = 0;
	const debugLineList = E.PhysicsDebugDraw3D.buildLines(world);
	for (const line of debugLineList) {
		sumX += line.start.x - line.end.x * 0.5;
		sumY += line.start.y - line.end.y * 0.5;
		sumZ += line.start.z - line.end.z * 0.5;
	}
	lineList.push("lines " + debugLineList.length + " " + toBits(sumX) + " " + toBits(sumY) + " " + toBits(sumZ));
	const tree = world.getBroadPhaseTree();
	lineList.push("tree " + tree.getProxyCount() + " " + tree.getHeight() + " " + toBits(tree.getAreaRatio()));
	runRollingScene(lineList);
	runBrokenScene(lineList);
	runDriveScene(lineList);
	runSwitchScene(lineList);
	runLockScene(lineList);
	return lineList.join("\n") + "\n";
}

//==============================================================================
// 구름 저항 장면. (저항이 다른 공과 캡슐이 평지와 비탈과 물결치는 메시를 구르고, 하나는 회전축을 잠근다)
//==============================================================================
function runRollingScene(lineList) {
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
	const groundId = world.createBody(new E.BodyDefinition3D());
	world.createShape(groundId, new E.ShapeDefinition3D(), E.Box3D.makeOffsetBox(12, 0.5, 12, Vector3.create(0, -0.5, 0), Quaternion.identity()));
	const rampDefinition = new E.BodyDefinition3D();
	rampDefinition.position = Vector3.create(16, 1, 0);
	rampDefinition.rotation = E.PhysicsMath3D.computeRotation(Vector3.create(0, 0, 1), 0.2);
	const rampId = world.createBody(rampDefinition);
	const rampShapeDefinition = new E.ShapeDefinition3D();
	rampShapeDefinition.rollingResistance = 0.05;
	world.createShape(rampId, rampShapeDefinition, E.Box3D.makeBox(5, 0.5, 12));
	const positions = [];
	const indices = [];
	for (let row = 0; row <= 12; ++row) {
		for (let column = 0; column <= 12; ++column) {
			positions.push(column - 24, 0.25 * ((row * 5 + column * 3) % 4) / 4, row * 2 - 12);
			if (row < 12 && column < 12) {
				const first = row * 13 + column;
				indices.push(first, first + 13, first + 14, first, first + 14, first + 1);
			}
		}
	}
	world.createShape(groundId, new E.ShapeDefinition3D(), E.TriangleMesh3D.create(positions, indices));
	const bodyIdList = [];
	for (let index = 0; index < 24; ++index) {
		const shapeDefinition = new E.ShapeDefinition3D();
		shapeDefinition.rollingResistance = [0, 0.02, 0.08, 0.3][index % 4];
		const radius = 0.25 + 0.05 * (index % 3);
		const isCapsule = index % 5 === 2;
		const position = Vector3.create([-18, -2, 15][index % 3] + 0.3 * (index % 7), [1, radius, 2.4][index % 3], index - 11.5);
		const geometry = isCapsule ? E.Capsule3D.create(Vector3.create(0, 0, -0.3), Vector3.create(0, 0.1, 0.3), radius) : E.Sphere3D.create(Vector3.create(0, 0, 0), radius);
		const bodyDefinition = new E.BodyDefinition3D();
		bodyDefinition.type = E.BodyType3D.dynamic;
		bodyDefinition.position = position;
		bodyDefinition.linearVelocity = Vector3.create(1.5 - 0.2 * (index % 6), 0, 0.3 * (index % 4));
		bodyDefinition.angularVelocity = Vector3.create(0.5 * (index % 3), 2 - 0.4 * (index % 5), -3);
		if (index % 8 === 5) {
			bodyDefinition.motionLocks = E.MotionLock3D.rotationX | E.MotionLock3D.rotationY;
		}
		const bodyId = world.createBody(bodyDefinition);
		world.createShape(bodyId, shapeDefinition, geometry);
		bodyIdList.push(bodyId);
	}
	for (let stepIndex = 0; stepIndex < 300; ++stepIndex) {
		world.step(1 / 60, 4);
		if (stepIndex === 150) {
			world.getShape(world.getBody(bodyIdList[1]).getShapeIds()[0]).setRollingResistance(0.5);
		}
		if (stepIndex % 100 !== 99) {
			continue;
		}
		for (const bodyId of bodyIdList) {
			const body = world.getBody(bodyId);
			lineList.push("roll " + stepIndex + " " + bodyId.getIndex() + " " + vectorBits(body.getPosition()) + " " + vectorBits(body.getLinearVelocity()) + " " + vectorBits(body.getAngularVelocity()) + " " + (body.isAwake() ? 1 : 0));
		}
	}
}

//==============================================================================
// 끄는 이음매 장면. (모터 이음매의 마찰, 도는 발판, 용수철, 두 동적 몸, 마우스 이음매로 상자 더미 헤집기, 깨진 값)
//==============================================================================
function runDriveScene(lineList) {
	const identity = Quaternion.identity();
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
	const plain = new E.ShapeDefinition3D();
	const groundId = world.createBody(new E.BodyDefinition3D());
	world.createShape(groundId, plain, E.Box3D.makeOffsetBox(40, 0.5, 40, Vector3.create(0, -0.5, 0), identity));
	const bodyIdList = [];

	// 도는 발판과 그 위의 몸. (중력 없는 몸)
	const turntableDefinition = new E.BodyDefinition3D();
	turntableDefinition.type = E.BodyType3D.kinematic;
	turntableDefinition.position = Vector3.create(-20, 10, 0);
	turntableDefinition.angularVelocity = Vector3.create(0.2, 0.8, 0);
	const turntableId = world.createBody(turntableDefinition);
	const riderId = createDynamicBody(world, Vector3.create(-18, 10.5, 0.5), identity, plain, E.Box3D.makeBox(0.3, 0.2, 0.25));
	world.getBody(riderId).setGravityScale(0);
	const rideDefinition = new E.MotorJointDefinition3D();
	rideDefinition.bodyIdA = turntableId;
	rideDefinition.bodyIdB = riderId;
	rideDefinition.localAnchorB = Vector3.create(0.1, 0.05, -0.02);
	rideDefinition.maxMotorForce = 0.6;
	rideDefinition.maxMotorTorque = 0.02;
	const rideJointId = world.createMotorJoint(rideDefinition);

	// 용수철로 이은 두 동적 몸.
	const leadId = createDynamicBody(world, Vector3.create(10, 6, 0), identity, plain, E.Box3D.makeBox(0.6, 0.3, 0.4));
	const followId = createDynamicBody(world, Vector3.create(12, 7, 1), identity, plain, E.Sphere3D.create(Vector3.create(0.1, 0, 0), 0.3));
	const followDefinition = new E.MotorJointDefinition3D();
	followDefinition.bodyIdA = leadId;
	followDefinition.bodyIdB = followId;
	followDefinition.setWorldFrame(world, Vector3.create(11.5, 6.5, 0.5));
	followDefinition.linearHertz = 3;
	followDefinition.linearDampingRatio = 0.4;
	followDefinition.maxSpringForce = 25;
	followDefinition.angularHertz = 2;
	followDefinition.angularDampingRatio = 0.5;
	followDefinition.maxSpringTorque = 3;
	followDefinition.angularVelocity = Vector3.create(0.5, 0, 0.25);
	followDefinition.maxMotorTorque = 0.1;
	const followJointId = world.createMotorJoint(followDefinition);

	// 상자 더미와 마우스 이음매.
	for (let index = 0; index < 12; ++index) {
		bodyIdList.push(createDynamicBody(world, Vector3.create(-2 + (index % 4) * 1.05, 0.5 + System.Math.floor(index / 4) * 1.02, 0), identity, plain, E.Box3D.makeBox(0.5, 0.5, 0.5)));
	}
	const mouseDefinition = new E.MouseJointDefinition3D();
	mouseDefinition.bodyIdA = groundId;
	mouseDefinition.bodyIdB = bodyIdList[5];
	mouseDefinition.setWorldFrame(world, Vector3.create(-0.7, 1.7, 0.4));
	let mouseJointId = null;

	// 한 축과 돌기가 잠긴 몸.
	const railDefinition = new E.BodyDefinition3D();
	railDefinition.type = E.BodyType3D.dynamic;
	railDefinition.position = Vector3.create(20, 5, 0);
	railDefinition.motionLocks = E.MotionLock3D.positionX | E.MotionLock3D.rotation;
	const railId = world.createBody(railDefinition);
	world.createShape(railId, plain, E.Box3D.makeBox(0.4, 0.4, 0.4));
	const railJointDefinition = new E.MouseJointDefinition3D();
	railJointDefinition.bodyIdA = groundId;
	railJointDefinition.bodyIdB = railId;
	railJointDefinition.target = Vector3.create(23, 8, 2);
	railJointDefinition.hertz = 2;
	railJointDefinition.dampingRatio = 0.3;
	railJointDefinition.maxForce = 40;
	const railJointId = world.createMouseJoint(railJointDefinition);

	// 꼭 반 바퀴 돌아간 몸을 되돌리는 용수철.
	const flipList = [];
	for (const [index, rotation] of [Quaternion.create(1, 0, 0, 0), Quaternion.create(0, 1, 0, 0), Quaternion.create(0, 0, 1, 0), Quaternion.create(0.6, 0, 0.8, 0)].entries()) {
		const flipId = createDynamicBody(world, Vector3.create(-10 + index * 3, 10, -10), rotation, plain, E.Box3D.makeBox(0.3, 0.2, 0.4));
		const flipDefinition = new E.MotorJointDefinition3D();
		flipDefinition.bodyIdA = groundId;
		flipDefinition.bodyIdB = flipId;
		flipDefinition.localAnchorA = Vector3.create(-10 + index * 3, 10, -10);
		flipDefinition.linearHertz = 2;
		flipDefinition.angularHertz = 1.5;
		flipDefinition.angularDampingRatio = 0.7;
		world.createMotorJoint(flipDefinition);
		flipList.push(flipId);
	}
	bodyIdList.push(turntableId, riderId, leadId, followId, railId, ...flipList);

	for (let stepIndex = 0; stepIndex < 360; ++stepIndex) {
		if (stepIndex === 40) {
			mouseJointId = world.createMouseJoint(mouseDefinition);
		}
		if (stepIndex > 40 && stepIndex < 240) {
			const phase = (stepIndex - 40) / 200;
			world.getJoint(mouseJointId).setTarget(Vector3.create(-0.7 + 6 * phase, 1.7 + 16 * phase * (1 - phase), 0.4 - 3 * phase));
		}
		if (stepIndex === 150) {
			world.getJoint(mouseJointId).setMaxSpringForce(15);
			world.getJoint(rideJointId).setLinearVelocity(Vector3.create(0.5, -0.25, 0.1));
			world.getJoint(rideJointId).setAngularVelocity(Vector3.create(0, -1, 0.3));
			world.getJoint(followJointId).setAngularSpring(0, 0);
			world.getJoint(railJointId).setLinearSpring(5, 1);
		}
		if (stepIndex === 240) {
			world.destroyJoint(mouseJointId);
			world.getJoint(rideJointId).setMaxMotorForce(0);
			world.getJoint(followJointId).setMaxSpringTorque(0);
			world.getJoint(followJointId).setLinearSpring(0, 1);
			for (const value of [System.Number.NaN, System.Number.POSITIVE_INFINITY, 1e300]) {
				world.getJoint(railJointId).setTarget(Vector3.create(value, System.Number.NaN, 0));
				world.getJoint(railJointId).setMaxSpringForce(value);
				world.getJoint(rideJointId).setLinearVelocity(Vector3.create(System.Number.POSITIVE_INFINITY, System.Number.NaN, value));
			}
		}
		world.step(1 / 60, 4);
		if (stepIndex % 30 !== 29) {
			continue;
		}
		for (const bodyId of bodyIdList) {
			const body = world.getBody(bodyId);
			const rotation = body.getRotation();
			lineList.push("drive " + stepIndex + " body " + bodyId.getIndex() + " " + vectorBits(body.getPosition()) + " " + [rotation.x, rotation.y, rotation.z, rotation.w].map(toBits).join(" ") + " " + vectorBits(body.getLinearVelocity()) + " " + vectorBits(body.getAngularVelocity()) + " " + (body.isAwake() ? 1 : 0));
		}
		lineList.push("drive " + stepIndex + " joints " + vectorBits(world.getJoint(railJointId).getTarget()) + " " + vectorBits(world.getJoint(rideJointId).getLinearVelocity()) + " " + toBits(world.getJoint(rideJointId).getMotorTorque(240)));
	}
	for (const value of [System.Number.NaN, System.Number.POSITIVE_INFINITY, 1e300]) {
		const brokenDefinition = new E.MotorJointDefinition3D();
		brokenDefinition.bodyIdA = bodyIdList[0];
		brokenDefinition.bodyIdB = bodyIdList[1];
		brokenDefinition.linearVelocity = Vector3.create(value, 1, 0);
		brokenDefinition.angularVelocity = Vector3.create(0, value, 1);
		brokenDefinition.maxMotorForce = value;
		brokenDefinition.linearHertz = value;
		brokenDefinition.angularHertz = value;
		brokenDefinition.maxSpringTorque = value;
		const isMotorMade = world.createMotorJoint(brokenDefinition) !== null;
		const brokenMouseDefinition = new E.MouseJointDefinition3D();
		brokenMouseDefinition.bodyIdA = groundId;
		brokenMouseDefinition.bodyIdB = bodyIdList[2];
		brokenMouseDefinition.target = Vector3.create(value, 0, 0);
		const isMouseMade = world.createMouseJoint(brokenMouseDefinition) !== null;
		lineList.push("drive broken " + (isMotorMade ? 1 : 0) + " " + (isMouseMade ? 1 : 0));
	}
	for (let stepIndex = 0; stepIndex < 20; ++stepIndex) {
		world.step(1 / 60, 4);
	}
	for (const bodyId of bodyIdList) {
		const body = world.getBody(bodyId);
		lineList.push("drive broken body " + bodyId.getIndex() + " " + vectorBits(body.getPosition()) + " " + vectorBits(body.getLinearVelocity()) + " " + vectorBits(body.getAngularVelocity()) + " " + (body.isAwake() ? 1 : 0));
	}
}

//==============================================================================
// 축이 잠긴 몸에 건 이음매 장면. (종류마다 잠금 열둘과 닻 둘, 셋에 하나는 A 도 잠긴 동적 몸, 줄이 lock 으로 시작)
//==============================================================================
/**
 * @param { string[] } lineList
 */
function runLockScene(lineList) {
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
	const lockList = [0, 1, 2, 3, 7, 15, 28, 31, 47, 56, 62, 63];
	const bodyIdList = [];
	for (let index = 0; index < 192; ++index) {
		const type = ["Distance", "Ball", "Hinge", "Slider", "Weld", "Wheel", "Motor", "Mouse"][index % 8];
		const center = Vector3.create(index * 20, 0, 0);
		const bodyDefinition = new E.BodyDefinition3D();
		bodyDefinition.position = center;
		if (index % 3 === 2) {
			bodyDefinition.type = E.BodyType3D.dynamic;
			bodyDefinition.motionLocks = (index * 11) % 64;
		}
		const firstId = world.createBody(bodyDefinition);
		world.createShape(firstId, new E.ShapeDefinition3D(), E.Box3D.makeBox(0.5, 0.5, 0.5));
		bodyDefinition.type = E.BodyType3D.dynamic;
		bodyDefinition.motionLocks = lockList[System.Math.floor(index / 8) % 12];
		const secondId = world.createBody(bodyDefinition);
		world.createShape(secondId, new E.ShapeDefinition3D(), E.Box3D.makeBox(1, 0.5, 0.7));
		const localAnchor = index < 96 ? Vector3.create(0.7, 0.3, 0.2) : Vector3.create(1, 0, 0);
		const anchor = Vector3.create(center.x + localAnchor.x, localAnchor.y, localAnchor.z);
		const definition = new E[type + "JointDefinition3D"]();
		definition.bodyIdA = firstId;
		definition.bodyIdB = secondId;
		if (type === "Distance") {
			definition.localAnchorA = Vector3.create(1.5, 1, -0.5);
			definition.localAnchorB = localAnchor;
			definition.length = 1.25;
		}
		else if (type === "Motor" || type === "Mouse") {
			definition.setWorldFrame(world, anchor);
		}
		else {
			definition.setWorldFrame(world, anchor, Vector3.create(0, 0.6, 0.8), Vector3.create(1, 0, 0));
		}
		if (type === "Motor") {
			definition.localAnchorA = Vector3.create(-1, 1.5, 0.5);
			definition.linearHertz = 3;
		}
		else if (type === "Mouse") {
			definition.target = Vector3.create(center.x + 2, 1, -1);
		}
		world["create" + type + "Joint"](definition);
		world.getBody(secondId).setAngularVelocity(Vector3.create(1, 2, 1));
		bodyIdList.push(firstId, secondId);
	}
	for (let stepIndex = 0; stepIndex < 120; ++stepIndex) {
		world.step(1 / 60, 4);
		if (stepIndex !== 29 && stepIndex !== 119) {
			continue;
		}
		for (const bodyId of bodyIdList) {
			const body = world.getBody(bodyId);
			const rotation = body.getRotation();
			lineList.push("lock " + stepIndex + " " + bodyId.getIndex() + " " + vectorBits(body.getPosition()) + " " + [rotation.x, rotation.y, rotation.z, rotation.w].map(toBits).join(" ") + " " + vectorBits(body.getLinearVelocity()) + " " + vectorBits(body.getAngularVelocity()));
		}
	}
}

//==============================================================================
// 몸 종류 바꾸기 장면. (떨어지는 발판, 멈춰 세운 상자, 나르는 상자, 중심이 치우친 몸, 이음매로 매단 몸, 센서, 순간 이동과 함께)
//==============================================================================
function runSwitchScene(lineList) {
	const createTypedBody = (world, type, position, geometry) => {
		const bodyDefinition = new E.BodyDefinition3D();
		bodyDefinition.type = type;
		bodyDefinition.position = position;
		const bodyId = world.createBody(bodyDefinition);
		world.createShape(bodyId, new E.ShapeDefinition3D(), geometry);
		return bodyId;
	};
	const { static: fixed, kinematic, dynamic } = E.BodyType3D;
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
	createTypedBody(world, fixed, Vector3.create(0, 0, 0), E.Box3D.makeOffsetBox(40, 0.5, 40, Vector3.create(0, -0.5, 0), Quaternion.identity()));
	const ledgeId = createTypedBody(world, E.BodyType3D.static, Vector3.create(0, 4, 0), E.Box3D.makeBox(3, 0.25, 3));
	const bodyIdList = [ledgeId];
	for (let index = 0; index < 9; ++index) {
		bodyIdList.push(createTypedBody(world, dynamic, Vector3.create(-1.1 + (index % 3) * 1.1, 4.75 + System.Math.floor(index / 3) * 1.01, 0), E.Box3D.makeBox(0.5, 0.5, 0.5)));
	}
	const lopsidedId = createTypedBody(world, E.BodyType3D.dynamic, Vector3.create(8, 9, 0), E.Sphere3D.create(Vector3.create(0.4, 0, 0), 0.4));
	world.getBody(lopsidedId).setAngularVelocity(Vector3.create(0.5, 0, 2));
	const hookId = createTypedBody(world, E.BodyType3D.static, Vector3.create(-8, 9, 0), E.Box3D.makeBox(0.2, 0.2, 0.2));
	const hangingId = createTypedBody(world, E.BodyType3D.dynamic, Vector3.create(-6, 9, 0), E.Box3D.makeBox(0.4, 0.3, 0.4));
	const ropeDefinition = new E.DistanceJointDefinition3D();
	ropeDefinition.bodyIdA = hookId;
	ropeDefinition.bodyIdB = hangingId;
	ropeDefinition.length = 2;
	world.createDistanceJoint(ropeDefinition);
	const sensorDefinition = new E.ShapeDefinition3D();
	sensorDefinition.isSensor = true;
	world.createShape(hookId, sensorDefinition, E.Box3D.makeBox(3, 3, 3));
	const visitorDefinition = new E.ShapeDefinition3D();
	visitorDefinition.enableSensorEvents = true;
	world.createShape(hangingId, visitorDefinition, E.Box3D.makeBox(0.1, 0.6, 0.1));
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
			world.getBody(bodyIdList[3]).setLinearVelocity(Vector3.create(0.5, 1, 0));
		}
		if (stepIndex === 250) {
			world.getBody(ledgeId).setAngularVelocity(Vector3.create(0, 0.5, 0));
		}
		if (stepIndex === 300) {
			world.getBody(bodyIdList[5]).setTransform(Vector3.create(3, 4, 0), Quaternion.identity());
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
			const rotation = body.getRotation();
			lineList.push("switch " + stepIndex + " body " + bodyId.getIndex() + " " + body.getType() + " " + vectorBits(body.getPosition()) + " " + [rotation.x, rotation.y, rotation.z, rotation.w, body.getMass()].map(toBits).join(" ") + " " + vectorBits(body.getLinearVelocity()) + " " + vectorBits(body.getAngularVelocity()) + " " + (body.isAwake() ? 1 : 0));
		}
	}
}

//==============================================================================
// 쓸 수 없는 값: 몸과 모양과 이음매와 질의와 캐릭터에 넣고, 받지 않은 것과 그 뒤의 상태를 적는다. 옆의 몸은 멀쩡해야 한다.
//==============================================================================
function runBrokenScene(lineList) {
	const identity = Quaternion.identity();
	const queryFilter = new E.QueryFilter3D();
	for (const value of [System.Number.NaN, System.Number.POSITIVE_INFINITY, System.Number.NEGATIVE_INFINITY, 1e300]) {
		const world = new E.PhysicsWorld3D(new E.WorldDefinition3D(1));
		const groundId = world.createBody(new E.BodyDefinition3D());
		const shapeDefinition = new E.ShapeDefinition3D();
		world.createShape(groundId, shapeDefinition, E.Box3D.makeOffsetBox(20, 0.5, 20, Vector3.create(0, -0.5, 0), identity));
		const bodyIdList = [];
		for (let index = 0; index < 5; ++index) {
			bodyIdList.push(createDynamicBody(world, Vector3.create(index * 2 - 4, 1, 0), identity, shapeDefinition, E.Box3D.makeBox(0.5, 0.5, 0.5)));
		}
		const brokenDefinition = new E.BodyDefinition3D();
		brokenDefinition.type = E.BodyType3D.dynamic;
		brokenDefinition.position = Vector3.create(value, 1, 0);
		brokenDefinition.linearVelocity = Vector3.create(0, value, 0);
		brokenDefinition.linearDamping = value;
		const brokenId = world.createBody(brokenDefinition);
		const brokenShapeDefinition = new E.ShapeDefinition3D();
		brokenShapeDefinition.density = value;
		brokenShapeDefinition.friction = value;
		const geometryList = [
			E.Sphere3D.create(Vector3.create(0, 0, 0), value),
			E.Sphere3D.create(Vector3.create(value, 0, 0), 1),
			E.Capsule3D.create(Vector3.create(0, value, 0), Vector3.create(0, 1, 0), 0.5),
			E.Box3D.makeBox(value, 1, 1),
			E.HeightField3D.create(2, 2, [0, 0, 0, 0], value, 1),
			E.HeightField3D.create(2, 2, [0, value, 0, 0], 1, 1),
			E.TriangleMesh3D.create([0, 0, 0, 0, value, 1, 1, 0, 0], [0, 1, 2]),
			E.ConvexHull3D.makeHull([Vector3.create(0, 0, 0), Vector3.create(value, 0, 0), Vector3.create(0, 1, 0), Vector3.create(0, 0, 1)]),
		];
		lineList.push("broken shapes " + geometryList.map((geometry) => geometry === null ? "-" : world.createShape(brokenId, brokenShapeDefinition, geometry) === null ? 0 : 1).join(" "));
		world.createShape(brokenId, brokenShapeDefinition, E.Sphere3D.create(Vector3.create(0, 0, 0), 0.5));
		const [first, second, third, fourth] = bodyIdList.map((bodyId) => world.getBody(bodyId));
		first.setLinearVelocity(Vector3.create(value, 0, 0));
		first.setAngularVelocity(Vector3.create(0, value, 0));
		second.applyForce(Vector3.create(0, value, 0), Vector3.create(1, 1, 1), true);
		second.applyLinearImpulse(Vector3.create(0, 1, 0), Vector3.create(value, 1, 1), true);
		third.setTransform(Vector3.create(0, value, 0), identity);
		third.setTransform(Vector3.create(0, 3, 0), Quaternion.create(value, 0, 0, 1));
		third.setTargetTransform(Vector3.create(0, 3, value), identity, 1 / 60);
		fourth.setGravityScale(value);
		fourth.setLinearDamping(value);
		const shape = world.getShape(fourth.getShapeIds()[0]);
		shape.setFriction(value);
		shape.setRestitution(value);
		shape.setRollingResistance(value);
		const jointDefinition = new E.HingeJointDefinition3D();
		jointDefinition.bodyIdA = bodyIdList[3];
		jointDefinition.bodyIdB = bodyIdList[4];
		jointDefinition.localAnchorA = Vector3.create(1, 0, 0);
		jointDefinition.localAnchorB = Vector3.create(value, 0, 0);
		const brokenJointId = world.createHingeJoint(jointDefinition);
		jointDefinition.localAnchorB = Vector3.create(-1, 0, 0);
		jointDefinition.motorSpeed = value;
		jointDefinition.enableMotor = true;
		jointDefinition.maxMotorTorque = 5;
		const jointId = world.createHingeJoint(jointDefinition);
		world.getJoint(jointId).setMotorSpeed(value);
		lineList.push("broken joints " + (brokenJointId === null ? 0 : 1) + " " + (jointId === null ? 0 : 1));
		world.setGravity(Vector3.create(0, value, 0));
		const controller = new E.CharacterController3D(value, value);
		controller.setSkinWidth(value);
		controller.setStepHeight(value);
		controller.setSlopeLimit(value);
		controller.setGroundSnapDistance(value);
		controller.setUpDirection(Vector3.create(0, value, 0));
		controller.setFootPosition(Vector3.create(0, 0.1, 5));
		controller.setFootPosition(Vector3.create(value, 0.1, 5));
		for (let stepIndex = 0; stepIndex < 90; ++stepIndex) {
			world.step(stepIndex === 10 ? value : 1 / 60, 4);
			controller.moveBy(world, Vector3.create(stepIndex === 20 ? value : 0.02, -0.05, 0));
		}
		lineList.push("broken walker " + (controller.isGrounded() ? 1 : 0) + " " + vectorBits(controller.getPosition()));
		for (const bodyId of [...bodyIdList, brokenId]) {
			const body = world.getBody(bodyId);
			lineList.push("broken body " + bodyId.getIndex() + " " + vectorBits(body.getPosition()) + " " + vectorBits(body.getLinearVelocity()) + " " + vectorBits(body.getAngularVelocity()));
		}
		const sphere = E.Sphere3D.create(Vector3.create(0, 0, 0), 0.5);
		const resultList = [
			world.castRayClosest(Vector3.create(value, 5, 0), Vector3.create(0, -10, 0), queryFilter),
			world.castRayClosest(Vector3.create(0, 5, 0), Vector3.create(0, value, 0), queryFilter),
			world.castShapeClosest(sphere, Vector3.create(0, 5, 0), identity, Vector3.create(0, value, 0), queryFilter),
			world.findClosestPoint(Vector3.create(0, value, 0), 10, queryFilter),
		];
		lineList.push("broken queries " + resultList.map((result) => result === null ? 0 : 1).join(" "));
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
