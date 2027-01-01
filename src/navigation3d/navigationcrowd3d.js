//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { chooseUsableNumber, isUsableNumber, isUsableVector } from "../physics3d/physicsmath3d.js";
import { NavigationMesh3D } from "./navigationmesh3d.js";
import { computeSegmentAmount } from "./navigationtile3d.js";
import { NavigationCorridor3D, NavigationPathPoint3D, NavigationPoint3D, NavigationQueryFilter3D, castRay, collectWalls, findCorridor, moveAlongSurface, pullString } from "./navigationquery3d.js";
import { NavigationPlaneSet3D } from "./navigationavoidance3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 다각형 번호에서 다각형이 차지하는 수.
const POLYGON_RANGE = 65536;
// 한 걸음에 겹침을 밀어내는 되풀이.
const SEPARATION_ITERATIONS = 4;
// 옆으로 밀려 길 앞에 붙은 다각형이 이보다 많으면 길을 다시 찾는다.
const MAXIMUM_DETOUR_COUNT = 12;
// 마주 선 대칭을 깨는 옆 속도의 비. (에이전트 번호로 정한다)
const SYMMETRY_BREAK = 0.02;
// 먼저 온 이웃에 막혀 이보다 느려지면 다 온 것으로 본다. (가장 빠른 속도의 비)
const CROWDED_SPEED = 0.25;
// 막힌 채 이만큼 지나면 앞에 선 에이전트가 비켜 준다. (초)
const YIELD_BLOCKED_TIME = 0.25;
// 비켜 설 자리를 찾지 못했으면 이만큼 뒤에 다시 찾는다. (초)
const YIELD_RETRY_TIME = 1;
// 비키는 에이전트가 이만큼 막혀 있으면 그 자리에 선다. (초)
const YIELD_STALL_TIME = 1;
// 비켜 준 에이전트끼리 자리를 주고받는 수의 한도. (넘으면 그 자리에 머문다, 끝없이 주고받지 않게)
const YIELD_MAXIMUM_TURNS = 3;
// 비켜 설 자리를 길을 따라 찾는 거리. (이웃을 볼 거리의 배)
const YIELD_SEARCH_SCALE = 4;
// 길에서 비켜 서는 거리. (두 반지름의 합의 배)
const YIELD_CLEARANCE = 1.05;


//==============================================================================
// 길을 비켜 주는 차례.
//==============================================================================
const YieldPhase3D = System.Object.freeze({
	none: 0, // 비키지 않는다.
	leaving: 1, // 비켜 설 자리로 가거나 거기서 기다린다.
	returning: 2, // 있던 자리로 돌아간다.
});


//==============================================================================
// 에이전트의 상태.
//==============================================================================
/** @enum { number } */
export const NavigationAgentState3D = System.Object.freeze({
	idle: 0, // 목표가 없다.
	waiting: 1, // 길 찾기를 기다린다.
	walking: 2, // 길을 따라간다.
	crossingLink: 3, // 건너뛰는 이음을 건넌다.
	arrived: 4, // 다 왔다.
	unreachable: 5, // 목표 둘레에 면이 없다.
	offMesh: 6, // 서 있는 자리 둘레에 면이 없다.
});


//==============================================================================
// 에이전트의 정의.
//==============================================================================
/**
 * @example <caption>빠르고 작은 에이전트</caption>
 * import { NavigationAgentDefinition3D, Vector3 } from "./vanilla.js";
 *
 * const definition = new NavigationAgentDefinition3D();
 * definition.position = Vector3.create(2, 0, 1);
 * definition.radius = 0.25;
 * definition.maximumSpeed = 6;
 * console.log(definition.maximumAcceleration, definition.avoidancePriority); // 12 50
 */
export class NavigationAgentDefinition3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ position; // 처음 자리. (발끝, 월드)
	/** @type { number } */ radius; // 반지름. (메시의 agentRadius 보다 크면 벽에 걸친다)
	/** @type { number } */ height; // 키. (높이가 이보다 멀면 서로 피하지 않는다)
	/** @type { number } */ maximumSpeed; // 가장 빠른 속도.
	/** @type { number } */ maximumAcceleration; // 가속 한도.
	/** @type { number } */ stoppingDistance; // 목표에서 이만큼 안이면 다 온 것으로 본다.
	/** @type { number } */ neighborDistance; // 피할 이웃을 볼 거리.
	/** @type { number } */ maximumNeighborCount; // 피할 이웃의 최대 수. (가까운 것부터)
	/** @type { number } */ timeHorizon; // 부딪힘을 내다보는 시간. (초, 길면 일찍 비킨다)
	/** @type { number } */ wallTimeHorizon; // 벽을 내다보는 시간. (초)
	/** @type { number } */ avoidancePriority; // 비키는 우선순위. (작을수록 먼저, 같으면 서로 반씩 비킨다)
	/** @type { boolean } */ isAvoidanceEnabled; // 서로 피할지.
	/** @type { boolean } */ isMovedExternally; // 밖에서 옮기는지. (CharacterController3D 같은 것이 속도를 받아 옮기고 setPosition 으로 알린다)
	/** @type { NavigationQueryFilter3D } */ filter; // 길 찾기 필터.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.position = Vector3.zero();
		this.radius = 0.4;
		this.height = 1.8;
		this.maximumSpeed = 3.5;
		this.maximumAcceleration = 12;
		this.stoppingDistance = 0.1;
		this.neighborDistance = 6;
		this.maximumNeighborCount = 10;
		this.timeHorizon = 2;
		this.wallTimeHorizon = 0.3;
		this.avoidancePriority = 50;
		this.isAvoidanceEnabled = true;
		this.isMovedExternally = false;
		this.filter = new NavigationQueryFilter3D();
	}
}

//==============================================================================
// 에이전트의 자료. (안에서 쓴다)
//==============================================================================
class NavigationAgentData3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { number } id
	 * @param { NavigationAgentDefinition3D } definition
	 */
	constructor(id, definition) {
		super();
		this.id = id;
		const fallback = new NavigationAgentDefinition3D();
		const position = isUsableVector(definition.position) ? definition.position : fallback.position;
		this.radius = System.Math.max(0, chooseUsableNumber(definition.radius, fallback.radius));
		this.height = chooseUsableNumber(definition.height, fallback.height);
		this.maximumSpeed = System.Math.max(0, chooseUsableNumber(definition.maximumSpeed, fallback.maximumSpeed));
		this.maximumAcceleration = System.Math.max(0, chooseUsableNumber(definition.maximumAcceleration, fallback.maximumAcceleration));
		this.stoppingDistance = System.Math.max(0, chooseUsableNumber(definition.stoppingDistance, fallback.stoppingDistance));
		this.neighborDistance = System.Math.max(0, chooseUsableNumber(definition.neighborDistance, fallback.neighborDistance));
		this.maximumNeighborCount = System.Math.max(0, System.Math.floor(chooseUsableNumber(definition.maximumNeighborCount, fallback.maximumNeighborCount)));
		this.timeHorizon = System.Math.max(0.01, chooseUsableNumber(definition.timeHorizon, fallback.timeHorizon));
		this.wallTimeHorizon = System.Math.max(0.01, chooseUsableNumber(definition.wallTimeHorizon, fallback.wallTimeHorizon));
		this.avoidancePriority = chooseUsableNumber(definition.avoidancePriority, fallback.avoidancePriority);
		this.isAvoidanceEnabled = definition.isAvoidanceEnabled;
		this.isMovedExternally = definition.isMovedExternally;
		this.filter = definition.filter;
		this.x = position.x;
		this.y = position.y;
		this.z = position.z;
		this.polygon = 0;
		this.velocityX = 0;
		this.velocityY = 0;
		this.velocityZ = 0;
		this.desiredX = 0;
		this.desiredZ = 0;
		this.newX = 0;
		this.newZ = 0;
		this.state = NavigationAgentState3D.idle;
		this.target = null;
		this.goal = null; // 길의 끝. (면 위)
		this.corridor = null;
		this.isPathNeeded = false;
		this.requestOrder = 0;
		this.detourCount = 0;
		this.isPartial = false;
		this.arrivedX = 0; // 다 왔을 때의 자리.
		this.arrivedZ = 0;
		this.remainingDistance = 0;
		this.nextCorner = null;
		this.pendingPosition = null;
		this.linkId = 0;
		this.linkStart = null;
		this.linkEnd = null;
		this.linkProgress = 0;
		this.linkDuration = 0;
		this.isLinkFinished = false;
		this.neighborList = [];
		this.cornerList = []; // 이번 걸음에 따라가는 꺾이는 점들. (걷는 중에만 쓴다)
		this.blockedTime = 0; // 걷다가 막혀 있은 시간. (비켜 달라고 할 때마다 되돌린다)
		this.stallTime = 0; // 비켜 서러 가거나 돌아가다가 막혀 있은 시간.
		this.isYieldEnabled = false;
		this.yieldPhase = YieldPhase3D.none;
		this.settledPoint = null; // 멈춰 선 자리. (밀려나거나 비켜도 그대로다)
		this.yieldState = NavigationAgentState3D.idle; // 비키기 앞의 상태.
		this.yieldTurnCount = 0; // 비켜 준 에이전트끼리 자리를 주고받은 수. (제 길을 걷는 에이전트에게 비킬 때와 둘레가 잠잠할 때 0)
	}
}


//==============================================================================
// 무리의 에이전트 하나. (NavigationCrowd3D.getAgent 가 준다)
//==============================================================================
/**
 * @example <caption>목표를 주고 상태 읽기</caption>
 * import { Box3D, NavigationAgentDefinition3D, NavigationAgentState3D, NavigationCrowd3D, NavigationMesh3D, NavigationMeshSettings3D, NavigationMeshSource3D, Vector3 } from "./vanilla.js";
 *
 * const source = new NavigationMeshSource3D();
 * source.addShape(Box3D.makeBox(10, 0.5, 10), Vector3.create(0, -0.5, 0));
 * const mesh = NavigationMesh3D.build(new NavigationMeshSettings3D(), source);
 * const crowd = new NavigationCrowd3D();
 * const agent = crowd.getAgent(crowd.addAgent(new NavigationAgentDefinition3D()));
 * agent.setTarget(Vector3.create(3, 0, 0));
 * for (let index = 0; index < 120; ++index) {
 * 	crowd.update(mesh, 1 / 60);
 * }
 * console.log(agent.getState() === NavigationAgentState3D.arrived, agent.getPosition().x > 2.8);
 */
export class NavigationAgent3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { NavigationAgentData3D } */ #data;

	//==============================================================================
	// 생성. (NavigationCrowd3D.addAgent 가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { NavigationAgentData3D } data 에이전트의 자료.
	 */
	constructor(data) {
		super();
		this.#data = data;
	}

	//==============================================================================
	// 번호 반환.
	//==============================================================================
	/**
	 * @returns { number } 번호.
	 */
	getId() {
		return this.#data.id;
	}

	//==============================================================================
	// 목표 설정. (다음 update 부터 길을 찾아 간다, 움직이는 목표는 바뀔 때마다 부른다)
	//==============================================================================
	/**
	 * @param { Vector3 } target 목표 자리. (월드)
	 */
	setTarget(target) {
		if (!isUsableVector(target)) {
			return;
		}
		const data = this.#data;
		data.target = Vector3.create(target.x, target.y, target.z);
		data.yieldPhase = YieldPhase3D.none;
		data.settledPoint = null;
		data.isPathNeeded = true;
		if (data.state !== NavigationAgentState3D.crossingLink && data.corridor === null) {
			data.state = NavigationAgentState3D.waiting;
		}
	}

	//==============================================================================
	// 목표 지우기. (멈춘다)
	//==============================================================================
	clearTarget() {
		const data = this.#data;
		data.target = null;
		data.goal = null;
		data.corridor = null;
		data.isPathNeeded = false;
		data.yieldPhase = YieldPhase3D.none;
		data.settledPoint = null;
		data.nextCorner = null;
		data.remainingDistance = 0;
		if (data.state !== NavigationAgentState3D.crossingLink) {
			data.state = NavigationAgentState3D.idle;
		}
	}

	//==============================================================================
	// 목표 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 | null } 목표. (없으면 null)
	 */
	getTarget() {
		return this.#data.target;
	}

	//==============================================================================
	// 자리 알려 주기. (밖에서 옮긴 뒤의 발끝 자리, 멀리 옮기면 그 자리에서 길을 다시 찾는다)
	//==============================================================================
	/**
	 * @param { Vector3 } position 자리. (월드)
	 */
	setPosition(position) {
		if (!isUsableVector(position)) {
			return;
		}
		this.#data.pendingPosition = Vector3.create(position.x, position.y, position.z);
	}

	//==============================================================================
	// 자리 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 발끝 자리. (월드)
	 */
	getPosition() {
		return Vector3.create(this.#data.x, this.#data.y, this.#data.z);
	}

	//==============================================================================
	// 속도 반환. (이번 걸음에 고른 속도, CharacterController3D.moveBy 에 시간을 곱해 넘긴다)
	//==============================================================================
	/**
	 * @returns { Vector3 } 속도. (면 위에서는 수평)
	 */
	getVelocity() {
		return Vector3.create(this.#data.velocityX, this.#data.velocityY, this.#data.velocityZ);
	}

	//==============================================================================
	// 바라는 속도 반환. (서로 피하기 전의 속도)
	//==============================================================================
	/**
	 * @returns { Vector3 } 속도. (수평)
	 */
	getDesiredVelocity() {
		return Vector3.create(this.#data.desiredX, 0, this.#data.desiredZ);
	}

	//==============================================================================
	// 상태 반환.
	//==============================================================================
	/**
	 * @returns { NavigationAgentState3D } 상태.
	 */
	getState() {
		return this.#data.state;
	}

	//==============================================================================
	// 지금 길이 목표까지 닿지 못하는 길인지.
	//==============================================================================
	/**
	 * @returns { boolean } 가장 가까운 데까지만 가는 길이면 참.
	 */
	isPathPartial() {
		return this.#data.isPartial;
	}

	//==============================================================================
	// 남은 길이 반환. (꺾이는 점을 따라, 이음의 길이까지)
	//==============================================================================
	/**
	 * @returns { number } 길이. (길이 없으면 0)
	 */
	getRemainingDistance() {
		return this.#data.remainingDistance;
	}

	//==============================================================================
	// 다음 꺾이는 점 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 | null } 자리. (길이 없으면 null)
	 */
	getNextCorner() {
		return this.#data.nextCorner;
	}

	//==============================================================================
	// 건너고 있는 이음의 번호 반환.
	//==============================================================================
	/**
	 * @returns { number } 이음 번호. (건너는 중이 아니면 0)
	 */
	getLinkId() {
		return this.#data.linkId;
	}

	//==============================================================================
	// 건너고 있는 이음의 나오는 자리 반환. (뛰어내리는 동작을 맞출 때)
	//==============================================================================
	/**
	 * @returns { Vector3 | null } 자리. (건너는 중이 아니면 null)
	 */
	getLinkEnd() {
		return this.#data.linkEnd;
	}

	//==============================================================================
	// 이음을 다 건넜다고 알리기. (밖에서 옮기는 에이전트가 건너는 동작을 마쳤을 때)
	//==============================================================================
	finishLink() {
		this.#data.isLinkFinished = this.#data.state === NavigationAgentState3D.crossingLink;
	}

	//==============================================================================
	// 가장 빠른 속도 설정.
	//==============================================================================
	/**
	 * @param { number } maximumSpeed 속도.
	 */
	setMaximumSpeed(maximumSpeed) {
		this.#data.maximumSpeed = System.Math.max(0, chooseUsableNumber(maximumSpeed, this.#data.maximumSpeed));
	}

	//==============================================================================
	// 가장 빠른 속도 반환.
	//==============================================================================
	/**
	 * @returns { number } 속도.
	 */
	getMaximumSpeed() {
		return this.#data.maximumSpeed;
	}

	//==============================================================================
	// 비키는 우선순위 설정.
	//==============================================================================
	/**
	 * @param { number } avoidancePriority 우선순위. (작을수록 먼저 가고 큰 쪽이 비킨다)
	 */
	setAvoidancePriority(avoidancePriority) {
		this.#data.avoidancePriority = chooseUsableNumber(avoidancePriority, this.#data.avoidancePriority);
	}

	//==============================================================================
	// 길을 비켜 줄지 설정. (처음은 끔)
	// - 켜면, 멈춰 서 있는 동안(다 왔거나 목표가 없을 때) 좁은 길에서 남을 막았을 때 넓은 데로 비켜 섰다가 그가 지나가면 있던 자리로 돌아온다.
	// - 비켜 설 자리가 없으면 그대로 서 있다. 비키는 동안의 상태는 walking 이고, 비켜 서서 기다릴 때는 arrived 다.
	// - 돌아올 자리를 다른 에이전트가 차지했으면 그 앞에 선다. 목표를 새로 주거나 지우면 비키기를 그만둔다.
	//==============================================================================
	/**
	 * @param { boolean } isYieldEnabled 비켜 줄지.
	 * @example <caption>좁은 복도에 먼저 와 선 에이전트가 뒤에 오는 에이전트에게 길을 내주기</caption>
	 * import { Box3D, NavigationAgentDefinition3D, NavigationCrowd3D, NavigationMesh3D, NavigationMeshSettings3D, NavigationMeshSource3D, Vector3 } from "./vanilla.js";
	 *
	 * const source = new NavigationMeshSource3D();
	 * source.addShape(Box3D.makeBox(8, 0.5, 0.8), Vector3.create(0, -0.5, 0));
	 * source.addShape(Box3D.makeBox(2, 0.5, 3), Vector3.create(6, -0.5, 0));
	 * const mesh = NavigationMesh3D.build(new NavigationMeshSettings3D(), source);
	 * const crowd = new NavigationCrowd3D();
	 * const definition = new NavigationAgentDefinition3D();
	 * const guard = crowd.getAgent(crowd.addAgent(definition));
	 * guard.setYieldEnabled(true);
	 * definition.position = Vector3.create(-6, 0, 0);
	 * const walker = crowd.getAgent(crowd.addAgent(definition));
	 * walker.setTarget(Vector3.create(7, 0, 2));
	 * for (let index = 0; index < 900; ++index) {
	 * 	crowd.update(mesh, 1 / 60);
	 * }
	 * console.log(walker.getPosition().x > 6.5, guard.isYielding(), guard.getPosition().x < 0.5); // true false true
	 */
	setYieldEnabled(isYieldEnabled) {
		this.#data.isYieldEnabled = isYieldEnabled === true;
	}

	//==============================================================================
	// 길을 비켜 줄지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 비켜 주면 참.
	 */
	isYieldEnabled() {
		return this.#data.isYieldEnabled;
	}

	//==============================================================================
	// 길을 비켜 주는 중인지. (비켜 섰다가 있던 자리로 돌아올 때까지)
	//==============================================================================
	/**
	 * @returns { boolean } 비켜 주는 중이면 참.
	 */
	isYielding() {
		return this.#data.yieldPhase !== YieldPhase3D.none;
	}

	//==============================================================================
	// 반지름 반환.
	//==============================================================================
	/**
	 * @returns { number } 반지름.
	 */
	getRadius() {
		return this.#data.radius;
	}

	//==============================================================================
	// 남은 길의 꺾이는 점 반환. (지금 자리에서 끝까지)
	//==============================================================================
	/**
	 * @returns { NavigationPathPoint3D[] } 꺾이는 점. (길이 없으면 빈 목록)
	 */
	getCorners() {
		const data = this.#data;
		if (data.corridor === null || data.goal === null) {
			return [];
		}
		return pullString(data.corridor, Vector3.create(data.x, data.y, data.z), data.goal);
	}
}


//==============================================================================
// 무리. (길을 따라가며 서로 피하는 에이전트들)
// - 프레임마다 update 를 한 번 부른다. 메시가 다시 구워지면 닿은 길만 다시 찾는다.
// - 스스로 움직이는 에이전트는 면 위에 붙어 다닌다. isMovedExternally 면 속도만 정하고, 옮기는 것은 게임이 한다.
//==============================================================================
/**
 * @example <caption>캐릭터 컨트롤러를 무리로 움직이기</caption>
 * import { BodyDefinition3D, Box3D, CharacterController3D, NavigationAgentDefinition3D, NavigationCrowd3D, NavigationMesh3D, NavigationMeshSettings3D, NavigationMeshSource3D, PhysicsWorld3D, ShapeDefinition3D, Vector3, WorldDefinition3D } from "./vanilla.js";
 *
 * const ground = Box3D.makeBox(10, 0.5, 10);
 * const world = new PhysicsWorld3D(new WorldDefinition3D(1));
 * const bodyDefinition = new BodyDefinition3D();
 * bodyDefinition.position = Vector3.create(0, -0.5, 0);
 * world.createShape(world.createBody(bodyDefinition), new ShapeDefinition3D(), ground);
 * const source = new NavigationMeshSource3D();
 * source.addShape(ground, bodyDefinition.position);
 * const mesh = NavigationMesh3D.build(new NavigationMeshSettings3D(), source);
 *
 * const crowd = new NavigationCrowd3D();
 * const definition = new NavigationAgentDefinition3D();
 * definition.isMovedExternally = true;
 * const agent = crowd.getAgent(crowd.addAgent(definition));
 * const controller = new CharacterController3D(definition.radius, definition.height);
 * controller.setFootPosition(Vector3.zero());
 * agent.setTarget(Vector3.create(4, 0, 2));
 * const timeStep = 1 / 60;
 * for (let index = 0; index < 180; ++index) {
 * 	crowd.update(mesh, timeStep);
 * 	const velocity = agent.getVelocity();
 * 	controller.moveBy(world, Vector3.create(velocity.x * timeStep, -0.05, velocity.z * timeStep));
 * 	agent.setPosition(controller.getFootPosition());
 * }
 * console.log(controller.getFootPosition().x > 3.8); // true
 */
export class NavigationCrowd3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ maximumPathCount; // 한 update 에 찾을 길의 최대 수. (나머지는 다음으로 미룬다)
	/** @private @type { NavigationAgentData3D[] } */ #agentList; // 넣은 차례.
	/** @private @type { Map<number, NavigationAgent3D> } */ #agentOfId; // 번호에서 에이전트로.
	/** @private @type { number } */ #nextId; // 다음 번호.
	/** @private @type { number } */ #requestCounter; // 길을 청한 차례.
	/** @private @type { number } */ #meshRevision; // 지난번 본 메시의 수.
	/** @private @type { NavigationPlaneSet3D } */ #planes; // 다시 쓰는 반평면.

	//==============================================================================
	// 생성. (빈 무리)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.maximumPathCount = 16;
		this.#agentList = [];
		this.#agentOfId = new System.Map();
		this.#nextId = 1;
		this.#requestCounter = 0;
		this.#meshRevision = 0;
		this.#planes = new NavigationPlaneSet3D();
	}

	//==============================================================================
	// 에이전트 넣기. (다음 update 에서 면에 붙는다)
	//==============================================================================
	/**
	 * @param { NavigationAgentDefinition3D } definition 정의.
	 * @returns { number } 번호. (1 부터)
	 */
	addAgent(definition) {
		const data = new NavigationAgentData3D(this.#nextId, definition);
		this.#nextId += 1;
		this.#agentList.push(data);
		this.#agentOfId.set(data.id, new NavigationAgent3D(data));
		return data.id;
	}

	//==============================================================================
	// 에이전트 빼기.
	//==============================================================================
	/**
	 * @param { number } agentId 번호.
	 * @returns { boolean } 뺐으면 참.
	 */
	removeAgent(agentId) {
		if (!this.#agentOfId.delete(agentId)) {
			return false;
		}
		this.#agentList = this.#agentList.filter((data) => data.id !== agentId);
		for (const agent of this.#agentList) {
			agent.neighborList = [];
		}
		return true;
	}

	//==============================================================================
	// 에이전트 반환.
	//==============================================================================
	/**
	 * @param { number } agentId 번호.
	 * @returns { NavigationAgent3D | null } 에이전트. (없는 번호면 null)
	 */
	getAgent(agentId) {
		return this.#agentOfId.get(agentId) ?? null;
	}

	//==============================================================================
	// 에이전트의 번호들 반환.
	//==============================================================================
	/**
	 * @returns { number[] } 넣은 차례의 번호.
	 */
	getAgentIds() {
		return this.#agentList.map((data) => data.id);
	}

	//==============================================================================
	// 한 걸음 나아가기.
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh 메시.
	 * @param { number } timeStep 걸음의 시간. (초)
	 */
	update(mesh, timeStep) {
		if (!(timeStep > 0) || !isUsableNumber(timeStep) || !isUsableNumber(1 / timeStep)) {
			return;
		}
		const isMeshChanged = this.#meshRevision !== mesh.getRevision();
		this.#meshRevision = mesh.getRevision();
		for (const agent of this.#agentList) {
			placeAgent(mesh, agent, isMeshChanged);
			if (agent.isPathNeeded && agent.requestOrder === 0) {
				this.#requestCounter += 1;
				agent.requestOrder = this.#requestCounter;
			}
		}
		this.#findPaths(mesh);
		for (const agent of this.#agentList) {
			steerAgent(mesh, agent, timeStep);
		}
		this.#collectNeighbors();
		this.#giveWay(mesh, timeStep);
		for (const agent of this.#agentList) {
			this.#chooseVelocity(mesh, agent, timeStep);
		}
		for (const agent of this.#agentList) {
			moveAgent(mesh, agent, timeStep);
		}
		this.#separate(mesh);
	}

	//==============================================================================
	// 미뤄 둔 길 찾기. (청한 차례로 정한 수까지)
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh
	 */
	#findPaths(mesh) {
		const waitingList = this.#agentList.filter((agent) => agent.isPathNeeded && agent.polygon !== 0 && agent.state !== NavigationAgentState3D.crossingLink);
		waitingList.sort((first, second) => first.requestOrder - second.requestOrder);
		for (let index = 0; index < waitingList.length && index < this.maximumPathCount; ++index) {
			const agent = waitingList[index];
			agent.isPathNeeded = false;
			agent.requestOrder = 0;
			agent.detourCount = 0;
			agent.corridor = null;
			agent.goal = null;
			agent.isPartial = false;
			agent.yieldPhase = YieldPhase3D.none;
			const goal = mesh.findNearestPoint(agent.target, agent.filter);
			if (goal === null) {
				agent.state = NavigationAgentState3D.unreachable;
				continue;
			}
			const corridor = findCorridor(mesh, new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon), goal, agent.filter);
			agent.corridor = corridor;
			agent.isPartial = !corridor.isComplete;
			agent.goal = corridor.isComplete ? goal.position : mesh.clampToPolygon(corridor.polygonList[corridor.polygonList.length - 1], goal.position);
			agent.state = NavigationAgentState3D.walking;
		}
	}

	//==============================================================================
	// 가까운 이웃 모으기. (x 로 줄 세워 훑고, 가까운 것부터 정한 수만 남긴다)
	//==============================================================================
	#collectNeighbors() {
		const sortedList = [];
		for (const agent of this.#agentList) {
			agent.neighborList = [];
			if (agent.polygon !== 0 && agent.isAvoidanceEnabled && agent.state !== NavigationAgentState3D.crossingLink) {
				sortedList.push(agent);
			}
		}
		sortedList.sort((first, second) => {
			if (first.x !== second.x) {
				return first.x < second.x ? -1 : 1;
			}
			return first.id - second.id;
		});
		let widest = 0;
		for (const agent of sortedList) {
			widest = System.Math.max(widest, agent.neighborDistance);
		}
		for (let first = 0; first < sortedList.length; ++first) {
			const agent = sortedList[first];
			for (let second = first + 1; second < sortedList.length; ++second) {
				const other = sortedList[second];
				const offsetX = other.x - agent.x;
				if (offsetX > widest) {
					break;
				}
				const offsetZ = other.z - agent.z;
				if (System.Math.abs(other.y - agent.y) >= System.Math.max(agent.height, other.height)) {
					continue;
				}
				const distanceSquared = offsetX * offsetX + offsetZ * offsetZ;
				if (distanceSquared <= agent.neighborDistance * agent.neighborDistance) {
					agent.neighborList.push({ agent: other, distanceSquared });
				}
				if (distanceSquared <= other.neighborDistance * other.neighborDistance) {
					other.neighborList.push({ agent, distanceSquared });
				}
			}
		}
		for (const agent of sortedList) {
			agent.neighborList.sort((first, second) => {
				if (first.distanceSquared !== second.distanceSquared) {
					return first.distanceSquared < second.distanceSquared ? -1 : 1;
				}
				return first.agent.id - second.agent.id;
			});
			if (agent.neighborList.length > agent.maximumNeighborCount) {
				agent.neighborList.length = agent.maximumNeighborCount;
			}
		}
	}

	//==============================================================================
	// 좁은 길을 막고 선 에이전트를 비키게 하고, 다 지나갔으면 돌려보내기.
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh
	 * @param { number } timeStep
	 */
	#giveWay(mesh, timeStep) {
		if (!this.#agentList.some((agent) => agent.isYieldEnabled || agent.yieldPhase !== YieldPhase3D.none)) {
			return;
		}
		for (const agent of this.#agentList) {
			if (agent.state === NavigationAgentState3D.idle) {
				updateIdlePlace(agent);
			}
			const speedSquared = agent.velocityX * agent.velocityX + agent.velocityZ * agent.velocityZ;
			const isBlocked = agent.state === NavigationAgentState3D.walking && agent.neighborList.length > 0 && speedSquared <= CROWDED_SPEED * CROWDED_SPEED * agent.maximumSpeed * agent.maximumSpeed;
			agent.blockedTime = isBlocked ? agent.blockedTime + timeStep : 0;
			agent.stallTime = isBlocked && agent.yieldPhase !== YieldPhase3D.none ? agent.stallTime + timeStep : 0;
			if (agent.yieldTurnCount > 0 && agent.yieldPhase === YieldPhase3D.none && agent.neighborList.every((neighbor) => neighbor.agent.yieldPhase === YieldPhase3D.none)) {
				agent.yieldTurnCount = 0;
			}
		}
		for (const agent of this.#agentList) {
			if (agent.blockedTime < YIELD_BLOCKED_TIME) {
				continue;
			}
			for (const neighbor of agent.neighborList) {
				const other = neighbor.agent;
				const combinedRadius = agent.radius + other.radius;
				if (neighbor.distanceSquared > combinedRadius * combinedRadius * 2.25) {
					break;
				}
				const isStanding = other.state === NavigationAgentState3D.arrived || other.state === NavigationAgentState3D.idle || other.yieldPhase === YieldPhase3D.returning;
				// 새 목표의 길 찾기를 기다리는 에이전트는 곧 스스로 떠난다.
				if (!other.isYieldEnabled || !isStanding || other.isPathNeeded || other.polygon === 0 || isTargetShared(agent, other) || !canTakeTurn(agent, other) || measurePathTo(agent, other.x, other.z, combinedRadius * 0.98) < 0) {
					continue;
				}
				agent.blockedTime = startYield(mesh, this.#agentList, other, agent) ? 0 : YIELD_BLOCKED_TIME - YIELD_RETRY_TIME;
				break;
			}
		}
		for (const agent of this.#agentList) {
			if (agent.yieldPhase === YieldPhase3D.leaving && agent.state === NavigationAgentState3D.arrived) {
				if (!isPlaceNeeded(this.#agentList, agent)) {
					startReturn(mesh, this.#agentList, agent);
				}
			}
			else if (agent.yieldPhase !== YieldPhase3D.none && agent.stallTime >= YIELD_STALL_TIME) {
				if (agent.yieldPhase === YieldPhase3D.returning && !isPlaceTaken(this.#agentList, agent)) {
					// 마주 오는 에이전트가 있다. 여기서 기다렸다가 다시 돌아간다.
					agent.yieldPhase = YieldPhase3D.leaving;
				}
				stopYieldWalk(agent);
			}
		}
	}

	//==============================================================================
	// 이웃과 벽을 피하는 속도 고르기.
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh
	 * @param { NavigationAgentData3D } agent
	 * @param { number } timeStep
	 */
	#chooseVelocity(mesh, agent, timeStep) {
		if (agent.polygon === 0 || agent.state === NavigationAgentState3D.crossingLink) {
			return;
		}
		let chosenX = agent.desiredX;
		let chosenZ = agent.desiredZ;
		if (agent.isAvoidanceEnabled && agent.neighborList.length > 0) {
			const planes = this.#planes;
			planes.clear();
			const wallDistance = agent.maximumSpeed * agent.wallTimeHorizon;
			const wallList = collectWalls(mesh, agent.polygon, agent.x, agent.z, wallDistance, agent.filter);
			for (let wall = 0; wall < wallList.length; wall += 4) {
				const edgeX = wallList[wall + 2] - wallList[wall];
				const edgeZ = wallList[wall + 3] - wallList[wall + 1];
				const length = System.Math.sqrt(edgeX * edgeX + edgeZ * edgeZ);
				const amount = computeSegmentAmount(agent.x, agent.z, wallList[wall], wallList[wall + 1], wallList[wall + 2], wallList[wall + 3]);
				const distance = (edgeX * (agent.z - wallList[wall + 1]) - edgeZ * (agent.x - wallList[wall])) / length;
				// 벽의 옆을 지나 돌아가는 중이거나 벽 뒤에 있으면 막지 않는다.
				if (amount > 0 && amount < 1 && distance >= -0.001) {
					planes.add(-edgeZ / length, edgeX / length, -System.Math.max(0, distance) / agent.wallTimeHorizon);
				}
			}
			planes.fixedCount = planes.offset.length;
			for (const neighbor of agent.neighborList) {
				const other = neighbor.agent;
				let share = 0.5;
				if (agent.avoidancePriority < other.avoidancePriority) {
					// 우선순위가 높으면 비키지 않는다. (상대가 다 비킨다)
					continue;
				}
				if (agent.avoidancePriority > other.avoidancePriority) {
					share = 1;
				}
				planes.addAgent(other.x - agent.x, other.z - agent.z, agent.velocityX, agent.velocityZ, other.velocityX, other.velocityZ, agent.radius + other.radius, agent.timeHorizon, timeStep, share, agent.id < other.id ? 1 : -1);
			}
			const velocity = new System.Float64Array(2);
			planes.solve(agent.maximumSpeed, agent.desiredX, agent.desiredZ, velocity);
			chosenX = velocity[0];
			chosenZ = velocity[1];
		}
		// 가속 한도.
		const changeX = chosenX - agent.velocityX;
		const changeZ = chosenZ - agent.velocityZ;
		const change = System.Math.sqrt(changeX * changeX + changeZ * changeZ);
		const limit = agent.maximumAcceleration * timeStep;
		if (change > limit) {
			chosenX = agent.velocityX + changeX / change * limit;
			chosenZ = agent.velocityZ + changeZ / change * limit;
		}
		agent.newX = chosenX;
		agent.newZ = chosenZ;
	}

	//==============================================================================
	// 겹친 에이전트 밀어내기. (반씩, 밖에서 옮기는 쪽은 두고 상대가 다 물러난다)
	//==============================================================================
	/**
	 * @param { NavigationMesh3D } mesh
	 */
	#separate(mesh) {
		for (let iteration = 0; iteration < SEPARATION_ITERATIONS; ++iteration) {
			let isMoved = false;
			const shiftList = [];
			for (const agent of this.#agentList) {
				let shiftX = 0;
				let shiftZ = 0;
				for (const neighbor of agent.neighborList) {
					const other = neighbor.agent;
					const combinedRadius = agent.radius + other.radius;
					let offsetX = agent.x - other.x;
					let offsetZ = agent.z - other.z;
					const distanceSquared = offsetX * offsetX + offsetZ * offsetZ;
					if (agent.isMovedExternally || distanceSquared >= combinedRadius * combinedRadius) {
						continue;
					}
					let distance = System.Math.sqrt(distanceSquared);
					if (distance < 0.0001) {
						// 한자리에 겹쳤으면 번호로 갈라선다.
						offsetX = agent.id < other.id ? -1 : 1;
						offsetZ = 0;
						distance = 1;
						shiftX += offsetX * combinedRadius * 0.5;
						continue;
					}
					const share = other.isMovedExternally ? 1 : 0.5;
					const push = (combinedRadius - distance) * share / distance;
					shiftX += offsetX * push;
					shiftZ += offsetZ * push;
				}
				shiftList.push(shiftX, shiftZ);
			}
			for (let index = 0; index < this.#agentList.length; ++index) {
				if (shiftList[index * 2] !== 0 || shiftList[index * 2 + 1] !== 0) {
					const agent = this.#agentList[index];
					slideAgent(mesh, agent, agent.x + shiftList[index * 2], agent.z + shiftList[index * 2 + 1]);
					isMoved = true;
				}
			}
			if (!isMoved) {
				return;
			}
		}
	}
}

//==============================================================================
// 에이전트를 면에 붙이고 길이 아직 쓸 수 있는지 보기.
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 * @param { boolean } isMeshChanged
 */
function placeAgent(mesh, agent, isMeshChanged) {
	if (isMeshChanged && agent.settledPoint !== null && !mesh.isPolygonValid(agent.settledPoint.polygon)) {
		agent.settledPoint = mesh.findNearestPoint(agent.settledPoint.position, agent.filter);
	}
	if (agent.state === NavigationAgentState3D.crossingLink) {
		if (agent.pendingPosition !== null) {
			agent.x = agent.pendingPosition.x;
			agent.y = agent.pendingPosition.y;
			agent.z = agent.pendingPosition.z;
			agent.pendingPosition = null;
		}
		return;
	}
	if (agent.polygon !== 0 && !mesh.isPolygonValid(agent.polygon)) {
		agent.polygon = 0;
	}
	if (agent.pendingPosition !== null) {
		const position = agent.pendingPosition;
		agent.pendingPosition = null;
		if (agent.polygon !== 0) {
			slideAgent(mesh, agent, position.x, position.z);
			const offsetX = position.x - agent.x;
			const offsetZ = position.z - agent.z;
			// 미끄러져 따라간 자리와 다르면 멀리 옮긴 것이다. (벽 너머, 다른 층)
			if (offsetX * offsetX + offsetZ * offsetZ > agent.radius * agent.radius || System.Math.abs(position.y - agent.y) > agent.height * 0.5) {
				agent.polygon = 0;
				agent.settledPoint = null;
			}
		}
		if (agent.polygon === 0) {
			agent.x = position.x;
			agent.y = position.y;
			agent.z = position.z;
		}
	}
	if (agent.polygon === 0) {
		const point = mesh.findNearestPoint(Vector3.create(agent.x, agent.y, agent.z), agent.filter);
		if (point === null) {
			agent.state = NavigationAgentState3D.offMesh;
			agent.yieldPhase = YieldPhase3D.none;
			agent.settledPoint = null;
			agent.corridor = null;
			agent.velocityX = 0;
			agent.velocityY = 0;
			agent.velocityZ = 0;
			agent.desiredX = 0;
			agent.desiredZ = 0;
			agent.newX = 0;
			agent.newZ = 0;
			return;
		}
		agent.x = point.position.x;
		agent.y = point.position.y;
		agent.z = point.position.z;
		agent.polygon = point.polygon;
		agent.yieldPhase = YieldPhase3D.none;
		agent.yieldTurnCount = 0;
		agent.corridor = null;
		agent.isPathNeeded = agent.target !== null;
		agent.state = agent.target !== null ? NavigationAgentState3D.waiting : NavigationAgentState3D.idle;
		return;
	}
	if (isMeshChanged && agent.yieldPhase !== YieldPhase3D.none) {
		// 비켜 설 자리도 있던 자리도 달라졌을 수 있다.
		agent.yieldPhase = YieldPhase3D.none;
		agent.yieldTurnCount = 0;
		agent.corridor = null;
		agent.state = agent.target !== null ? NavigationAgentState3D.waiting : NavigationAgentState3D.idle;
	}
	if (!isMeshChanged || agent.target === null) {
		return;
	}
	if (agent.corridor === null || agent.isPartial) {
		agent.isPathNeeded = true;
		return;
	}
	for (const polygon of agent.corridor.polygonList) {
		if (!mesh.isPolygonValid(polygon)) {
			agent.isPathNeeded = true;
			agent.corridor = null;
			agent.state = NavigationAgentState3D.waiting;
			return;
		}
	}
	for (const linkId of agent.corridor.linkList) {
		if (linkId !== 0) {
			agent.isPathNeeded = true;
			return;
		}
	}
}

//==============================================================================
// 길의 다음 모서리로 가는 속도 정하기.
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 * @param { number } timeStep
 */
function steerAgent(mesh, agent, timeStep) {
	agent.desiredX = 0;
	agent.desiredZ = 0;
	if (agent.polygon === 0 || agent.corridor === null) {
		return;
	}
	if (agent.state === NavigationAgentState3D.arrived) {
		// 다른 에이전트에 밀려났으면 다시 간다.
		const shiftX = agent.x - agent.arrivedX;
		const shiftZ = agent.z - agent.arrivedZ;
		if (shiftX * shiftX + shiftZ * shiftZ > agent.radius * agent.radius) {
			if (agent.isYieldEnabled || agent.yieldPhase !== YieldPhase3D.none) {
				// 지나가는 에이전트를 되밀지 않고 기다렸다가 돌아간다.
				waitAside(agent);
			}
			else {
				agent.state = NavigationAgentState3D.walking;
			}
		}
	}
	if (agent.state !== NavigationAgentState3D.walking) {
		return;
	}
	const cornerList = useSight(mesh, agent, pullString(agent.corridor, Vector3.create(agent.x, agent.y, agent.z), agent.goal));
	agent.cornerList = cornerList;
	const remaining = measureCorners(Vector3.create(agent.x, agent.y, agent.z), cornerList);
	agent.remainingDistance = remaining;

	// 이미 다다른 모서리는 건너뛴다.
	const reach = System.Math.max(0.001, agent.maximumSpeed * timeStep * 0.5);
	let index = 0;
	let offsetX = 0;
	let offsetZ = 0;
	let distance = 0;
	for (;;) {
		const corner = cornerList[index];
		offsetX = corner.position.x - agent.x;
		offsetZ = corner.position.z - agent.z;
		distance = System.Math.sqrt(offsetX * offsetX + offsetZ * offsetZ);
		if (corner.linkId !== 0 && distance <= System.Math.max(reach, agent.radius * 0.5)) {
			startLink(agent, corner.linkId, timeStep);
			return;
		}
		if (distance > reach || corner.linkId !== 0 || index + 1 >= cornerList.length) {
			break;
		}
		if (distance > 0.001) {
			// 모서리를 아직 돌지 못해 다음 모서리가 벽에 가렸으면 끝까지 간다. (건너뛰면 벽에 붙어 멈춘다)
			const next = cornerList[index + 1].position;
			const sight = castRay(mesh, new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon), next.x, next.z, agent.filter);
			if (sight.isHit) {
				break;
			}
		}
		index += 1;
	}
	agent.nextCorner = cornerList[index].position;
	const isLast = index + 1 === cornerList.length;
	if (agent.yieldPhase !== YieldPhase3D.none) {
		if (isLast && distance <= System.Math.max(reach, agent.radius * 0.1)) {
			stopYieldWalk(agent);
			return;
		}
	}
	else if (isLast && (distance <= agent.stoppingDistance || distance <= 0.001 || isTargetCrowded(agent, distance))) {
		agent.state = NavigationAgentState3D.arrived;
		agent.arrivedX = agent.x;
		agent.arrivedZ = agent.z;
		agent.remainingDistance = 0;
		agent.settledPoint = agent.settledPoint ?? new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon);
		return;
	}
	// 끝에서 멈출 수 있는 속도까지만.
	const speed = System.Math.min(agent.maximumSpeed, System.Math.sqrt(2 * agent.maximumAcceleration * remaining));
	const directionX = offsetX / distance;
	const directionZ = offsetZ / distance;
	const sway = ((agent.id * 7919) % 17 - 8) / 8 * SYMMETRY_BREAK;
	agent.desiredX = (directionX - directionZ * sway) * speed;
	agent.desiredZ = (directionZ + directionX * sway) * speed;
}

//==============================================================================
// 같은 목표에 먼저 온 이웃에 막혔는지. (여럿이 한자리로 갈 때 둘레에 서게 한다)
//==============================================================================
/**
 * @param { NavigationAgentData3D } agent
 * @param { number } distance
 * @returns { boolean }
 */
function isTargetCrowded(agent, distance) {
	// 아직 잘 나아가고 있으면 둘레를 돌아 더 다가간다.
	const speedSquared = agent.velocityX * agent.velocityX + agent.velocityZ * agent.velocityZ;
	if (speedSquared > CROWDED_SPEED * CROWDED_SPEED * agent.maximumSpeed * agent.maximumSpeed) {
		return false;
	}
	for (const neighbor of agent.neighborList) {
		const other = neighbor.agent;
		if (other.state !== NavigationAgentState3D.arrived || other.target === null) {
			continue;
		}
		const combinedRadius = agent.radius + other.radius;
		if (!isTargetShared(agent, other)) {
			continue;
		}
		const offsetX = other.x - agent.x;
		const offsetZ = other.z - agent.z;
		const goalX = other.x - agent.goal.x;
		const goalZ = other.z - agent.goal.z;
		if (offsetX * offsetX + offsetZ * offsetZ <= combinedRadius * combinedRadius * 1.21 && goalX * goalX + goalZ * goalZ <= distance * distance) {
			return true;
		}
	}
	return false;
}

//==============================================================================
// 두 에이전트의 목표가 한자리인지.
//==============================================================================
/**
 * @param { NavigationAgentData3D } agent
 * @param { NavigationAgentData3D } other
 * @returns { boolean }
 */
function isTargetShared(agent, other) {
	if (agent.target === null || other.target === null) {
		return false;
	}
	const combinedRadius = agent.radius + other.radius;
	const targetX = other.target.x - agent.target.x;
	const targetZ = other.target.z - agent.target.z;
	return targetX * targetX + targetZ * targetZ <= combinedRadius * combinedRadius;
}

//==============================================================================
// 걷는 에이전트의 남은 길이 한 자리의 둘레를 지나는 데까지의 거리. (지나지 않으면 -1)
//==============================================================================
/**
 * @param { NavigationAgentData3D } agent
 * @param { number } x
 * @param { number } z
 * @param { number } radius
 * @returns { number }
 */
function measurePathTo(agent, x, z, radius) {
	let startX = agent.x;
	let startZ = agent.z;
	let travel = 0;
	for (const corner of agent.cornerList) {
		const endX = corner.position.x;
		const endZ = corner.position.z;
		const length = System.Math.sqrt((endX - startX) * (endX - startX) + (endZ - startZ) * (endZ - startZ));
		const amount = length > 0 ? computeSegmentAmount(x, z, startX, startZ, endX, endZ) : 0;
		const offsetX = startX + (endX - startX) * amount - x;
		const offsetZ = startZ + (endZ - startZ) * amount - z;
		if (offsetX * offsetX + offsetZ * offsetZ < radius * radius) {
			return travel + length * amount;
		}
		travel += length;
		startX = endX;
		startZ = endZ;
	}
	return -1;
}

//==============================================================================
// 막힌 에이전트에게 비켜 줄 차례가 남았는지. (비켜 준 에이전트끼리만 센다)
//==============================================================================
/**
 * @param { NavigationAgentData3D } walker
 * @param { NavigationAgentData3D } agent
 * @returns { boolean }
 */
function canTakeTurn(walker, agent) {
	if (walker.yieldPhase === YieldPhase3D.none || (walker.yieldPhase === YieldPhase3D.leaving && walker.yieldTurnCount === 0)) {
		return true;
	}
	return System.Math.max(agent.yieldTurnCount, walker.yieldTurnCount) < YIELD_MAXIMUM_TURNS;
}

//==============================================================================
// 비켜 서기 시작. (설 자리가 없으면 거짓)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D[] } agentList
 * @param { NavigationAgentData3D } agent 비킬 에이전트.
 * @param { NavigationAgentData3D } walker 막힌 에이전트.
 * @returns { boolean }
 */
function startYield(mesh, agentList, agent, walker) {
	const spot = findYieldSpot(mesh, agentList, agent, walker);
	if (spot === null) {
		return false;
	}
	if (agent.yieldPhase === YieldPhase3D.none) {
		agent.yieldState = agent.state;
	}
	if (walker.yieldPhase === YieldPhase3D.none) {
		agent.yieldTurnCount = 0;
	}
	else if (walker.yieldPhase === YieldPhase3D.leaving && walker.yieldTurnCount === 0) {
		agent.yieldTurnCount = 1;
	}
	else {
		agent.yieldTurnCount = System.Math.max(agent.yieldTurnCount, walker.yieldTurnCount) + 1;
	}
	agent.yieldPhase = YieldPhase3D.leaving;
	agent.corridor = spot.corridor;
	agent.cornerList = pullString(spot.corridor, Vector3.create(agent.x, agent.y, agent.z), spot.position);
	agent.goal = spot.position;
	agent.isPartial = false;
	agent.isPathNeeded = false;
	agent.detourCount = 0;
	agent.blockedTime = 0;
	agent.stallTime = 0;
	agent.state = NavigationAgentState3D.walking;
	return true;
}

//==============================================================================
// 비켜 설 자리 찾기. (막힌 에이전트의 길을 앞으로 따라가며 옆으로 벗어날 수 있는 첫 자리, 길이 끝나면 그 너머)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D[] } agentList
 * @param { NavigationAgentData3D } agent
 * @param { NavigationAgentData3D } walker
 * @returns { { position: Vector3, corridor: any } | null }
 */
function findYieldSpot(mesh, agentList, agent, walker) {
	const combinedRadius = agent.radius + walker.radius;
	const clearance = combinedRadius * YIELD_CLEARANCE;
	const step = System.Math.max(0.05, agent.radius * 0.5);
	const limit = agent.neighborDistance * YIELD_SEARCH_SCALE;
	const start = new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon);
	const first = System.Math.max(0, measurePathTo(walker, agent.x, agent.z, combinedRadius));
	let place = first; // 다음에 볼 자리까지 길을 따라간 거리.
	let travel = 0;
	let previous = Vector3.create(walker.x, walker.y, walker.z);
	let directionX = 0;
	let directionZ = 0;
	for (const corner of walker.cornerList) {
		const end = corner.position;
		const offsetX = end.x - previous.x;
		const offsetZ = end.z - previous.z;
		const length = System.Math.sqrt(offsetX * offsetX + offsetZ * offsetZ);
		if (length > 0.001) {
			directionX = offsetX / length;
			directionZ = offsetZ / length;
			const isLeft = (agent.x - previous.x) * -directionZ + (agent.z - previous.z) * directionX >= 0;
			for (; place <= travel + length && place <= first + limit; place += step) {
				const amount = (place - travel) / length;
				const point = mesh.findNearestPoint(Vector3.create(previous.x + offsetX * amount, previous.y + (end.y - previous.y) * amount, previous.z + offsetZ * amount), agent.filter);
				if (point === null) {
					continue;
				}
				// 지금 치우친 쪽을 먼저 본다.
				for (const side of isLeft ? [1, -1] : [-1, 1]) {
					const spot = checkYieldSpot(mesh, agentList, agent, walker, start, point, -directionZ * side * clearance, directionX * side * clearance);
					if (spot !== null) {
						return spot;
					}
				}
			}
		}
		travel += length;
		previous = end;
		if (corner.linkId !== 0) {
			return null;
		}
	}
	const last = mesh.findNearestPoint(previous, agent.filter);
	if (last === null || (directionX === 0 && directionZ === 0)) {
		return null;
	}
	for (let distance = clearance; travel + distance <= first + limit; distance += step) {
		const spot = checkYieldSpot(mesh, agentList, agent, walker, start, last, directionX * distance, directionZ * distance);
		if (spot !== null) {
			return spot;
		}
	}
	return null;
}

//==============================================================================
// 비켜 설 자리로 쓸 수 있는지 보기. (면 위에서 곧게 닿고, 막힌 에이전트의 길과 선 에이전트를 비켜나고, 걸어갈 수 있다)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D[] } agentList
 * @param { NavigationAgentData3D } agent
 * @param { NavigationAgentData3D } walker
 * @param { NavigationPoint3D } start
 * @param { NavigationPoint3D } point 막힌 에이전트의 길 위의 자리.
 * @param { number } offsetX 거기서 옮길 거리.
 * @param { number } offsetZ
 * @returns { { position: Vector3, corridor: any } | null }
 */
function checkYieldSpot(mesh, agentList, agent, walker, start, point, offsetX, offsetZ) {
	const x = point.position.x + offsetX;
	const z = point.position.z + offsetZ;
	if (measurePathTo(walker, x, z, agent.radius + walker.radius) >= 0) {
		return null;
	}
	const ray = castRay(mesh, point, x, z, agent.filter);
	if (ray.isHit) {
		return null;
	}
	const position = mesh.clampToPolygon(ray.polygon, Vector3.create(x, point.position.y, z));
	for (const other of agentList) {
		// 서 있는 자리나 비켜 서러 가는 자리를 차지한 에이전트.
		if (other === agent || other === walker || (other.state === NavigationAgentState3D.walking && other.yieldPhase !== YieldPhase3D.leaving)) {
			continue;
		}
		const isWalking = other.state === NavigationAgentState3D.walking;
		const gapX = (isWalking ? other.goal.x : other.x) - x;
		const gapZ = (isWalking ? other.goal.z : other.z) - z;
		const combinedRadius = agent.radius + other.radius;
		if (System.Math.abs(other.y - position.y) < System.Math.max(agent.height, other.height) && gapX * gapX + gapZ * gapZ < combinedRadius * combinedRadius) {
			return null;
		}
	}
	const corridor = findCorridor(mesh, start, new NavigationPoint3D(position, ray.polygon), agent.filter);
	return corridor.isComplete ? { position, corridor } : null;
}

//==============================================================================
// 목표 없이 선 에이전트의 자리 적어 두기. (비켜 주는 에이전트가 밀려났으면 기다렸다가 돌아가게 한다)
//==============================================================================
/**
 * @param { NavigationAgentData3D } agent
 */
function updateIdlePlace(agent) {
	if (!agent.isYieldEnabled || agent.polygon === 0) {
		agent.settledPoint = null;
		return;
	}
	if (agent.settledPoint === null) {
		agent.settledPoint = new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon);
		return;
	}
	const shiftX = agent.x - agent.settledPoint.position.x;
	const shiftZ = agent.z - agent.settledPoint.position.z;
	if (shiftX * shiftX + shiftZ * shiftZ > agent.radius * agent.radius) {
		waitAside(agent);
	}
}

//==============================================================================
// 밀려난 자리에서 기다리기. (길이 비면 선 자리로 돌아간다)
//==============================================================================
/**
 * @param { NavigationAgentData3D } agent
 */
function waitAside(agent) {
	if (agent.settledPoint === null) {
		// 있던 자리의 면이 없어졌다.
		agent.settledPoint = new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon);
	}
	if (agent.yieldPhase === YieldPhase3D.none) {
		agent.yieldState = agent.state;
	}
	if (agent.neighborList.some((neighbor) => neighbor.agent.state === NavigationAgentState3D.walking && neighbor.agent.yieldPhase === YieldPhase3D.none)) {
		agent.yieldTurnCount = 0;
	}
	agent.yieldPhase = YieldPhase3D.leaving;
	stopYieldWalk(agent);
}

//==============================================================================
// 선 자리를 지나갈 에이전트가 남았는지.
//==============================================================================
/**
 * @param { NavigationAgentData3D[] } agentList
 * @param { NavigationAgentData3D } agent
 * @returns { boolean }
 */
function isPlaceNeeded(agentList, agent) {
	const home = agent.settledPoint.position;
	for (const other of agentList) {
		if (other === agent || other.state !== NavigationAgentState3D.walking) {
			continue;
		}
		const distance = measurePathTo(other, home.x, home.z, agent.radius + other.radius);
		if (distance >= 0 && distance <= agent.neighborDistance * YIELD_SEARCH_SCALE) {
			return true;
		}
	}
	return false;
}

//==============================================================================
// 선 자리를 다른 에이전트가 차지하고 섰는지.
//==============================================================================
/**
 * @param { NavigationAgentData3D[] } agentList
 * @param { NavigationAgentData3D } agent
 * @returns { boolean }
 */
function isPlaceTaken(agentList, agent) {
	const home = agent.settledPoint.position;
	for (const other of agentList) {
		const combinedRadius = agent.radius + other.radius;
		const isStanding = other.yieldPhase === YieldPhase3D.none && (other.state === NavigationAgentState3D.arrived || other.state === NavigationAgentState3D.idle);
		const offsetX = other.x - home.x;
		const offsetZ = other.z - home.z;
		if (other !== agent && isStanding && System.Math.abs(other.y - home.y) < System.Math.max(agent.height, other.height) && offsetX * offsetX + offsetZ * offsetZ < combinedRadius * combinedRadius) {
			return true;
		}
	}
	return false;
}

//==============================================================================
// 선 자리로 돌아가기 시작. (돌아갈 길에 걷는 에이전트가 있으면 기다리고, 갈 수 없게 됐으면 여기에 머문다)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D[] } agentList
 * @param { NavigationAgentData3D } agent
 */
function startReturn(mesh, agentList, agent) {
	const position = Vector3.create(agent.x, agent.y, agent.z);
	const corridor = findCorridor(mesh, new NavigationPoint3D(position, agent.polygon), agent.settledPoint, agent.filter);
	if (!corridor.isComplete || agent.yieldTurnCount >= YIELD_MAXIMUM_TURNS) {
		agent.yieldPhase = YieldPhase3D.returning;
		stopYieldWalk(agent);
		return;
	}
	agent.cornerList = pullString(corridor, position, agent.settledPoint.position);
	for (const other of agentList) {
		if (other !== agent && other.state === NavigationAgentState3D.walking && measurePathTo(agent, other.x, other.z, agent.radius + other.radius) >= 0) {
			return;
		}
	}
	agent.yieldPhase = YieldPhase3D.returning;
	agent.yieldTurnCount += 1;
	agent.corridor = corridor;
	agent.goal = agent.settledPoint.position;
	agent.isPartial = false;
	agent.detourCount = 0;
	agent.blockedTime = 0;
	agent.stallTime = 0;
	agent.state = NavigationAgentState3D.walking;
}

//==============================================================================
// 비켜 서러 가기나 돌아가기를 마치기. (돌아왔으면 비키기 앞의 상태로)
//==============================================================================
/**
 * @param { NavigationAgentData3D } agent
 */
function stopYieldWalk(agent) {
	agent.state = NavigationAgentState3D.arrived;
	agent.arrivedX = agent.x;
	agent.arrivedZ = agent.z;
	agent.remainingDistance = 0;
	agent.blockedTime = 0;
	agent.stallTime = 0;
	agent.desiredX = 0;
	agent.desiredZ = 0;
	if (agent.yieldPhase === YieldPhase3D.leaving) {
		return;
	}
	agent.yieldPhase = YieldPhase3D.none;
	agent.settledPoint = new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon);
	if (agent.yieldState === NavigationAgentState3D.idle) {
		agent.state = NavigationAgentState3D.idle;
		agent.corridor = null;
		agent.goal = null;
		agent.nextCorner = null;
	}
}

//==============================================================================
// 이음 건너기 시작. (길에서 이음까지를 잘라 낸다)
//==============================================================================
/**
 * @param { NavigationAgentData3D } agent
 * @param { number } linkId
 * @param { number } timeStep
 */
function startLink(agent, linkId, timeStep) {
	const corridor = agent.corridor;
	const transition = corridor.linkList.indexOf(linkId);
	const base = transition * 6;
	agent.state = NavigationAgentState3D.crossingLink;
	agent.linkId = linkId;
	agent.linkStart = Vector3.create(agent.x, agent.y, agent.z);
	agent.linkEnd = Vector3.create(corridor.portalList[base + 3], corridor.portalList[base + 4], corridor.portalList[base + 5]);
	agent.linkProgress = 0;
	agent.linkDuration = System.Math.max(timeStep, agent.linkEnd.distance(agent.linkStart) / System.Math.max(0.001, agent.maximumSpeed));
	agent.isLinkFinished = false;
	agent.nextCorner = agent.linkEnd;
	corridor.polygonList = corridor.polygonList.slice(transition + 1);
	corridor.portalList = corridor.portalList.slice(base + 6);
	corridor.linkList = corridor.linkList.slice(transition + 1);
}

//==============================================================================
// 에이전트 옮기기.
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 * @param { number } timeStep
 */
function moveAgent(mesh, agent, timeStep) {
	if (agent.state === NavigationAgentState3D.crossingLink) {
		crossLink(mesh, agent, timeStep);
		return;
	}
	if (agent.polygon === 0) {
		return;
	}
	agent.velocityX = agent.newX;
	agent.velocityY = 0;
	agent.velocityZ = agent.newZ;
	if (agent.isMovedExternally || (agent.velocityX === 0 && agent.velocityZ === 0)) {
		return;
	}
	const startX = agent.x;
	const startZ = agent.z;
	const targetX = startX + agent.velocityX * timeStep;
	const targetZ = startZ + agent.velocityZ * timeStep;
	slideAgent(mesh, agent, targetX, targetZ);
	if (agent.x !== targetX || agent.z !== targetZ) {
		agent.velocityX = (agent.x - startX) / timeStep;
		agent.velocityZ = (agent.z - startZ) / timeStep;
	}
}

//==============================================================================
// 이음 건너기. (두 끝을 곧게 잇는다, 밖에서 옮기는 에이전트는 finishLink 를 기다린다)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 * @param { number } timeStep
 */
function crossLink(mesh, agent, timeStep) {
	agent.linkProgress = System.Math.min(1, agent.linkProgress + timeStep / agent.linkDuration);
	agent.velocityX = (agent.linkEnd.x - agent.linkStart.x) / agent.linkDuration;
	agent.velocityY = (agent.linkEnd.y - agent.linkStart.y) / agent.linkDuration;
	agent.velocityZ = (agent.linkEnd.z - agent.linkStart.z) / agent.linkDuration;
	if (!agent.isMovedExternally) {
		agent.x = agent.linkStart.x + (agent.linkEnd.x - agent.linkStart.x) * agent.linkProgress;
		agent.y = agent.linkStart.y + (agent.linkEnd.y - agent.linkStart.y) * agent.linkProgress;
		agent.z = agent.linkStart.z + (agent.linkEnd.z - agent.linkStart.z) * agent.linkProgress;
	}
	if (!(agent.isMovedExternally ? agent.isLinkFinished : agent.linkProgress >= 1)) {
		return;
	}
	agent.linkId = 0;
	agent.linkStart = null;
	agent.linkEnd = null;
	agent.isLinkFinished = false;
	agent.velocityY = 0;
	const isCorridorUsable = agent.corridor !== null && mesh.isPolygonValid(agent.corridor.polygonList[0]);
	if (!isCorridorUsable || agent.isMovedExternally) {
		// 내린 자리에서 면을 다시 찾는다.
		agent.polygon = 0;
		agent.state = NavigationAgentState3D.waiting;
		return;
	}
	agent.polygon = agent.corridor.polygonList[0];
	agent.state = NavigationAgentState3D.walking;
}

//==============================================================================
// 면 위로 미끄러뜨리고 길의 앞을 고치기.
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 * @param { number } targetX
 * @param { number } targetZ
 */
function slideAgent(mesh, agent, targetX, targetZ) {
	const move = moveAlongSurface(mesh, new NavigationPoint3D(Vector3.create(agent.x, agent.y, agent.z), agent.polygon), targetX, targetZ, agent.filter);
	agent.x = move.x;
	agent.y = move.y;
	agent.z = move.z;
	agent.polygon = move.polygon;
	const corridor = agent.corridor;
	if (corridor === null || corridor.polygonList[0] === move.polygon) {
		return;
	}
	// 지난 다각형 가운데 길에서 가장 앞선 것까지 길을 자르고, 거기서 벗어난 만큼은 앞에 붙인다.
	let corridorIndex = -1;
	let visitedIndex = -1;
	for (let index = corridor.polygonList.length - 1; index >= 0 && corridorIndex < 0; --index) {
		const visited = move.polygonList.lastIndexOf(corridor.polygonList[index]);
		if (visited >= 0) {
			corridorIndex = index;
			visitedIndex = visited;
		}
	}
	if (corridorIndex < 0) {
		agent.yieldPhase = YieldPhase3D.none;
		agent.isPathNeeded = agent.target !== null;
		agent.corridor = null;
		agent.state = agent.target !== null ? NavigationAgentState3D.waiting : NavigationAgentState3D.idle;
		return;
	}
	const polygonList = [];
	const portalList = [];
	const linkList = [];
	for (let index = move.polygonList.length - 1; index > visitedIndex; --index) {
		polygonList.push(move.polygonList[index]);
		linkList.push(0);
		pushPortal(mesh, move.polygonList[index], move.polygonList[index - 1], portalList);
	}
	agent.detourCount = polygonList.length === 0 ? 0 : agent.detourCount + polygonList.length;
	if (agent.detourCount > MAXIMUM_DETOUR_COUNT && agent.yieldPhase === YieldPhase3D.none) {
		agent.isPathNeeded = agent.target !== null;
	}
	corridor.polygonList = polygonList.concat(corridor.polygonList.slice(corridorIndex));
	corridor.portalList = portalList.concat(corridor.portalList.slice(corridorIndex * 6));
	corridor.linkList = linkList.concat(corridor.linkList.slice(corridorIndex));
	if (polygonList.length > 0) {
		useNearPolygon(mesh, agent);
	}
}

//==============================================================================
// 맞닿은 두 다각형의 문턱 더하기. (닿지 않으면 거짓)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { number } polygon
 * @param { number } next
 * @param { number[] } portalList
 * @returns { boolean }
 */
function pushPortal(mesh, polygon, next, portalList) {
	const tile = mesh.getTileOfPolygon(polygon);
	for (let link = tile.linkFirst[polygon % POLYGON_RANGE]; link >= 0; link = tile.linkNext[link]) {
		if (tile.linkTarget[link] === next) {
			const portal = new System.Float64Array(6);
			tile.writePortal(polygon % POLYGON_RANGE, link, portal, 0);
			portalList.push(...portal);
			return true;
		}
	}
	return false;
}

//==============================================================================
// 길의 앞을 다른 다각형들로 바꾸기. (바꾼 길이 더 짧을 때만)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 * @param { number[] } frontList 선 다각형부터 길과 만나는 다각형까지.
 * @param { number } corridorIndex 만나는 다각형의 길에서의 차례. (길의 끝까지 다 바꾸면 -1)
 */
function replaceCorridorFront(mesh, agent, frontList, corridorIndex) {
	const corridor = agent.corridor;
	const readCost = (polygon) => agent.filter.getAreaCost(mesh.getTileOfPolygon(polygon).data.polygonAreas[polygon % POLYGON_RANGE]);
	const replacedList = corridorIndex >= 0 ? corridor.polygonList.slice(0, corridorIndex + 1) : corridor.polygonList;
	if (System.Math.max(...frontList.map(readCost)) > System.Math.min(...replacedList.map(readCost))) {
		// 비싼 구역을 돌아가던 길이다.
		return;
	}
	const portalList = [];
	for (let index = 0; index + 1 < frontList.length; ++index) {
		if (!pushPortal(mesh, frontList[index], frontList[index + 1], portalList)) {
			return;
		}
	}
	const shorter = new NavigationCorridor3D();
	shorter.isComplete = corridor.isComplete;
	shorter.cost = corridor.cost;
	shorter.polygonList = frontList.slice();
	shorter.portalList = portalList;
	shorter.linkList = frontList.slice(1).fill(0);
	if (corridorIndex >= 0) {
		shorter.polygonList = shorter.polygonList.concat(corridor.polygonList.slice(corridorIndex + 1));
		shorter.portalList = shorter.portalList.concat(corridor.portalList.slice(corridorIndex * 6));
		shorter.linkList = shorter.linkList.concat(corridor.linkList.slice(corridorIndex));
	}
	const position = Vector3.create(agent.x, agent.y, agent.z);
	if (measureCorners(position, pullString(shorter, position, agent.goal)) < measureCorners(position, pullString(corridor, position, agent.goal))) {
		agent.corridor = shorter;
	}
}

//==============================================================================
// 밀려나 앞에 붙은 길이 돌아가면 질러가기. (선 다각형이 길의 더 먼 다각형과 바로 닿을 때)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 */
function useNearPolygon(mesh, agent) {
	const polygonList = agent.corridor.polygonList;
	const tile = mesh.getTileOfPolygon(polygonList[0]);
	let farIndex = 1;
	for (let link = tile.linkFirst[polygonList[0] % POLYGON_RANGE]; link >= 0; link = tile.linkNext[link]) {
		farIndex = System.Math.max(farIndex, polygonList.lastIndexOf(tile.linkTarget[link]));
	}
	if (farIndex > 1) {
		replaceCorridorFront(mesh, agent, [polygonList[0], polygonList[farIndex]], farIndex);
	}
}

//==============================================================================
// 다음다음 꺾이는 점이 바로 보이면 곧게 가기. (밀려난 자리에서는 처음 찾은 길이 돌아가는 길일 수 있다)
//==============================================================================
/**
 * @param { NavigationMesh3D } mesh
 * @param { NavigationAgentData3D } agent
 * @param { NavigationPathPoint3D[] } cornerList 지금 길의 꺾이는 점.
 * @returns { NavigationPathPoint3D[] } 고른 길의 꺾이는 점.
 */
function useSight(mesh, agent, cornerList) {
	if (cornerList.length < 2 || cornerList[0].linkId !== 0) {
		return cornerList;
	}
	const position = Vector3.create(agent.x, agent.y, agent.z);
	const next = cornerList[1].position;
	const sight = castRay(mesh, new NavigationPoint3D(position, agent.polygon), next.x, next.z, agent.filter);
	const corridorIndex = agent.corridor.polygonList.lastIndexOf(sight.polygon);
	// 목표가 두 다각형의 경계에 있으면 길에 없는 쪽에서 끝날 수 있다.
	const isGoalSeen = corridorIndex < 0 && cornerList.length === 2 && cornerList[1].linkId === 0;
	if (sight.isHit || (corridorIndex <= 0 && !isGoalSeen)) {
		return cornerList;
	}
	if (isGoalSeen && System.Math.abs(mesh.getTileOfPolygon(sight.polygon).getHeight(sight.polygon % POLYGON_RANGE, next.x, next.z) - next.y) > mesh.getSettingsReference().stepHeight) {
		// 다른 층이다.
		return cornerList;
	}
	replaceCorridorFront(mesh, agent, sight.polygonList, corridorIndex);
	return pullString(agent.corridor, position, agent.goal);
}

//==============================================================================
// 꺾이는 점들을 잇는 길이.
//==============================================================================
/**
 * @param { Vector3 } start
 * @param { NavigationPathPoint3D[] } cornerList
 * @returns { number }
 */
function measureCorners(start, cornerList) {
	let length = 0;
	let previous = start;
	for (const corner of cornerList) {
		const offsetX = corner.position.x - previous.x;
		const offsetY = corner.position.y - previous.y;
		const offsetZ = corner.position.z - previous.z;
		length += System.Math.sqrt(offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ);
		previous = corner.position;
	}
	return length;
}
