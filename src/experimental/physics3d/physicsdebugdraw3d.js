//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { Color } from "../../base/color.js";
import { PhysicsMath2D } from "../physics2d/physicsmath2d.js";
import { ShapeType3D, TRIANGLE_EDGE_BOUNDARY } from "./geometry3d.js";
import { BodyData3D, BodyType3D } from "./body3d.js";
import { ShapeData3D, loadShapeTriangle } from "./shape3d.js";
import { WorldShape3D } from "./narrowphase3d.js";
import { TriangleWork3D } from "./trianglecollision3d.js";
import { PhysicsWorld3D } from "./physicsworld3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 원 하나를 나누는 조각 수. (4 의 배수)
const CIRCLE_SEGMENT_COUNT = 24;
// 몸 상태별 색. (2D 물리 그리기 도구와 같다)
const STATIC_COLOR = new Color(0.50, 0.75, 0.50, 1);
const KINEMATIC_COLOR = new Color(0.50, 0.62, 0.90, 1);
const DYNAMIC_COLOR = new Color(0.90, 0.70, 0.30, 1);
const SLEEPING_COLOR = new Color(0.55, 0.55, 0.60, 1);
const SENSOR_COLOR = new Color(0.30, 0.80, 0.90, 1);
const JOINT_COLOR = new Color(0.85, 0.85, 0.85, 1);


//==============================================================================
// 확인용 선분 하나.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
//==============================================================================
/**
 * @example <caption>선분의 두 끝 읽기</caption>
 * import { Color, Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const line = new Experimental.PhysicsDebugLine3D(Vector3.zero(), Vector3.create(0, 1, 0), new Color(1, 1, 1, 1));
 * console.log(line.end.y);
 */
export class PhysicsDebugLine3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ start; // 한쪽 끝. (월드)
	/** @type { Vector3 } */ end; // 다른 쪽 끝. (월드)
	/** @type { Color } */ color; // 몸 상태 색.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Vector3 } start 한쪽 끝.
	 * @param { Vector3 } end 다른 쪽 끝.
	 * @param { Color } color 색.
	 */
	constructor(start, end, color) {
		super();
		this.start = start;
		this.end = end;
		this.color = color;
	}
}


//==============================================================================
// 확인용 접점 하나.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
//==============================================================================
/**
 * @example <caption>접점 만들기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const contact = new Experimental.PhysicsDebugContact3D(Vector3.zero(), Vector3.create(0, 1, 0), -0.001, 2.5);
 * console.log(contact.separation, contact.impulse);
 */
export class PhysicsDebugContact3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ point; // 접점. (월드)
	/** @type { Vector3 } */ normal; // 법선. (첫 모양에서 둘째 모양으로)
	/** @type { number } */ separation; // 떨어진 거리. (음수면 겹친 깊이)
	/** @type { number } */ impulse; // 지난 하위 걸음의 법선 충격.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Vector3 } point 접점.
	 * @param { Vector3 } normal 법선.
	 * @param { number } separation 떨어진 거리.
	 * @param { number } impulse 법선 충격.
	 */
	constructor(point, normal, separation, impulse) {
		super();
		this.point = point;
		this.normal = normal;
		this.separation = separation;
		this.impulse = impulse;
	}
}


//==============================================================================
// 3D 물리 그리기 도구. (확인용 선분과 접점을 뽑는다, 그리기는 쓰는 쪽이 한다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 공은 세 방향의 원, 캡슐은 두 고리와 옆선과 반구의 호, 상자와 다면체는 모서리, 메시와 높이판은 삼각형의 변이다.
//   이음매는 첫 몸의 중심에서 두 닻을 지나 둘째 몸의 중심까지 잇는다.
//   색은 정적 초록, 운동학 파랑, 동적 주황, 잠든 몸 회색, 센서 하늘색, 이음매 밝은 회색이다.
//==============================================================================
/**
 * @example <caption>월드의 선분과 접점 뽑기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const groundId = world.createBody(new Experimental.BodyDefinition3D());
 * world.createShape(groundId, new Experimental.ShapeDefinition3D(), Experimental.Box3D.makeBox(5, 0.5, 5));
 * const bodyDefinition = new Experimental.BodyDefinition3D();
 * bodyDefinition.type = Experimental.BodyType3D.dynamic;
 * bodyDefinition.position = Vector3.create(0, 1, 0);
 * const boxId = world.createBody(bodyDefinition);
 * world.createShape(boxId, new Experimental.ShapeDefinition3D(), Experimental.Box3D.makeBox(0.5, 0.5, 0.5));
 * world.step(1 / 60, 4);
 * const lines = Experimental.PhysicsDebugDraw3D.buildLines(world);
 * const contacts = Experimental.PhysicsDebugDraw3D.buildContacts(world);
 * console.log(lines.length, contacts.length);
 */
export class PhysicsDebugDraw3D extends Object {
	//==============================================================================
	// 월드의 모든 모양과 이음매를 선분으로. (정적, 몸 칸 차례, 이음매 칸 차례)
	//==============================================================================
	/**
	 * @param { PhysicsWorld3D } world 볼 월드.
	 * @returns { PhysicsDebugLine3D[] } 선분 목록.
	 */
	static buildLines(world) {
		const state = world.getState();
		const triangle = new TriangleWork3D();
		const lineList = [];
		for (const bodyData of state.bodyDataList) {
			if (bodyData === null) {
				continue;
			}
			let bodyColor = DYNAMIC_COLOR;
			if (bodyData.type === BodyType3D.static) {
				bodyColor = STATIC_COLOR;
			}
			else if (bodyData.type === BodyType3D.kinematic) {
				bodyColor = KINEMATIC_COLOR;
			}
			else if (!bodyData.isAwake) {
				bodyColor = SLEEPING_COLOR;
			}
			for (const shapeId of bodyData.shapeIdList) {
				const shapeData = state.shapeDataList[shapeId.getIndex()];
				const color = shapeData.isSensor ? SENSOR_COLOR : bodyColor;
				appendShapeLines(shapeData, bodyData.matrix, color, triangle, lineList);
			}
		}
		for (const jointData of state.jointDataList) {
			if (jointData === null) {
				continue;
			}
			const bodyA = state.bodyDataList[jointData.bodyIndexA];
			const bodyB = state.bodyDataList[jointData.bodyIndexB];
			const centerA = Vector3.create(bodyA.centerX, bodyA.centerY, bodyA.centerZ);
			const centerB = Vector3.create(bodyB.centerX, bodyB.centerY, bodyB.centerZ);
			const anchorA = computeWorldAnchor(bodyA, jointData.localAnchorAX, jointData.localAnchorAY, jointData.localAnchorAZ);
			const anchorB = computeWorldAnchor(bodyB, jointData.localAnchorBX, jointData.localAnchorBY, jointData.localAnchorBZ);
			if (bodyA.type !== BodyType3D.static) {
				lineList.push(new PhysicsDebugLine3D(centerA, anchorA, JOINT_COLOR));
			}
			lineList.push(new PhysicsDebugLine3D(anchorA, anchorB, JOINT_COLOR));
			if (bodyB.type !== BodyType3D.static) {
				lineList.push(new PhysicsDebugLine3D(anchorB, centerB, JOINT_COLOR));
			}
		}
		return lineList;
	}

	//==============================================================================
	// 월드의 접점 모두. (정적, 센서는 뺀다)
	//==============================================================================
	/**
	 * @param { PhysicsWorld3D } world 볼 월드.
	 * @returns { PhysicsDebugContact3D[] } 접점 목록.
	 */
	static buildContacts(world) {
		const state = world.getState();
		const contactList = [];
		for (const contact of state.contactList) {
			if (!contact.isAlive || contact.isSensor) {
				continue;
			}
			for (let manifoldIndex = 0; manifoldIndex < contact.manifoldCount; ++manifoldIndex) {
				const manifold = contact.manifolds[manifoldIndex];
				for (let index = 0; index < manifold.pointCount; ++index) {
					contactList.push(new PhysicsDebugContact3D(
						Vector3.create(manifold.points[index * 3], manifold.points[index * 3 + 1], manifold.points[index * 3 + 2]),
						Vector3.create(manifold.normalX, manifold.normalY, manifold.normalZ),
						manifold.separations[index], manifold.normalImpulses[index]
					));
				}
			}
		}
		return contactList;
	}
}

//==============================================================================
// 몸 기준 닻의 월드 자리. (안에서 쓴다)
//==============================================================================
/**
 * @param { BodyData3D } body
 * @param { number } x
 * @param { number } y
 * @param { number } z
 * @returns { Vector3 }
 */
function computeWorldAnchor(body, x, y, z) {
	const matrix = body.matrix;
	return Vector3.create(
		matrix[0] * x + matrix[1] * y + matrix[2] * z + body.positionX,
		matrix[3] * x + matrix[4] * y + matrix[5] * z + body.positionY,
		matrix[6] * x + matrix[7] * y + matrix[8] * z + body.positionZ
	);
}

//==============================================================================
// 모양 하나의 선분 넣기. (안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } shapeData
 * @param { Float64Array } matrix 몸의 회전 행렬.
 * @param { Color } color
 * @param { TriangleWork3D } triangle
 * @param { PhysicsDebugLine3D[] } lineList
 */
function appendShapeLines(shapeData, matrix, color, triangle, lineList) {
	const shape = shapeData.worldShape;
	if (shapeData.type === ShapeType3D.sphere) {
		const center = Vector3.create(shape.vertices[0], shape.vertices[1], shape.vertices[2]);
		const axisX = Vector3.create(matrix[0], matrix[3], matrix[6]);
		const axisY = Vector3.create(matrix[1], matrix[4], matrix[7]);
		const axisZ = Vector3.create(matrix[2], matrix[5], matrix[8]);
		appendArc(center, axisX, axisY, shape.radius, CIRCLE_SEGMENT_COUNT, color, lineList);
		appendArc(center, axisY, axisZ, shape.radius, CIRCLE_SEGMENT_COUNT, color, lineList);
		appendArc(center, axisZ, axisX, shape.radius, CIRCLE_SEGMENT_COUNT, color, lineList);
		return;
	}
	if (shapeData.type === ShapeType3D.capsule) {
		appendCapsuleLines(shape, color, lineList);
		return;
	}
	if (shapeData.type === ShapeType3D.box || shapeData.type === ShapeType3D.convexHull) {
		const hull = shape.hull;
		for (let edge = 0; edge < hull.edgeCount; ++edge) {
			appendVertexLine(shape.vertices, hull.edgeVertices[edge * 2] * 3, hull.edgeVertices[edge * 2 + 1] * 3, color, lineList);
		}
		return;
	}
	// 메시와 높이판. (나눠 가진 변은 한 번만)
	const triangleCount = shapeData.type === ShapeType3D.triangleMesh ? shapeData.mesh.triangleCount : (shapeData.heightField.columnCount - 1) * (shapeData.heightField.rowCount - 1) * 2;
	for (let index = 0; index < triangleCount; ++index) {
		loadShapeTriangle(shapeData, index, triangle);
		for (let side = 0; side < 3; ++side) {
			let isOwner = triangle.edgeKinds[side] === TRIANGLE_EDGE_BOUNDARY;
			if (shapeData.type === ShapeType3D.triangleMesh) {
				isOwner = isOwner || shapeData.mesh.triangleVertices[index * 3 + side] < shapeData.mesh.triangleVertices[index * 3 + (side + 1) % 3];
			}
			else {
				isOwner = isOwner || index % 2 === 0;
			}
			if (isOwner) {
				appendVertexLine(triangle.vertices, side * 3, (side + 1) % 3 * 3, color, lineList);
			}
		}
	}
}

//==============================================================================
// 꼭짓점 배열의 두 점을 잇는 선분 넣기. (안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } vertices
 * @param { number } start
 * @param { number } end
 * @param { Color } color
 * @param { PhysicsDebugLine3D[] } lineList
 */
function appendVertexLine(vertices, start, end, color, lineList) {
	lineList.push(new PhysicsDebugLine3D(Vector3.create(vertices[start], vertices[start + 1], vertices[start + 2]), Vector3.create(vertices[end], vertices[end + 1], vertices[end + 2]), color));
}

//==============================================================================
// 두 축이 이루는 평면의 호 넣기. (첫 축에서 둘째 축 쪽으로 segmentCount 조각, 안에서 쓴다)
//==============================================================================
/**
 * @param { Vector3 } center
 * @param { Vector3 } axis1
 * @param { Vector3 } axis2
 * @param { number } radius
 * @param { number } segmentCount
 * @param { Color } color
 * @param { PhysicsDebugLine3D[] } lineList
 */
function appendArc(center, axis1, axis2, radius, segmentCount, color, lineList) {
	let previous = computeArcPoint(center, axis1, axis2, radius, 0);
	for (let segment = 1; segment <= segmentCount; ++segment) {
		const next = computeArcPoint(center, axis1, axis2, radius, segment);
		lineList.push(new PhysicsDebugLine3D(previous, next, color));
		previous = next;
	}
}

//==============================================================================
// 원 위의 한 점. (안에서 쓴다)
//==============================================================================
/**
 * @param { Vector3 } center
 * @param { Vector3 } axis1
 * @param { Vector3 } axis2
 * @param { number } radius
 * @param { number } segment
 * @returns { Vector3 }
 */
function computeArcPoint(center, axis1, axis2, radius, segment) {
	const rotation = PhysicsMath2D.computeRotation(2 * System.Math.PI * segment / CIRCLE_SEGMENT_COUNT);
	const along1 = radius * rotation.cosine;
	const along2 = radius * rotation.sine;
	return Vector3.create(center.x + along1 * axis1.x + along2 * axis2.x, center.y + along1 * axis1.y + along2 * axis2.y, center.z + along1 * axis1.z + along2 * axis2.z);
}

//==============================================================================
// 캡슐의 선분 넣기. (안에서 쓴다)
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { Color } color
 * @param { PhysicsDebugLine3D[] } lineList
 */
function appendCapsuleLines(shape, color, lineList) {
	const center1 = Vector3.create(shape.vertices[0], shape.vertices[1], shape.vertices[2]);
	const center2 = Vector3.create(shape.vertices[3], shape.vertices[4], shape.vertices[5]);
	const axisX = center2.x - center1.x;
	const axisY = center2.y - center1.y;
	const axisZ = center2.z - center1.z;
	const length = System.Math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ);
	const axis = Vector3.create(axisX / length, axisY / length, axisZ / length);
	const backward = Vector3.create(-axis.x, -axis.y, -axis.z);
	// 축에 수직인 두 방향.
	const isUpright = System.Math.abs(axis.y) > 0.7;
	const rawX = isUpright ? 0 : axis.z;
	const rawY = isUpright ? -axis.z : 0;
	const rawZ = isUpright ? axis.y : -axis.x;
	const rawLength = System.Math.sqrt(rawX * rawX + rawY * rawY + rawZ * rawZ);
	const side1 = Vector3.create(rawX / rawLength, rawY / rawLength, rawZ / rawLength);
	const side2 = Vector3.create(axis.y * side1.z - axis.z * side1.y, axis.z * side1.x - axis.x * side1.z, axis.x * side1.y - axis.y * side1.x);
	const radius = shape.radius;
	const halfCount = CIRCLE_SEGMENT_COUNT / 2;
	appendArc(center1, side1, side2, radius, CIRCLE_SEGMENT_COUNT, color, lineList);
	appendArc(center2, side1, side2, radius, CIRCLE_SEGMENT_COUNT, color, lineList);
	appendArc(center1, side1, backward, radius, halfCount, color, lineList);
	appendArc(center1, side2, backward, radius, halfCount, color, lineList);
	appendArc(center2, side1, axis, radius, halfCount, color, lineList);
	appendArc(center2, side2, axis, radius, halfCount, color, lineList);
	for (let index = 0; index < 4; ++index) {
		const quarter = index * CIRCLE_SEGMENT_COUNT / 4;
		lineList.push(new PhysicsDebugLine3D(computeArcPoint(center1, side1, side2, radius, quarter), computeArcPoint(center2, side1, side2, radius, quarter), color));
	}
}
