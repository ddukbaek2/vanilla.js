//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { AABB3D } from "../spatial/aabb3d.js";
import { ShapeType3D, Sphere3D, Capsule3D, Box3D, ConvexHull3D, TriangleMesh3D, HeightField3D, createBoxHull } from "./geometry3d.js";
import { HullData3D, computeHullMass } from "./hullbuilder3d.js";
import { ShapeId3D, BodyId3D } from "./physicsid3d.js";
import { isUsableNumber, isUsableRotation, isUsableVector } from "./physicsmath3d.js";
import { DistanceWork3D, computeDistance, computeTriangleBarycentric } from "./distance3d.js";
import { WorldShape3D, CollisionWork3D, setWorldShapeHull, moveWorldShape } from "./narrowphase3d.js";
import { TriangleWork3D, loadMeshTriangle, loadHeightFieldTriangle, queryMeshTriangles, queryHeightFieldTriangles } from "./trianglecollision3d.js";


//==============================================================================
// 충돌 거르기. (분류, 마스크, 무리)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 두 모양은 (A 분류 & B 마스크) 와 (B 분류 & A 마스크) 가 모두 0 이 아닐 때 부딪힌다. 비트는 32 개다. (유니티의 층 32 개와 같은 수)
// - 무리 번호가 0 이 아니고 서로 같으면 분류, 마스크보다 먼저 본다. 양수면 늘 부딪히고 음수면 늘 지나친다. (Box3D 의 groupIndex 와 같은 규칙)
//==============================================================================
/**
 * @example <caption>플레이어와 적만 부딪히게</caption>
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const playerFilter = new Experimental.CollisionFilter3D();
 * playerFilter.categoryBits = 0x0002;
 * playerFilter.maskBits = 0x0004;
 * const enemyFilter = new Experimental.CollisionFilter3D();
 * enemyFilter.categoryBits = 0x0004;
 * enemyFilter.maskBits = 0x0002;
 * console.log(playerFilter.shouldCollide(enemyFilter), playerFilter.shouldCollide(playerFilter));
 */
export class CollisionFilter3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ categoryBits; // 이 모양의 분류 비트. (기본 1)
	/** @type { number } */ maskBits; // 부딪힐 분류 비트. (기본 모두)
	/** @type { number } */ groupIndex; // 무리 번호. (0 이면 쓰지 않는다)

	//==============================================================================
	// 생성. (분류 1, 마스크 모두, 무리 0)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.categoryBits = 1;
		this.maskBits = 0xffffffff;
		this.groupIndex = 0;
	}

	//==============================================================================
	// 복사본 반환.
	//==============================================================================
	/**
	 * @returns { CollisionFilter3D } 같은 값의 새 거르기.
	 */
	clone() {
		const filter = new CollisionFilter3D();
		filter.categoryBits = this.categoryBits;
		filter.maskBits = this.maskBits;
		filter.groupIndex = this.groupIndex;
		return filter;
	}

	//==============================================================================
	// 다른 거르기와 부딪히는지.
	//==============================================================================
	/**
	 * @param { CollisionFilter3D } other 견줄 거르기.
	 * @returns { boolean } 부딪히면 참.
	 */
	shouldCollide(other) {
		return shouldFiltersCollide(this.categoryBits, this.maskBits, this.groupIndex, other.categoryBits, other.maskBits, other.groupIndex);
	}
}

//==============================================================================
// 두 거르기 값이 부딪히는지. (안에서 쓴다)
//==============================================================================
/**
 * @param { number } categoryBitsA
 * @param { number } maskBitsA
 * @param { number } groupIndexA
 * @param { number } categoryBitsB
 * @param { number } maskBitsB
 * @param { number } groupIndexB
 * @returns { boolean }
 */
export function shouldFiltersCollide(categoryBitsA, maskBitsA, groupIndexA, categoryBitsB, maskBitsB, groupIndexB) {
	if (groupIndexA === groupIndexB && groupIndexA !== 0) {
		return groupIndexA > 0;
	}
	return (categoryBitsA & maskBitsB) !== 0 && (categoryBitsB & maskBitsA) !== 0;
}


//==============================================================================
// 질의 거르기. (광선, 겹침 질의가 찾을 모양)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - (모양 분류 & 질의 마스크) 와 (모양 마스크 & 질의 분류) 가 모두 0 이 아닌 모양만 찾는다. (Box3D 의 b2QueryFilter 와 같다)
//==============================================================================
/**
 * @example <caption>2 번 분류만 찾는 질의</caption>
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const queryFilter = new Experimental.QueryFilter3D();
 * queryFilter.maskBits = 0x0002;
 * console.log(queryFilter.categoryBits, queryFilter.maskBits);
 */
export class QueryFilter3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ categoryBits; // 질의의 분류 비트. (기본 1)
	/** @type { number } */ maskBits; // 찾을 분류 비트. (기본 모두)

	//==============================================================================
	// 생성. (분류 1, 마스크 모두)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.categoryBits = 1;
		this.maskBits = 0xffffffff;
	}
}


//==============================================================================
// 모양 정의. (createShape 에 넘기는 값)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
//==============================================================================
/**
 * @example <caption>잘 튀는 센서 아닌 모양</caption>
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const shapeDefinition = new Experimental.ShapeDefinition3D();
 * shapeDefinition.density = 2;
 * shapeDefinition.restitution = 0.8;
 * console.log(shapeDefinition.friction, shapeDefinition.isSensor);
 */
export class ShapeDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ density; // 밀도. (부피당 질량, 기본 1)
	/** @type { number } */ friction; // 마찰 계수. (기본 0.6, 두 모양의 값은 곱의 제곱근으로 섞는다)
	/** @type { number } */ restitution; // 반발 계수. (기본 0, 두 모양의 값은 큰 쪽을 쓴다)
	/** @type { number } */ rollingResistance; // 구름 저항. (보통 0 ~ 1, 기본 0 이면 구르는 공과 캡슐이 평지에서 멈추지 않는다. 두 모양의 값은 큰 쪽을 쓰고, 버티는 돌림힘의 한도는 이 값 x 두 모양의 반지름 가운데 큰 것 x 누르는 힘이다. 반지름은 공과 캡슐만 있다)
	/** @type { CollisionFilter3D } */ filter; // 충돌 거르기.
	/** @type { boolean } */ isSensor; // 센서인지. (부딪히지 않고 겹침 사건만 낸다, 기본 거짓)
	/** @type { boolean } */ enableSensorEvents; // 센서에 들어가고 나갈 때 사건을 낼지. (기본 참)
	/** @type { boolean } */ enableContactEvents; // 닿기 시작과 끝 사건을 낼지. (기본 참)
	/** @type { boolean } */ enableHitEvents; // 세게 부딪힌 사건을 낼지. (기본 거짓, 두 모양 가운데 하나만 켜도 낸다)
	/** @type { any } */ userData; // 사용자 값.

	//==============================================================================
	// 생성. (밀도 1, 마찰 0.6, 반발 0, 구름 저항 0)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.density = 1;
		this.friction = 0.6;
		this.restitution = 0;
		this.rollingResistance = 0;
		this.filter = new CollisionFilter3D();
		this.isSensor = false;
		this.enableSensorEvents = true;
		this.enableContactEvents = true;
		this.enableHitEvents = false;
		this.userData = null;
	}
}


//==============================================================================
// 모양 자료. (월드가 셈에 쓰는 값, 안에서 쓴다)
//==============================================================================
export class ShapeData3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.id = null;
		this.bodyIndex = -1;
		this.type = ShapeType3D.sphere;
		this.geometry = null;
		this.worldShape = new WorldShape3D(); // 볼록 모양의 월드 자리.
		// 메시와 높이판.
		this.mesh = null;
		this.heightField = null;
		this.localBounds = new System.Float64Array(6); // 몸 기준 상자. (최소 셋, 최대 셋)
		this.positionX = 0; // 마지막으로 옮긴 몸 원점.
		this.positionY = 0;
		this.positionZ = 0;
		this.matrix = new System.Float64Array(9); // 마지막으로 옮긴 몸 회전.
		// 재질.
		this.density = 1;
		this.friction = 0.6;
		this.restitution = 0;
		this.rollingResistance = 0;
		this.categoryBits = 1;
		this.maskBits = 0xffffffff;
		this.groupIndex = 0;
		this.isSensor = false;
		this.enableSensorEvents = true;
		this.enableContactEvents = true;
		this.enableHitEvents = false;
		this.userData = null;
		// 넓은 단계.
		this.proxyId = -1;
		this.aabb = new AABB3D();
		this.fatAabb = new AABB3D();
		this.isFilterDirty = false;
	}
}


//==============================================================================
// 모양. (몸에 붙은 충돌 모양 하나)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - PhysicsWorld3D.createShape 로 만들고 getShape(shapeId) 로 얻는다. 직접 만들지 않는다.
//==============================================================================
/**
 * @example <caption>모양의 재질 바꾸기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
 * const bodyId = world.createBody(new Experimental.BodyDefinition3D());
 * const shapeId = world.createShape(bodyId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 2));
 * const shape = world.getShape(shapeId);
 * shape.setFriction(0.2);
 * shape.setRestitution(0.5);
 * console.log(shape.getType() === Experimental.ShapeType3D.sphere, shape.getFriction(), shape.getRestitution());
 */
export class Shape3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { ShapeData3D } */ #data;
	/** @private @type { BodyId3D } */ #bodyId;

	//==============================================================================
	// 생성. (월드가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeData3D } data 모양 자료.
	 * @param { BodyId3D } bodyId 붙은 몸의 아이디.
	 */
	constructor(data, bodyId) {
		super();
		this.#data = data;
		this.#bodyId = bodyId;
	}

	//==============================================================================
	// 모양 자료 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { ShapeData3D }
	 */
	getData() {
		return this.#data;
	}

	//==============================================================================
	// 아이디 반환.
	//==============================================================================
	/**
	 * @returns { ShapeId3D } 이 모양의 아이디.
	 */
	getId() {
		const data = this.getData();
		return data.id;
	}

	//==============================================================================
	// 붙은 몸의 아이디 반환.
	//==============================================================================
	/**
	 * @returns { BodyId3D } 몸 아이디.
	 */
	getBodyId() {
		return this.#bodyId;
	}

	//==============================================================================
	// 모양의 종류 반환.
	//==============================================================================
	/**
	 * @returns { number } ShapeType3D 값.
	 */
	getType() {
		const data = this.getData();
		return data.type;
	}

	//==============================================================================
	// 모양 반환. (몸 기준 좌표, 만들 때 넘긴 것의 복사본)
	//==============================================================================
	/**
	 * @returns { Sphere3D | Capsule3D | Box3D | ConvexHull3D | TriangleMesh3D | HeightField3D } 모양. (다면체, 메시, 높이판은 바뀌지 않는 값이라 같은 객체다)
	 */
	getGeometry() {
		const data = this.getData();
		return copyShapeGeometry(data.geometry);
	}

	//==============================================================================
	// 밀도 반환.
	//==============================================================================
	/**
	 * @returns { number } 밀도.
	 */
	getDensity() {
		const data = this.getData();
		return data.density;
	}

	//==============================================================================
	// 마찰 계수 설정. (다음 걸음부터)
	//==============================================================================
	/**
	 * @param { number } friction 마찰 계수. (0 이상)
	 */
	setFriction(friction) {
		const data = this.getData();
		if (!isUsableNumber(friction)) {
			return;
		}
		data.friction = System.Math.max(0, friction);
	}

	//==============================================================================
	// 마찰 계수 반환.
	//==============================================================================
	/**
	 * @returns { number } 마찰 계수.
	 */
	getFriction() {
		const data = this.getData();
		return data.friction;
	}

	//==============================================================================
	// 반발 계수 설정. (다음 걸음부터)
	//==============================================================================
	/**
	 * @param { number } restitution 반발 계수. (0 이상, 1 이면 튄 속력을 거의 그대로 돌려준다)
	 */
	setRestitution(restitution) {
		const data = this.getData();
		if (!isUsableNumber(restitution)) {
			return;
		}
		data.restitution = System.Math.max(0, restitution);
	}

	//==============================================================================
	// 반발 계수 반환.
	//==============================================================================
	/**
	 * @returns { number } 반발 계수.
	 */
	getRestitution() {
		const data = this.getData();
		return data.restitution;
	}

	//==============================================================================
	// 구름 저항 설정. (다음 걸음부터)
	//==============================================================================
	/**
	 * @param { number } rollingResistance 구름 저항. (0 이상, 보통 0 ~ 1, 공과 캡슐이 닿은 짝에만 걸린다)
	 * @example <caption>평지에서 멈추는 공</caption>
	 * import { Vector3, Quaternion } from "./import.js";
	 * import * as Experimental from "./src/experimental/experimental.js";
	 *
	 * const world = new Experimental.PhysicsWorld3D(new Experimental.WorldDefinition3D(1));
	 * const groundId = world.createBody(new Experimental.BodyDefinition3D());
	 * world.createShape(groundId, new Experimental.ShapeDefinition3D(), Experimental.Box3D.makeOffsetBox(20, 0.5, 20, Vector3.create(0, -0.5, 0), Quaternion.identity()));
	 * const bodyDefinition = new Experimental.BodyDefinition3D();
	 * bodyDefinition.type = Experimental.BodyType3D.dynamic;
	 * bodyDefinition.position = Vector3.create(0, 0.5, 0);
	 * bodyDefinition.linearVelocity = Vector3.create(2, 0, 0);
	 * const ballId = world.createBody(bodyDefinition);
	 * const shapeId = world.createShape(ballId, new Experimental.ShapeDefinition3D(), Experimental.Sphere3D.create(Vector3.zero(), 0.5));
	 * world.getShape(shapeId).setRollingResistance(0.1);
	 * for (let stepIndex = 0; stepIndex < 300; ++stepIndex) {
	 * 	world.step(1 / 60, 4);
	 * }
	 * console.log(world.getBody(ballId).getLinearVelocity().length() < 0.001);
	 */
	setRollingResistance(rollingResistance) {
		const data = this.getData();
		if (!isUsableNumber(rollingResistance)) {
			return;
		}
		data.rollingResistance = System.Math.max(0, rollingResistance);
	}

	//==============================================================================
	// 구름 저항 반환.
	//==============================================================================
	/**
	 * @returns { number } 구름 저항.
	 */
	getRollingResistance() {
		const data = this.getData();
		return data.rollingResistance;
	}

	//==============================================================================
	// 센서인지.
	//==============================================================================
	/**
	 * @returns { boolean } 센서면 참.
	 */
	isSensor() {
		const data = this.getData();
		return data.isSensor;
	}

	//==============================================================================
	// 충돌 거르기 설정. (다음 걸음 앞에서 닿음을 다시 고른다)
	//==============================================================================
	/**
	 * @param { CollisionFilter3D } filter 새 거르기.
	 */
	setFilter(filter) {
		const data = this.getData();
		data.categoryBits = filter.categoryBits >>> 0;
		data.maskBits = filter.maskBits >>> 0;
		data.groupIndex = filter.groupIndex;
		data.isFilterDirty = true;
	}

	//==============================================================================
	// 충돌 거르기 반환. (복사본)
	//==============================================================================
	/**
	 * @returns { CollisionFilter3D } 거르기.
	 */
	getFilter() {
		const data = this.getData();
		const filter = new CollisionFilter3D();
		filter.categoryBits = data.categoryBits;
		filter.maskBits = data.maskBits;
		filter.groupIndex = data.groupIndex;
		return filter;
	}

	//==============================================================================
	// 사용자 값 설정.
	//==============================================================================
	/**
	 * @param { any } userData 사용자 값.
	 */
	setUserData(userData) {
		const data = this.getData();
		data.userData = userData;
	}

	//==============================================================================
	// 사용자 값 반환.
	//==============================================================================
	/**
	 * @returns { any } 사용자 값.
	 */
	getUserData() {
		const data = this.getData();
		return data.userData;
	}

	//==============================================================================
	// 월드 좌표의 경계 상자 반환. (마지막 걸음의 자리, 복사본)
	//==============================================================================
	/**
	 * @returns { AABB3D } 경계 상자.
	 */
	getAabb() {
		const data = this.getData();
		return data.aabb.clone();
	}

	//==============================================================================
	// 월드 점에서 이 모양까지 가장 가까운 점 반환. (마지막 걸음의 자리)
	//==============================================================================
	/**
	 * @param { Vector3 } worldPoint 월드 점.
	 * @returns { Vector3 } 모양의 겉이나 속의 점. (점이 모양 속이면 그 점, 메시와 높이판은 겉면만 본다)
	 */
	getClosestPoint(worldPoint) {
		const data = this.getData();
		const work = new CollisionWork3D();
		const triangle = new TriangleWork3D();
		findClosestPointOnShape(data, worldPoint.x, worldPoint.y, worldPoint.z, System.Number.MAX_VALUE, triangle, work.distance);
		return Vector3.create(work.distance.pointAX, work.distance.pointAY, work.distance.pointAZ);
	}
}

//==============================================================================
// 모양의 복사본 만들기. (바뀌지 않는 다면체, 메시, 높이판은 그대로 돌려준다, 안에서 쓴다)
//==============================================================================
/**
 * @param { object } geometry
 * @returns { object }
 */
export function copyShapeGeometry(geometry) {
	if (geometry instanceof Sphere3D) {
		return Sphere3D.create(geometry.center, geometry.radius);
	}
	if (geometry instanceof Capsule3D) {
		return Capsule3D.create(geometry.center1, geometry.center2, geometry.radius);
	}
	if (geometry instanceof Box3D) {
		return Box3D.makeOffsetBox(geometry.halfWidth, geometry.halfHeight, geometry.halfDepth, geometry.center, geometry.rotation);
	}
	return geometry;
}

//==============================================================================
// 모양 자료에 모양을 넣기. (받을 수 없는 모양이면 거짓, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { object } geometry
 * @returns { boolean }
 */
export function setShapeGeometry(data, geometry) {
	if (geometry instanceof Sphere3D) {
		if (!(geometry.radius > 0) || !isUsableNumber(geometry.radius) || !isUsableVector(geometry.center)) {
			return false;
		}
		setRoundGeometry(data, ShapeType3D.sphere, geometry.center, geometry.center, geometry.radius);
	}
	else if (geometry instanceof Capsule3D) {
		if (!(geometry.radius > 0) || !isUsableNumber(geometry.radius) || !isUsableVector(geometry.center1) || !isUsableVector(geometry.center2)) {
			return false;
		}
		const isPoint = geometry.center1.x === geometry.center2.x && geometry.center1.y === geometry.center2.y && geometry.center1.z === geometry.center2.z;
		setRoundGeometry(data, isPoint ? ShapeType3D.sphere : ShapeType3D.capsule, geometry.center1, geometry.center2, geometry.radius);
	}
	else if (geometry instanceof Box3D) {
		if (!(geometry.halfWidth > 0) || !(geometry.halfHeight > 0) || !(geometry.halfDepth > 0)) {
			return false;
		}
		if (!isUsableNumber(geometry.halfWidth) || !isUsableNumber(geometry.halfHeight) || !isUsableNumber(geometry.halfDepth) || !isUsableVector(geometry.center) || !isUsableRotation(geometry.rotation)) {
			return false;
		}
		data.type = ShapeType3D.box;
		const hull = createBoxHull(geometry);
		setWorldShapeHull(data.worldShape, ShapeType3D.box, hull, 0);
		data.worldShape.halfWidth = geometry.halfWidth;
		data.worldShape.halfHeight = geometry.halfHeight;
		data.worldShape.halfDepth = geometry.halfDepth;
	}
	else if (geometry instanceof ConvexHull3D) {
		data.type = ShapeType3D.convexHull;
		setWorldShapeHull(data.worldShape, ShapeType3D.convexHull, geometry.getHullData(), 0);
	}
	else if (geometry instanceof TriangleMesh3D) {
		data.type = ShapeType3D.triangleMesh;
		data.mesh = geometry.getMeshData();
		for (let index = 0; index < 6; ++index) {
			data.localBounds[index] = data.mesh.nodeBounds[index];
		}
	}
	else if (geometry instanceof HeightField3D) {
		data.type = ShapeType3D.heightField;
		data.heightField = geometry.getHeightFieldData();
		data.localBounds[0] = 0;
		data.localBounds[1] = data.heightField.minimumHeight;
		data.localBounds[2] = 0;
		data.localBounds[3] = (data.heightField.columnCount - 1) * data.heightField.cellWidth;
		data.localBounds[4] = data.heightField.maximumHeight;
		data.localBounds[5] = (data.heightField.rowCount - 1) * data.heightField.cellDepth;
	}
	else {
		return false;
	}
	data.geometry = copyShapeGeometry(geometry);
	return true;
}

//==============================================================================
// 공과 캡슐 넣기. (점 하나나 둘의 다면체 자료로 둔다, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } type
 * @param { Vector3 } center1
 * @param { Vector3 } center2
 * @param { number } radius
 */
function setRoundGeometry(data, type, center1, center2, radius) {
	data.type = type;
	const hull = new HullData3D();
	const count = type === ShapeType3D.sphere ? 1 : 2;
	const vertices = new System.Float64Array(count * 3);
	vertices[0] = center1.x;
	vertices[1] = center1.y;
	vertices[2] = center1.z;
	if (count === 2) {
		vertices[3] = center2.x;
		vertices[4] = center2.y;
		vertices[5] = center2.z;
	}
	hull.vertexCount = count;
	hull.vertices = vertices;
	setWorldShapeHull(data.worldShape, type, hull, radius);
}

//==============================================================================
// 모양의 질량. ([질량, 중심 xyz, 중심에 대한 xx yy zz xy xz yz], 메시와 높이판은 0, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @returns { number[] }
 */
export function computeShapeMass(data) {
	const shape = data.worldShape;
	const density = data.density;
	if (data.type === ShapeType3D.triangleMesh || data.type === ShapeType3D.heightField) {
		return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
	}
	const vertices = shape.hull.vertices;
	const radius = shape.radius;
	if (data.type === ShapeType3D.sphere) {
		const mass = density * (4 / 3) * System.Math.PI * radius * radius * radius;
		const inertia = 0.4 * mass * radius * radius;
		return [mass, vertices[0], vertices[1], vertices[2], inertia, inertia, inertia, 0, 0, 0];
	}
	if (data.type === ShapeType3D.capsule) {
		// 원기둥과 반구 둘. (축을 따라, 축에 수직으로)
		const axisX = vertices[3] - vertices[0];
		const axisY = vertices[4] - vertices[1];
		const axisZ = vertices[5] - vertices[2];
		const length = System.Math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ);
		const cylinderMass = density * System.Math.PI * radius * radius * length;
		const sphereMass = density * (4 / 3) * System.Math.PI * radius * radius * radius;
		const axial = 0.5 * cylinderMass * radius * radius + 0.4 * sphereMass * radius * radius;
		const lateral = cylinderMass * (length * length / 12 + 0.25 * radius * radius) + sphereMass * (0.4 * radius * radius + 0.375 * radius * length + 0.25 * length * length);
		const unitX = axisX / length;
		const unitY = axisY / length;
		const unitZ = axisZ / length;
		const difference = axial - lateral;
		return [
			cylinderMass + sphereMass, 0.5 * (vertices[0] + vertices[3]), 0.5 * (vertices[1] + vertices[4]), 0.5 * (vertices[2] + vertices[5]),
			lateral + difference * unitX * unitX, lateral + difference * unitY * unitY, lateral + difference * unitZ * unitZ,
			difference * unitX * unitY, difference * unitX * unitZ, difference * unitY * unitZ,
		];
	}
	const massData = computeHullMass(shape.hull);
	for (let index = 0; index < 10; ++index) {
		if (index === 0 || index > 3) {
			massData[index] = massData[index] * density;
		}
	}
	return massData;
}

//==============================================================================
// 모양을 몸 자리로 옮기고 월드 상자를 고치기. (안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } positionX
 * @param { number } positionY
 * @param { number } positionZ
 * @param { Float64Array } matrix
 */
export function moveShape(data, positionX, positionY, positionZ, matrix) {
	if (data.type === ShapeType3D.triangleMesh || data.type === ShapeType3D.heightField) {
		data.positionX = positionX;
		data.positionY = positionY;
		data.positionZ = positionZ;
		for (let index = 0; index < 9; ++index) {
			data.matrix[index] = matrix[index];
		}
		const bounds = data.localBounds;
		const centerX = 0.5 * (bounds[0] + bounds[3]);
		const centerY = 0.5 * (bounds[1] + bounds[4]);
		const centerZ = 0.5 * (bounds[2] + bounds[5]);
		const extentX = 0.5 * (bounds[3] - bounds[0]);
		const extentY = 0.5 * (bounds[4] - bounds[1]);
		const extentZ = 0.5 * (bounds[5] - bounds[2]);
		const worldX = matrix[0] * centerX + matrix[1] * centerY + matrix[2] * centerZ + positionX;
		const worldY = matrix[3] * centerX + matrix[4] * centerY + matrix[5] * centerZ + positionY;
		const worldZ = matrix[6] * centerX + matrix[7] * centerY + matrix[8] * centerZ + positionZ;
		const worldExtentX = System.Math.abs(matrix[0]) * extentX + System.Math.abs(matrix[1]) * extentY + System.Math.abs(matrix[2]) * extentZ;
		const worldExtentY = System.Math.abs(matrix[3]) * extentX + System.Math.abs(matrix[4]) * extentY + System.Math.abs(matrix[5]) * extentZ;
		const worldExtentZ = System.Math.abs(matrix[6]) * extentX + System.Math.abs(matrix[7]) * extentY + System.Math.abs(matrix[8]) * extentZ;
		data.aabb.set(worldX - worldExtentX, worldY - worldExtentY, worldZ - worldExtentZ, worldX + worldExtentX, worldY + worldExtentY, worldZ + worldExtentZ);
		return;
	}
	const shape = data.worldShape;
	moveWorldShape(shape, positionX, positionY, positionZ, matrix);
	writeWorldShapeBounds(shape, data.aabb);
}

//==============================================================================
// 월드로 옮긴 볼록 모양의 상자 쓰기. (안에서 쓴다)
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { AABB3D } aabb
 */
export function writeWorldShapeBounds(shape, aabb) {
	const vertices = shape.vertices;
	let minX = vertices[0];
	let minY = vertices[1];
	let minZ = vertices[2];
	let maxX = vertices[0];
	let maxY = vertices[1];
	let maxZ = vertices[2];
	for (let index = 1; index < shape.vertexCount; ++index) {
		const x = vertices[index * 3];
		const y = vertices[index * 3 + 1];
		const z = vertices[index * 3 + 2];
		if (x < minX) {
			minX = x;
		}
		if (y < minY) {
			minY = y;
		}
		if (z < minZ) {
			minZ = z;
		}
		if (x > maxX) {
			maxX = x;
		}
		if (y > maxY) {
			maxY = y;
		}
		if (z > maxZ) {
			maxZ = z;
		}
	}
	const radius = shape.radius;
	aabb.set(minX - radius, minY - radius, minZ - radius, maxX + radius, maxY + radius, maxZ + radius);
}

//==============================================================================
// 몸 기준 점에서 모양의 가장 먼 곳까지의 거리. (안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } centerX
 * @param { number } centerY
 * @param { number } centerZ
 * @returns { number }
 */
export function computeShapeExtent(data, centerX, centerY, centerZ) {
	let maximumSquared = 0;
	if (data.type === ShapeType3D.triangleMesh || data.type === ShapeType3D.heightField) {
		for (let corner = 0; corner < 8; ++corner) {
			const x = data.localBounds[(corner & 1) !== 0 ? 3 : 0] - centerX;
			const y = data.localBounds[(corner & 2) !== 0 ? 4 : 1] - centerY;
			const z = data.localBounds[(corner & 4) !== 0 ? 5 : 2] - centerZ;
			maximumSquared = System.Math.max(maximumSquared, x * x + y * y + z * z);
		}
		return System.Math.sqrt(maximumSquared);
	}
	const hull = data.worldShape.hull;
	for (let index = 0; index < hull.vertexCount; ++index) {
		const x = hull.vertices[index * 3] - centerX;
		const y = hull.vertices[index * 3 + 1] - centerY;
		const z = hull.vertices[index * 3 + 2] - centerZ;
		maximumSquared = System.Math.max(maximumSquared, x * x + y * y + z * z);
	}
	return System.Math.sqrt(maximumSquared) + data.worldShape.radius;
}

//==============================================================================
// 모양 속에 드는 공의 반지름. (얇은 것을 뚫을 만큼 빠른지 볼 때 쓴다, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @returns { number }
 */
export function computeShapeCoreRadius(data) {
	if (data.type === ShapeType3D.sphere || data.type === ShapeType3D.capsule) {
		return data.worldShape.radius;
	}
	if (data.type === ShapeType3D.triangleMesh || data.type === ShapeType3D.heightField) {
		return System.Number.MAX_VALUE;
	}
	const shape = data.worldShape;
	const hull = shape.hull;
	let minimum = System.Number.MAX_VALUE;
	for (let face = 0; face < hull.faceCount; ++face) {
		const distance = hull.faceOffsets[face] - (hull.faceNormals[face * 3] * shape.localCenterX + hull.faceNormals[face * 3 + 1] * shape.localCenterY + hull.faceNormals[face * 3 + 2] * shape.localCenterZ);
		minimum = System.Math.min(minimum, distance);
	}
	return minimum;
}

//==============================================================================
// 월드 상자와 겹치는 메시, 높이판 삼각형 찾기. (번호를 triangle.triangleList 에, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } minX
 * @param { number } minY
 * @param { number } minZ
 * @param { number } maxX
 * @param { number } maxY
 * @param { number } maxZ
 * @param { TriangleWork3D } triangle
 */
export function queryShapeTriangles(data, minX, minY, minZ, maxX, maxY, maxZ, triangle) {
	// 월드 상자를 몸 기준 상자로. (돌린 만큼 넉넉하게)
	const matrix = data.matrix;
	const centerX = 0.5 * (minX + maxX) - data.positionX;
	const centerY = 0.5 * (minY + maxY) - data.positionY;
	const centerZ = 0.5 * (minZ + maxZ) - data.positionZ;
	const extentX = 0.5 * (maxX - minX);
	const extentY = 0.5 * (maxY - minY);
	const extentZ = 0.5 * (maxZ - minZ);
	const localX = matrix[0] * centerX + matrix[3] * centerY + matrix[6] * centerZ;
	const localY = matrix[1] * centerX + matrix[4] * centerY + matrix[7] * centerZ;
	const localZ = matrix[2] * centerX + matrix[5] * centerY + matrix[8] * centerZ;
	const localExtentX = System.Math.abs(matrix[0]) * extentX + System.Math.abs(matrix[3]) * extentY + System.Math.abs(matrix[6]) * extentZ;
	const localExtentY = System.Math.abs(matrix[1]) * extentX + System.Math.abs(matrix[4]) * extentY + System.Math.abs(matrix[7]) * extentZ;
	const localExtentZ = System.Math.abs(matrix[2]) * extentX + System.Math.abs(matrix[5]) * extentY + System.Math.abs(matrix[8]) * extentZ;
	if (data.type === ShapeType3D.triangleMesh) {
		queryMeshTriangles(triangle, data.mesh, localX - localExtentX, localY - localExtentY, localZ - localExtentZ, localX + localExtentX, localY + localExtentY, localZ + localExtentZ);
	}
	else {
		queryHeightFieldTriangles(triangle, data.heightField, localX - localExtentX, localY - localExtentY, localZ - localExtentZ, localX + localExtentX, localY + localExtentY, localZ + localExtentZ);
	}
}

//==============================================================================
// 메시나 높이판의 삼각형을 월드로 옮기기. (안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } index
 * @param { TriangleWork3D } triangle
 */
export function loadShapeTriangle(data, index, triangle) {
	if (data.type === ShapeType3D.triangleMesh) {
		loadMeshTriangle(triangle, data.mesh, index, data.positionX, data.positionY, data.positionZ, data.matrix);
	}
	else {
		loadHeightFieldTriangle(triangle, data.heightField, index, data.positionX, data.positionY, data.positionZ, data.matrix);
	}
}

//==============================================================================
// 월드 점에서 모양까지 가장 가까운 점 찾기. (답은 work 의 distance, normal, pointA, 모양에서 점으로, 안에서 쓴다)
// - 점이 볼록 모양 속이면 distance 는 0 이고 pointA 는 그 점이다. maximumDistance 안에 없으면 거짓이다.
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } pointX
 * @param { number } pointY
 * @param { number } pointZ
 * @param { number } maximumDistance
 * @param { TriangleWork3D } triangle
 * @param { DistanceWork3D } work
 * @returns { boolean }
 */
export function findClosestPointOnShape(data, pointX, pointY, pointZ, maximumDistance, triangle, work) {
	if (data.type === ShapeType3D.triangleMesh || data.type === ShapeType3D.heightField) {
		let bestDistance = maximumDistance;
		let isFound = false;
		let bestX = 0;
		let bestY = 0;
		let bestZ = 0;
		// 가까운 데부터 넓혀 가며 찾는다.
		const bounds = data.aabb;
		const farX = System.Math.max(System.Math.abs(pointX - bounds.minX), System.Math.abs(pointX - bounds.maxX));
		const farY = System.Math.max(System.Math.abs(pointY - bounds.minY), System.Math.abs(pointY - bounds.maxY));
		const farZ = System.Math.max(System.Math.abs(pointZ - bounds.minZ), System.Math.abs(pointZ - bounds.maxZ));
		const farthest = System.Math.min(maximumDistance, farX + farY + farZ);
		let reach = System.Math.min(farthest, 0.0625 * (farX + farY + farZ));
		for (let pass = 0; pass < 8; ++pass) {
			queryShapeTriangles(data, pointX - reach, pointY - reach, pointZ - reach, pointX + reach, pointY + reach, pointZ + reach, triangle);
			const triangleCount = triangle.triangleList.length;
			for (let listIndex = 0; listIndex < triangleCount; ++listIndex) {
				loadShapeTriangle(data, triangle.triangleList[listIndex], triangle);
				const vertices = triangle.vertices;
				const weights = triangle.barycentric;
				computeTriangleBarycentric(vertices[0] - pointX, vertices[1] - pointY, vertices[2] - pointZ, vertices[3] - pointX, vertices[4] - pointY, vertices[5] - pointZ, vertices[6] - pointX, vertices[7] - pointY, vertices[8] - pointZ, weights);
				const closestX = weights[0] * vertices[0] + weights[1] * vertices[3] + weights[2] * vertices[6];
				const closestY = weights[0] * vertices[1] + weights[1] * vertices[4] + weights[2] * vertices[7];
				const closestZ = weights[0] * vertices[2] + weights[1] * vertices[5] + weights[2] * vertices[8];
				const deltaX = pointX - closestX;
				const deltaY = pointY - closestY;
				const deltaZ = pointZ - closestZ;
				const distance = System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);
				if (distance < bestDistance || (!isFound && distance <= bestDistance)) {
					bestDistance = distance;
					isFound = true;
					bestX = closestX;
					bestY = closestY;
					bestZ = closestZ;
				}
			}
			if ((isFound && bestDistance <= reach) || reach >= farthest) {
				break;
			}
			reach = System.Math.min(farthest, 2 * reach);
		}
		if (!isFound) {
			return false;
		}
		writeClosestResult(work, bestX, bestY, bestZ, pointX, pointY, pointZ, bestDistance);
		return true;
	}
	const shape = data.worldShape;
	const point = triangle.scratchNormal;
	point[0] = pointX;
	point[1] = pointY;
	point[2] = pointZ;
	computeDistance(shape.vertices, shape.vertexCount, point, 1, 0, 0, 0, work);
	if (work.distance <= shape.radius) {
		writeClosestResult(work, pointX, pointY, pointZ, pointX, pointY, pointZ, 0);
		return true;
	}
	const distance = work.distance - shape.radius;
	if (distance > maximumDistance) {
		return false;
	}
	writeClosestResult(work, work.pointAX + shape.radius * work.normalX, work.pointAY + shape.radius * work.normalY, work.pointAZ + shape.radius * work.normalZ, pointX, pointY, pointZ, distance);
	return true;
}

//==============================================================================
// 가장 가까운 점의 답 쓰기. (안에서 쓴다)
//==============================================================================
/**
 * @param { DistanceWork3D } work
 * @param { number } closestX
 * @param { number } closestY
 * @param { number } closestZ
 * @param { number } pointX
 * @param { number } pointY
 * @param { number } pointZ
 * @param { number } distance
 */
function writeClosestResult(work, closestX, closestY, closestZ, pointX, pointY, pointZ, distance) {
	work.pointAX = closestX;
	work.pointAY = closestY;
	work.pointAZ = closestZ;
	work.pointBX = pointX;
	work.pointBY = pointY;
	work.pointBZ = pointZ;
	work.distance = distance;
	const scale = distance > 0 ? 1 / distance : 0;
	work.normalX = (pointX - closestX) * scale;
	work.normalY = (pointY - closestY) * scale;
	work.normalZ = (pointZ - closestZ) * scale;
}
