//==============================================================================
// 포함 모듈 목록.
//==============================================================================
// 옮긴 원문: Box2D 3 의 셈에서 옮김, MIT, THIRD_PARTY_LICENSES.md
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector2 } from "../base/vector2.js";
import { AABB2D } from "../base/aabb2d.js";
import { isUsableNumber, isUsableVector2D } from "../base/physicsmath2d.js";
import { PHYSICS2D_MAXIMUM_POLYGON_VERTICES, ShapeType2D, Circle2D, Capsule2D, Segment2D, Polygon2D } from "./geometry2d.js";
import { ShapeId2D, BodyId2D } from "./physicsid2d.js";
import { WorldShape2D, fillWorldShape } from "./narrowphase2d.js";


//==============================================================================
// 충돌 거르기. (분류, 마스크, 무리)
// - 두 모양은 (A 분류 & B 마스크) 와 (B 분류 & A 마스크) 가 모두 0 이 아닐 때 부딪힌다. 비트는 32 개다. (유니티 2D 의 층 32 개와 같은 수)
// - 무리 번호가 0 이 아니고 서로 같으면 분류, 마스크보다 먼저 본다. 양수면 늘 부딪히고 음수면 늘 지나친다. (Box2D 의 groupIndex 와 같은 규칙)
//==============================================================================
/**
 * @example <caption>플레이어와 적만 부딪히게</caption>
 * import { CollisionFilter2D } from "./vanilla.js";
 *
 * const playerFilter = new CollisionFilter2D();
 * playerFilter.categoryBits = 0x0002;
 * playerFilter.maskBits = 0x0004;
 * const enemyFilter = new CollisionFilter2D();
 * enemyFilter.categoryBits = 0x0004;
 * enemyFilter.maskBits = 0x0002;
 * console.log(playerFilter.shouldCollide(enemyFilter), playerFilter.shouldCollide(playerFilter));
 */
export class CollisionFilter2D extends Object {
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
	 * @returns { CollisionFilter2D } 같은 값의 새 거르기.
	 */
	clone() {
		const filter = new CollisionFilter2D();
		filter.categoryBits = this.categoryBits;
		filter.maskBits = this.maskBits;
		filter.groupIndex = this.groupIndex;
		return filter;
	}

	//==============================================================================
	// 다른 거르기와 부딪히는지.
	//==============================================================================
	/**
	 * @param { CollisionFilter2D } other 견줄 거르기.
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
// - (모양 분류 & 질의 마스크) 와 (모양 마스크 & 질의 분류) 가 모두 0 이 아닌 모양만 찾는다. (Box2D 의 b2QueryFilter 와 같다)
//==============================================================================
/**
 * @example <caption>2 번 분류만 찾는 질의</caption>
 * import { QueryFilter2D } from "./vanilla.js";
 *
 * const queryFilter = new QueryFilter2D();
 * queryFilter.maskBits = 0x0002;
 * console.log(queryFilter.categoryBits, queryFilter.maskBits);
 */
export class QueryFilter2D extends Object {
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
//==============================================================================
/**
 * @example <caption>잘 튀는 센서 아닌 모양</caption>
 * import { ShapeDefinition2D } from "./vanilla.js";
 *
 * const shapeDefinition = new ShapeDefinition2D();
 * shapeDefinition.density = 2;
 * shapeDefinition.restitution = 0.8;
 * console.log(shapeDefinition.friction, shapeDefinition.isSensor);
 */
export class ShapeDefinition2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ density; // 밀도. (넓이당 질량, 기본 1)
	/** @type { number } */ friction; // 마찰 계수. (기본 0.6, 두 모양의 값은 곱의 제곱근으로 섞는다)
	/** @type { number } */ restitution; // 반발 계수. (기본 0, 두 모양의 값은 큰 쪽을 쓴다)
	/** @type { number } */ rollingResistance; // 구름 저항. (보통 0 ~ 1, 기본 0 이면 구르는 원과 캡슐이 평지에서 멈추지 않는다. 두 모양의 값은 큰 쪽을 쓰고, 버티는 돌림힘의 한도는 이 값 x 두 모양의 반지름 가운데 큰 것 x 누르는 힘이다. 반지름은 원, 캡슐, 모서리가 둥근 다각형에 있다)
	/** @type { number } */ surfaceSpeed; // 표면 속도. (컨베이어 벨트, 초당 길이, 기본 0. 양수면 겉면이 화면에서 시계 방향으로 돌아 윗면이 오른쪽으로 간다)
	/** @type { CollisionFilter2D } */ filter; // 충돌 거르기.
	/** @type { boolean } */ isOneWay; // 한쪽만 막는 발판인지. (기본 거짓, oneWayDirection 쪽에서 온 것만 받치고 나머지는 지나간다)
	/** @type { Vector2 } */ oneWayDirection; // 한쪽만 막는 발판이 받치는 쪽. (몸 기준 방향, 기본 (0, -1) 은 화면의 위)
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
		this.surfaceSpeed = 0;
		this.filter = new CollisionFilter2D();
		this.isOneWay = false;
		this.oneWayDirection = Vector2.create(0, -1);
		this.isSensor = false;
		this.enableSensorEvents = true;
		this.enableContactEvents = true;
		this.enableHitEvents = false;
		this.userData = null;
	}
}


//==============================================================================
// 사슬 정의. (createChain 에 넘기는 값, 이은 선분들)
// - 점 i 와 i + 1 을 잇는 선분 모양을 하나씩 만든다. isLoop 면 마지막 점과 첫 점도 잇는다. (땅의 굴곡, 방의 벽)
// - 이웃한 선분을 서로 알아서 평평하거나 오목한 이음매에 걸려 튀지 않는다. (Box2D 의 유령 꼭짓점과 같은 뜻)
// - 처음에는 양쪽을 막는다. isOneSided 면 앞면에서 온 것만 막고 뒤에서 온 것은 지나간다. 점을 왼쪽에서 오른쪽으로 적으면 앞면이 화면의 위다.
//==============================================================================
/**
 * @example <caption>굽은 땅 사슬</caption>
 * import { ChainDefinition2D, Vector2 } from "./vanilla.js";
 *
 * const chainDefinition = new ChainDefinition2D();
 * chainDefinition.points = [Vector2.create(0, 300), Vector2.create(200, 320), Vector2.create(400, 300)];
 * console.log(chainDefinition.points.length, chainDefinition.isLoop);
 */
export class ChainDefinition2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector2[] } */ points; // 점들. (몸 기준, 2 개 이상)
	/** @type { boolean } */ isLoop; // 끝과 처음을 이을지. (기본 거짓)
	/** @type { boolean } */ isOneSided; // 앞면만 막을지. (기본 거짓)
	/** @type { number } */ friction; // 마찰 계수. (기본 0.6)
	/** @type { number } */ restitution; // 반발 계수. (기본 0)
	/** @type { number } */ rollingResistance; // 구름 저항. (기본 0, ShapeDefinition2D 와 같다)
	/** @type { number } */ surfaceSpeed; // 표면 속도. (기본 0, 양수면 앞면이 점을 적은 차례로 간다)
	/** @type { CollisionFilter2D } */ filter; // 충돌 거르기.
	/** @type { any } */ userData; // 사용자 값. (선분마다 같은 값)

	//==============================================================================
	// 생성. (점 없음)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.points = [];
		this.isLoop = false;
		this.isOneSided = false;
		this.friction = 0.6;
		this.restitution = 0;
		this.rollingResistance = 0;
		this.surfaceSpeed = 0;
		this.filter = new CollisionFilter2D();
		this.userData = null;
	}
}


//==============================================================================
// 모양 자료. (월드가 셈에 쓰는 값, 안에서 쓴다)
//==============================================================================
export class ShapeData2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.id = null;
		this.bodyIndex = -1;
		this.type = ShapeType2D.circle;
		// 원.
		this.centerX = 0;
		this.centerY = 0;
		// 다각형 꼴. (캡슐과 선분은 꼭짓점 2 개)
		this.count = 0;
		this.vertexX = [0, 0, 0, 0, 0, 0, 0, 0];
		this.vertexY = [0, 0, 0, 0, 0, 0, 0, 0];
		this.normalX = [0, 0, 0, 0, 0, 0, 0, 0];
		this.normalY = [0, 0, 0, 0, 0, 0, 0, 0];
		this.radius = 0;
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
		this.surfaceSpeed = 0;
		// 한쪽만 막는 발판. (방향은 몸 기준 단위 벡터)
		this.isOneWay = false;
		this.oneWayX = 0;
		this.oneWayY = -1;
		// 사슬의 선분. (이웃한 점, 몸 기준)
		this.isChain = false;
		this.isOneSided = false;
		this.hasPrevious = false;
		this.previousX = 0;
		this.previousY = 0;
		this.hasNext = false;
		this.nextX = 0;
		this.nextY = 0;
		this.userData = null;
		// 넓은 단계.
		this.proxyId = -1;
		this.worldShape = new WorldShape2D(); // 지금 자리의 모양.
		this.aabb = new AABB2D();
		this.fatAabb = new AABB2D();
		this.isFilterDirty = false;
		this.isSurfaceDirty = false; // 표면 속도나 한쪽 막기가 바뀌었는지. (닿은 몸을 깨운다)
	}
}


//==============================================================================
// 모양. (몸에 붙은 충돌 모양 하나)
// - PhysicsWorld2D.createShape 로 만들고 getShape(shapeId) 로 얻는다. 직접 만들지 않는다.
//==============================================================================
/**
 * @example <caption>모양의 재질 바꾸기</caption>
 * import { BodyDefinition2D, Circle2D, PhysicsWorld2D, ShapeDefinition2D, ShapeType2D, Vector2, WorldDefinition2D } from "./vanilla.js";
 *
 * const world = new PhysicsWorld2D(new WorldDefinition2D(1));
 * const bodyId = world.createBody(new BodyDefinition2D());
 * const shapeId = world.createShape(bodyId, new ShapeDefinition2D(), Circle2D.create(Vector2.zero(), 2));
 * const shape = world.getShape(shapeId);
 * shape.setFriction(0.2);
 * shape.setRestitution(0.5);
 * console.log(shape.getType() === ShapeType2D.circle, shape.getFriction(), shape.getRestitution());
 */
export class Shape2D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { ShapeData2D } */ #data;
	/** @private @type { BodyId2D } */ #bodyId;

	//==============================================================================
	// 생성. (월드가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { ShapeData2D } data 모양 자료.
	 * @param { BodyId2D } bodyId 붙은 몸의 아이디.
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
	 * @returns { ShapeData2D }
	 */
	getData() {
		return this.#data;
	}

	//==============================================================================
	// 아이디 반환.
	//==============================================================================
	/**
	 * @returns { ShapeId2D } 이 모양의 아이디.
	 */
	getId() {
		const data = this.getData();
		return data.id;
	}

	//==============================================================================
	// 붙은 몸의 아이디 반환.
	//==============================================================================
	/**
	 * @returns { BodyId2D } 몸 아이디.
	 */
	getBodyId() {
		return this.#bodyId;
	}

	//==============================================================================
	// 모양의 종류 반환.
	//==============================================================================
	/**
	 * @returns { number } ShapeType2D 값.
	 */
	getType() {
		const data = this.getData();
		return data.type;
	}

	//==============================================================================
	// 모양 반환. (몸 기준 좌표의 새 Circle2D, Capsule2D, Segment2D, Polygon2D)
	//==============================================================================
	/**
	 * @returns { Circle2D | Capsule2D | Segment2D | Polygon2D } 모양의 복사본.
	 */
	getGeometry() {
		const data = this.getData();
		if (data.type === ShapeType2D.circle) {
			const center = Vector2.create(data.centerX, data.centerY);
			return Circle2D.create(center, data.radius);
		}
		if (data.type === ShapeType2D.capsule) {
			const center1 = Vector2.create(data.vertexX[0], data.vertexY[0]);
			const center2 = Vector2.create(data.vertexX[1], data.vertexY[1]);
			return Capsule2D.create(center1, center2, data.radius);
		}
		if (data.type === ShapeType2D.segment) {
			const point1 = Vector2.create(data.vertexX[0], data.vertexY[0]);
			const point2 = Vector2.create(data.vertexX[1], data.vertexY[1]);
			return Segment2D.create(point1, point2);
		}
		const polygon = new Polygon2D();
		polygon.vertices = [];
		polygon.normals = [];
		for (let index = 0; index < data.count; ++index) {
			polygon.vertices.push(Vector2.create(data.vertexX[index], data.vertexY[index]));
			polygon.normals.push(Vector2.create(data.normalX[index], data.normalY[index]));
		}
		polygon.centroid = Polygon2D.computeCentroid(polygon.vertices);
		polygon.radius = data.radius;
		return polygon;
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
	 * @param { number } rollingResistance 구름 저항. (0 이상, 보통 0 ~ 1, 원과 캡슐처럼 반지름이 있는 모양이 닿은 짝에만 걸린다)
	 * @example <caption>평지에서 멈추는 공</caption>
	 * import { BodyDefinition2D, BodyType2D, Circle2D, PhysicsWorld2D, Segment2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./vanilla.js";
	 *
	 * const world = new PhysicsWorld2D(new WorldDefinition2D(1));
	 * const groundId = world.createBody(new BodyDefinition2D());
	 * world.createShape(groundId, new ShapeDefinition2D(), Segment2D.create(Vector2.create(-20, 0), Vector2.create(20, 0)));
	 * const bodyDefinition = new BodyDefinition2D();
	 * bodyDefinition.type = BodyType2D.dynamic;
	 * bodyDefinition.position = Vector2.create(0, -0.5);
	 * bodyDefinition.linearVelocity = Vector2.create(2, 0);
	 * const ballId = world.createBody(bodyDefinition);
	 * const shapeId = world.createShape(ballId, new ShapeDefinition2D(), Circle2D.create(Vector2.zero(), 0.5));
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
	// 표면 속도 설정. (컨베이어 벨트, 닿은 몸을 깨운다)
	//==============================================================================
	/**
	 * @param { number } surfaceSpeed 표면 속도. (초당 길이, 양수면 겉면이 화면에서 시계 방향으로 돌아 윗면이 오른쪽으로 간다)
	 * @example <caption>상자를 오른쪽으로 나르는 벨트</caption>
	 * import { BodyDefinition2D, BodyType2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./vanilla.js";
	 *
	 * const world = new PhysicsWorld2D(new WorldDefinition2D(1));
	 * const beltId = world.createBody(new BodyDefinition2D());
	 * const beltShapeId = world.createShape(beltId, new ShapeDefinition2D(), Polygon2D.makeBox(20, 0.5));
	 * world.getShape(beltShapeId).setSurfaceSpeed(2);
	 * const bodyDefinition = new BodyDefinition2D();
	 * bodyDefinition.type = BodyType2D.dynamic;
	 * bodyDefinition.position = Vector2.create(0, -1);
	 * const boxId = world.createBody(bodyDefinition);
	 * world.createShape(boxId, new ShapeDefinition2D(), Polygon2D.makeBox(0.5, 0.5));
	 * for (let stepIndex = 0; stepIndex < 120; ++stepIndex) {
	 * 	world.step(1 / 60, 4);
	 * }
	 * console.log(world.getBody(boxId).getLinearVelocity().x.toFixed(2));
	 */
	setSurfaceSpeed(surfaceSpeed) {
		const data = this.getData();
		if (!isUsableNumber(surfaceSpeed) || data.surfaceSpeed === surfaceSpeed) {
			return;
		}
		data.surfaceSpeed = surfaceSpeed;
		data.isSurfaceDirty = true;
	}

	//==============================================================================
	// 표면 속도 반환.
	//==============================================================================
	/**
	 * @returns { number } 표면 속도.
	 */
	getSurfaceSpeed() {
		const data = this.getData();
		return data.surfaceSpeed;
	}

	//==============================================================================
	// 한쪽만 막는 발판으로 둘지 설정. (이미 지나가던 것은 빠져나갈 때까지 지나간다)
	//==============================================================================
	/**
	 * @param { boolean } isOneWay 참이면 한쪽만 막는다.
	 */
	setOneWay(isOneWay) {
		const data = this.getData();
		data.isOneWay = isOneWay === true;
		data.isSurfaceDirty = true;
	}

	//==============================================================================
	// 한쪽만 막는 발판인지.
	//==============================================================================
	/**
	 * @returns { boolean } 한쪽만 막으면 참.
	 */
	isOneWay() {
		const data = this.getData();
		return data.isOneWay;
	}

	//==============================================================================
	// 한쪽만 막는 발판이 받치는 쪽 설정.
	//==============================================================================
	/**
	 * @param { Vector2 } direction 받치는 쪽. (몸 기준 방향, 길이는 맞춘다. 0 이면 무시)
	 */
	setOneWayDirection(direction) {
		const data = this.getData();
		setOneWayDirection(data, direction);
		data.isSurfaceDirty = true;
	}

	//==============================================================================
	// 한쪽만 막는 발판이 받치는 쪽 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 단위 방향. (몸 기준)
	 */
	getOneWayDirection() {
		const data = this.getData();
		return Vector2.create(data.oneWayX, data.oneWayY);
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
	 * @param { CollisionFilter2D } filter 새 거르기.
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
	 * @returns { CollisionFilter2D } 거르기.
	 */
	getFilter() {
		const data = this.getData();
		const filter = new CollisionFilter2D();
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
	 * @returns { AABB2D } 경계 상자.
	 */
	getAabb() {
		const data = this.getData();
		return data.aabb.clone();
	}
}

//==============================================================================
// 한쪽만 막는 발판의 방향을 단위 벡터로 넣기. (안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData2D } data
 * @param { Vector2 } direction
 */
export function setOneWayDirection(data, direction) {
	if (!isUsableVector2D(direction)) {
		return;
	}
	const length = System.Math.sqrt(direction.x * direction.x + direction.y * direction.y);
	if (!(length > 0)) {
		return;
	}
	data.oneWayX = direction.x / length;
	data.oneWayY = direction.y / length;
}

//==============================================================================
// 볼록 다각형으로 쓸 수 있는 값인지. (꼭짓점이 도는 방향, 볼록함, 법선, 안에서 쓴다)
//==============================================================================
/**
 * @param { Polygon2D } polygon
 * @returns { boolean }
 */
function isUsablePolygon(polygon) {
	const count = polygon.vertices.length;
	if (count < 3 || count > PHYSICS2D_MAXIMUM_POLYGON_VERTICES || polygon.normals.length !== count) {
		return false;
	}
	if (!isUsableNumber(polygon.radius) || polygon.radius < 0 || !isUsableVector2D(polygon.centroid)) {
		return false;
	}
	for (let index = 0; index < count; ++index) {
		if (!isUsableVector2D(polygon.vertices[index]) || !isUsableVector2D(polygon.normals[index])) {
			return false;
		}
	}
	for (let index = 0; index < count; ++index) {
		const vertex = polygon.vertices[index];
		const nextVertex = polygon.vertices[(index + 1) % count];
		const lastVertex = polygon.vertices[(index + 2) % count];
		const normal = polygon.normals[index];
		const edgeX = nextVertex.x - vertex.x;
		const edgeY = nextVertex.y - vertex.y;
		const length = System.Math.sqrt(edgeX * edgeX + edgeY * edgeY);
		const turn = edgeX * (lastVertex.y - nextVertex.y) - edgeY * (lastVertex.x - nextVertex.x);
		const alignment = normal.x * edgeY - normal.y * edgeX;
		if (!(length > 0) || !(turn > 0) || !(alignment > 0.999 * length) || !(alignment < 1.001 * length)) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 모양 자료에 모양을 넣기. (안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData2D } data
 * @param { Circle2D | Capsule2D | Segment2D | Polygon2D } geometry
 * @returns { boolean } 받을 수 있는 모양이면 참.
 */
export function setShapeGeometry(data, geometry) {
	if (geometry instanceof Circle2D) {
		if (!(geometry.radius > 0) || !isUsableNumber(geometry.radius) || !isUsableVector2D(geometry.center)) {
			return false;
		}
		data.type = ShapeType2D.circle;
		data.centerX = geometry.center.x;
		data.centerY = geometry.center.y;
		data.radius = geometry.radius;
		data.count = 0;
		return true;
	}
	if (geometry instanceof Capsule2D || geometry instanceof Segment2D) {
		const isCapsule = geometry instanceof Capsule2D;
		const point1 = isCapsule ? geometry.center1 : geometry.point1;
		const point2 = isCapsule ? geometry.center2 : geometry.point2;
		const axisX = point2.x - point1.x;
		const axisY = point2.y - point1.y;
		const length = System.Math.sqrt(axisX * axisX + axisY * axisY);
		if (!isUsableVector2D(point1) || !isUsableVector2D(point2)) {
			return false;
		}
		if (isCapsule && (!(geometry.radius > 0) || !isUsableNumber(geometry.radius))) {
			return false;
		}
		if (!(length > 0)) {
			// 두 중심이 같은 캡슐은 원이다.
			return isCapsule ? setShapeGeometry(data, Circle2D.create(point1, geometry.radius)) : false;
		}
		data.type = isCapsule ? ShapeType2D.capsule : ShapeType2D.segment;
		data.count = 2;
		data.vertexX[0] = point1.x;
		data.vertexY[0] = point1.y;
		data.vertexX[1] = point2.x;
		data.vertexY[1] = point2.y;
		data.normalX[0] = axisY / length;
		data.normalY[0] = -axisX / length;
		data.normalX[1] = -data.normalX[0];
		data.normalY[1] = -data.normalY[0];
		data.radius = isCapsule ? geometry.radius : 0;
		data.centerX = 0.5 * (point1.x + point2.x);
		data.centerY = 0.5 * (point1.y + point2.y);
		return true;
	}
	if (geometry instanceof Polygon2D) {
		const isUsable = isUsablePolygon(geometry);
		if (!isUsable) {
			return false;
		}
		const count = geometry.vertices.length;
		data.type = ShapeType2D.polygon;
		data.count = count;
		for (let index = 0; index < count; ++index) {
			data.vertexX[index] = geometry.vertices[index].x;
			data.vertexY[index] = geometry.vertices[index].y;
			data.normalX[index] = geometry.normals[index].x;
			data.normalY[index] = geometry.normals[index].y;
		}
		data.radius = geometry.radius;
		data.centerX = geometry.centroid.x;
		data.centerY = geometry.centroid.y;
		return true;
	}
	return false;
}

//==============================================================================
// 모양의 질량. (안에서 쓴다, 질량, 질량 중심(몸 기준), 질량 중심에 대한 회전 관성)
//==============================================================================
/**
 * @param { ShapeData2D } data
 * @returns { number[] } [질량, 중심 x, 중심 y, 회전 관성]
 */
export function computeShapeMass(data) {
	const density = data.density;
	if (data.type === ShapeType2D.circle) {
		const radiusSquared = data.radius * data.radius;
		const mass = density * System.Math.PI * radiusSquared;
		return [mass, data.centerX, data.centerY, mass * 0.5 * radiusSquared];
	}
	if (data.type === ShapeType2D.segment) {
		return [0, data.centerX, data.centerY, 0];
	}
	if (data.type === ShapeType2D.capsule) {
		const radius = data.radius;
		const radiusSquared = radius * radius;
		const axisX = data.vertexX[1] - data.vertexX[0];
		const axisY = data.vertexY[1] - data.vertexY[0];
		const length = System.Math.sqrt(axisX * axisX + axisY * axisY);
		const boxMass = density * (2 * radius * length);
		const circleMass = density * System.Math.PI * radiusSquared;
		const mass = boxMass + circleMass;
		// 반원 둘은 각자 중심이 원 중심에서 4r / (3 파이) 만큼 바깥이다. (평행축 정리로 캡슐 중심에 옮긴다)
		const semicircleOffset = 4 * radius / (3 * System.Math.PI);
		const halfLength = 0.5 * length;
		const circleInertia = circleMass * (0.5 * radiusSquared + halfLength * halfLength + 2 * halfLength * semicircleOffset);
		const boxInertia = boxMass * (4 * radiusSquared + length * length) / 12;
		return [mass, data.centerX, data.centerY, circleInertia + boxInertia];
	}

	// 다각형. (둥근 반지름이 있으면 꼭짓점을 이웃 법선의 가운데 쪽으로 반지름 x 루트 2 만큼 밀어 어림한다)
	const count = data.count;
	const pointX = [0, 0, 0, 0, 0, 0, 0, 0];
	const pointY = [0, 0, 0, 0, 0, 0, 0, 0];
	for (let index = 0; index < count; ++index) {
		pointX[index] = data.vertexX[index];
		pointY[index] = data.vertexY[index];
		if (data.radius > 0) {
			const previous = (index + count - 1) % count;
			const middleX = data.normalX[previous] + data.normalX[index];
			const middleY = data.normalY[previous] + data.normalY[index];
			const middleLength = System.Math.sqrt(middleX * middleX + middleY * middleY);
			const pushDistance = System.Math.SQRT2 * data.radius;
			pointX[index] += pushDistance * middleX / middleLength;
			pointY[index] += pushDistance * middleY / middleLength;
		}
	}
	const originX = pointX[0];
	const originY = pointY[0];
	let area = 0;
	let centerX = 0;
	let centerY = 0;
	let rotationalInertia = 0;
	for (let index = 1; index < count - 1; ++index) {
		const edge1X = pointX[index] - originX;
		const edge1Y = pointY[index] - originY;
		const edge2X = pointX[index + 1] - originX;
		const edge2Y = pointY[index + 1] - originY;
		const cross = edge1X * edge2Y - edge1Y * edge2X;
		const triangleArea = 0.5 * cross;
		area += triangleArea;
		centerX += triangleArea * (edge1X + edge2X) / 3;
		centerY += triangleArea * (edge1Y + edge2Y) / 3;
		const integralX = edge1X * edge1X + edge2X * edge1X + edge2X * edge2X;
		const integralY = edge1Y * edge1Y + edge2Y * edge1Y + edge2Y * edge2Y;
		rotationalInertia += (0.25 / 3 * cross) * (integralX + integralY);
	}
	const mass = density * area;
	centerX = centerX / area;
	centerY = centerY / area;
	// 첫 꼭짓점에 대한 관성을 질량 중심으로 옮긴다.
	const inertia = density * rotationalInertia - mass * (centerX * centerX + centerY * centerY);
	return [mass, originX + centerX, originY + centerY, inertia];
}

//==============================================================================
// 모양의 월드 경계 상자를 aabb 에 적기. (안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData2D } data
 * @param { number } positionX
 * @param { number } positionY
 * @param { number } cosine
 * @param { number } sine
 * @param { AABB2D } aabb
 */
export function computeShapeAabb(data, positionX, positionY, cosine, sine, aabb) {
	if (data.type === ShapeType2D.circle) {
		const centerX = cosine * data.centerX - sine * data.centerY + positionX;
		const centerY = sine * data.centerX + cosine * data.centerY + positionY;
		aabb.set(centerX - data.radius, centerY - data.radius, centerX + data.radius, centerY + data.radius);
		return;
	}
	let minimumX = System.Number.POSITIVE_INFINITY;
	let minimumY = System.Number.POSITIVE_INFINITY;
	let maximumX = System.Number.NEGATIVE_INFINITY;
	let maximumY = System.Number.NEGATIVE_INFINITY;
	for (let index = 0; index < data.count; ++index) {
		const vertexX = cosine * data.vertexX[index] - sine * data.vertexY[index] + positionX;
		const vertexY = sine * data.vertexX[index] + cosine * data.vertexY[index] + positionY;
		minimumX = System.Math.min(minimumX, vertexX);
		minimumY = System.Math.min(minimumY, vertexY);
		maximumX = System.Math.max(maximumX, vertexX);
		maximumY = System.Math.max(maximumY, vertexY);
	}
	aabb.set(minimumX - data.radius, minimumY - data.radius, maximumX + data.radius, maximumY + data.radius);
}

//==============================================================================
// 모양을 몸의 자리로 옮기기. (월드 모양과 경계 상자, 안에서 쓴다)
//==============================================================================
/**
 * @param { ShapeData2D } data
 * @param { number } positionX
 * @param { number } positionY
 * @param { number } cosine
 * @param { number } sine
 */
export function moveShape(data, positionX, positionY, cosine, sine) {
	fillWorldShape(data, positionX, positionY, cosine, sine, data.worldShape);
	computeShapeAabb(data, positionX, positionY, cosine, sine, data.aabb);
}

//==============================================================================
// 몸 질량 중심에서 모양의 가장 먼 거리. (안에서 쓴다, 잠자기 속력에 쓴다)
//==============================================================================
/**
 * @param { ShapeData2D } data
 * @param { number } localCenterX
 * @param { number } localCenterY
 * @returns { number }
 */
export function computeShapeExtent(data, localCenterX, localCenterY) {
	if (data.type === ShapeType2D.circle) {
		const differenceX = data.centerX - localCenterX;
		const differenceY = data.centerY - localCenterY;
		return System.Math.sqrt(differenceX * differenceX + differenceY * differenceY) + data.radius;
	}
	let maximumDistanceSquared = 0;
	for (let index = 0; index < data.count; ++index) {
		const differenceX = data.vertexX[index] - localCenterX;
		const differenceY = data.vertexY[index] - localCenterY;
		maximumDistanceSquared = System.Math.max(maximumDistanceSquared, differenceX * differenceX + differenceY * differenceY);
	}
	return System.Math.sqrt(maximumDistanceSquared) + data.radius;
}

//==============================================================================
// 모양 속에 드는 원의 반지름. (안에서 쓴다, 빠른 몸인지 가르고 뚫지 않게 볼 때의 크기)
//==============================================================================
/**
 * @param { ShapeData2D } data
 * @returns { number }
 */
export function computeShapeCoreRadius(data) {
	if (data.count < 3) {
		return data.radius;
	}
	let minimumDistance = System.Number.MAX_VALUE;
	for (let index = 0; index < data.count; ++index) {
		const distance = data.normalX[index] * (data.vertexX[index] - data.centerX) + data.normalY[index] * (data.vertexY[index] - data.centerY);
		minimumDistance = System.Math.min(minimumDistance, distance);
	}
	return System.Math.max(0, minimumDistance) + data.radius;
}
