//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { chooseUsableNumber, isUsableNumber, isUsableVector } from "../physics3d/physicsmath3d.js";
import { NavigationMesh3D } from "./navigationmesh3d.js";
import { computeSegmentAmount } from "./navigationtile3d.js";
import { NavigationPathPoint3D, NavigationPoint3D, NavigationQueryFilter3D, castRay, collectWalls, findCorridor, moveAlongSurface, pullString } from "./navigationquery3d.js";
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
		agent.corridor = null;
		agent.isPathNeeded = agent.target !== null;
		agent.state = agent.target !== null ? NavigationAgentState3D.waiting : NavigationAgentState3D.idle;
		return;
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
			agent.state = NavigationAgentState3D.walking;
		}
	}
	if (agent.state !== NavigationAgentState3D.walking) {
		return;
	}
	const cornerList = pullString(agent.corridor, Vector3.create(agent.x, agent.y, agent.z), agent.goal);
	let remaining = 0;
	let previousX = agent.x;
	let previousY = agent.y;
	let previousZ = agent.z;
	for (const corner of cornerList) {
		const offsetX = corner.position.x - previousX;
		const offsetY = corner.position.y - previousY;
		const offsetZ = corner.position.z - previousZ;
		remaining += System.Math.sqrt(offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ);
		previousX = corner.position.x;
		previousY = corner.position.y;
		previousZ = corner.position.z;
	}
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
	if (isLast && (distance <= agent.stoppingDistance || distance <= 0.001 || isTargetCrowded(agent, distance))) {
		agent.state = NavigationAgentState3D.arrived;
		agent.arrivedX = agent.x;
		agent.arrivedZ = agent.z;
		agent.remainingDistance = 0;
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
		const targetX = other.target.x - agent.target.x;
		const targetZ = other.target.z - agent.target.z;
		if (targetX * targetX + targetZ * targetZ > combinedRadius * combinedRadius) {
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
		agent.isPathNeeded = agent.target !== null;
		agent.corridor = null;
		agent.state = agent.target !== null ? NavigationAgentState3D.waiting : NavigationAgentState3D.idle;
		return;
	}
	const polygonList = [];
	const portalList = [];
	const linkList = [];
	const portal = new System.Float64Array(6);
	for (let index = move.polygonList.length - 1; index > visitedIndex; --index) {
		const polygon = move.polygonList[index];
		const next = move.polygonList[index - 1];
		const tile = mesh.getTileOfPolygon(polygon);
		for (let link = tile.linkFirst[polygon % POLYGON_RANGE]; link >= 0; link = tile.linkNext[link]) {
			if (tile.linkTarget[link] === next) {
				tile.writePortal(polygon % POLYGON_RANGE, link, portal, 0);
				break;
			}
		}
		polygonList.push(polygon);
		linkList.push(0);
		for (let component = 0; component < 6; ++component) {
			portalList.push(portal[component]);
		}
	}
	agent.detourCount = polygonList.length === 0 ? 0 : agent.detourCount + polygonList.length;
	if (agent.detourCount > MAXIMUM_DETOUR_COUNT) {
		agent.isPathNeeded = agent.target !== null;
	}
	corridor.polygonList = polygonList.concat(corridor.polygonList.slice(corridorIndex));
	corridor.portalList = portalList.concat(corridor.portalList.slice(corridorIndex * 6));
	corridor.linkList = linkList.concat(corridor.linkList.slice(corridorIndex));
}
