//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { NAVIGATION3D_MAXIMUM_AREAS } from "./navigationsettings3d.js";
import { NavigationTile3D, computeSegmentAmount } from "./navigationtile3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 꼭지가 문의 선 위에 있다고 보는 기울기.
const STRAIGHT_FUNNEL_SINE = 0.000001;
// 다각형 번호에서 다각형이 차지하는 수.
const POLYGON_RANGE = 65536;
// 타일 자리의 한도.
const TILE_LIMIT = 1048576;


//==============================================================================
// 찾기 필터. (구역 값마다 비용과 막기, 자리를 찾을 범위)
//==============================================================================
/**
 * @example <caption>늪을 피하고 문을 막는 필터</caption>
 * import { NavigationQueryFilter3D } from "./vanilla.js";
 *
 * const swamp = 2;
 * const door = 3;
 * const filter = new NavigationQueryFilter3D();
 * filter.setAreaCost(swamp, 5);
 * filter.setAreaBlocked(door, true);
 * console.log(filter.getAreaCost(swamp), filter.isAreaBlocked(door)); // 5 true
 */
export class NavigationQueryFilter3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ searchHalfExtents; // 준 자리에서 면을 찾을 범위. (반 크기)
	/** @type { number } */ maximumNodeCount; // 길을 찾으며 볼 다각형의 한도. (0 이면 끝까지)
	/** @private @type { Float64Array } */ #areaCosts; // 값마다 비용. (거리에 곱한다)
	/** @private @type { Uint8Array } */ #areaBlocked; // 값마다 막혔는지.
	/** @private @type { number } */ #minimumCost; // 가장 싼 비용. (남은 거리의 어림에 쓴다)

	//==============================================================================
	// 생성. (모든 구역의 비용이 1, 막힌 구역 없음)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.searchHalfExtents = Vector3.create(1, 2, 1);
		this.maximumNodeCount = 0;
		this.#areaCosts = new System.Float64Array(NAVIGATION3D_MAXIMUM_AREAS).fill(1);
		this.#areaBlocked = new System.Uint8Array(NAVIGATION3D_MAXIMUM_AREAS);
		this.#minimumCost = 1;
	}

	//==============================================================================
	// 구역의 비용 설정.
	//==============================================================================
	/**
	 * @param { number } area 구역 값.
	 * @param { number } cost 거리에 곱할 비용. (0 보다 커야 한다, 1 이 보통 땅)
	 */
	setAreaCost(area, cost) {
		if (area >= 0 && area < NAVIGATION3D_MAXIMUM_AREAS && cost > 0) {
			this.#areaCosts[area] = cost;
			this.#minimumCost = this.#areaCosts[0];
			for (let index = 1; index < NAVIGATION3D_MAXIMUM_AREAS; ++index) {
				this.#minimumCost = System.Math.min(this.#minimumCost, this.#areaCosts[index]);
			}
		}
	}

	//==============================================================================
	// 구역의 비용 반환.
	//==============================================================================
	/**
	 * @param { number } area 구역 값.
	 * @returns { number } 비용. (없는 값이면 1)
	 */
	getAreaCost(area) {
		return area >= 0 && area < NAVIGATION3D_MAXIMUM_AREAS ? this.#areaCosts[area] : 1;
	}

	//==============================================================================
	// 구역 막기 설정. (막힌 구역은 찾지도 지나가지도 않는다)
	//==============================================================================
	/**
	 * @param { number } area 구역 값.
	 * @param { boolean } isBlocked 막을지.
	 */
	setAreaBlocked(area, isBlocked) {
		if (area >= 0 && area < NAVIGATION3D_MAXIMUM_AREAS) {
			this.#areaBlocked[area] = isBlocked ? 1 : 0;
		}
	}

	//==============================================================================
	// 구역이 막혔는지.
	//==============================================================================
	/**
	 * @param { number } area 구역 값.
	 * @returns { boolean } 막혔으면 참.
	 */
	isAreaBlocked(area) {
		return area >= 0 && area < NAVIGATION3D_MAXIMUM_AREAS && this.#areaBlocked[area] !== 0;
	}

	//==============================================================================
	// 가장 싼 비용 반환. (안에서 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { number }
	 */
	getMinimumCost() {
		return this.#minimumCost;
	}
}


//==============================================================================
// 메시 위의 자리. (면에 붙인 점과 그 다각형)
//==============================================================================
/**
 * @example <caption>자리에서 가장 가까운 면 찾기</caption>
 * import { Box3D, NavigationMesh3D, NavigationMeshSettings3D, NavigationMeshSource3D, NavigationQueryFilter3D, Vector3 } from "./vanilla.js";
 *
 * const source = new NavigationMeshSource3D();
 * source.addShape(Box3D.makeBox(10, 0.5, 10), Vector3.create(0, -0.5, 0));
 * const mesh = NavigationMesh3D.build(new NavigationMeshSettings3D(), source);
 * const point = mesh.findNearestPoint(Vector3.create(3, 1, 2), new NavigationQueryFilter3D());
 * console.log(point.position.x, point.position.y, point.position.z); // 3 0 2
 */
export class NavigationPoint3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ position; // 면 위의 자리. (월드)
	/** @type { number } */ polygon; // 다각형 번호. (타일이 다시 구워지면 무효가 된다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Vector3 } position 자리.
	 * @param { number } polygon 다각형 번호.
	 */
	constructor(position, polygon) {
		super();
		this.position = position;
		this.polygon = polygon;
	}
}


//==============================================================================
// 길 찾기의 결과.
//==============================================================================
/** @enum { number } */
export const NavigationPathStatus3D = System.Object.freeze({
	complete: 0, // 목표까지 닿는다.
	partial: 1, // 닿을 수 없어 가장 가까운 데까지만 간다.
	invalid: 2, // 시작이나 목표의 둘레에 면이 없다.
});


//==============================================================================
// 길의 꺾이는 점 하나.
//==============================================================================
/**
 * @example <caption>사다리로 가는 점인지 보기</caption>
 * import { NavigationPathPoint3D, Vector3 } from "./vanilla.js";
 *
 * const pathPoint = new NavigationPathPoint3D(Vector3.zero(), 0, 7);
 * console.log(pathPoint.linkId !== 0); // true
 */
export class NavigationPathPoint3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { Vector3 } */ position; // 자리. (월드)
	/** @type { number } */ polygon; // 이 점에서 들어서는 다각형 번호.
	/** @type { number } */ linkId; // 이 점에서 다음 점까지가 이음이면 그 번호. (아니면 0)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { Vector3 } position 자리.
	 * @param { number } polygon 다각형 번호.
	 * @param { number } linkId 이음 번호.
	 */
	constructor(position, polygon, linkId) {
		super();
		this.position = position;
		this.polygon = polygon;
		this.linkId = linkId;
	}
}


//==============================================================================
// 찾은 길.
//==============================================================================
/**
 * @example <caption>길을 찾아 길이 읽기</caption>
 * import { Box3D, NavigationMesh3D, NavigationMeshSettings3D, NavigationMeshSource3D, NavigationPathStatus3D, NavigationQueryFilter3D, Vector3 } from "./vanilla.js";
 *
 * const source = new NavigationMeshSource3D();
 * source.addShape(Box3D.makeBox(10, 0.5, 10), Vector3.create(0, -0.5, 0));
 * source.addShape(Box3D.makeBox(0.5, 2, 6), Vector3.create(0, 1, 0));
 * const mesh = NavigationMesh3D.build(new NavigationMeshSettings3D(), source);
 * const path = mesh.findPath(Vector3.create(-5, 0, 0), Vector3.create(5, 0, 0), new NavigationQueryFilter3D());
 * console.log(path.status === NavigationPathStatus3D.complete, path.points.length, path.getLength() > 10);
 */
export class NavigationPath3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { NavigationPathStatus3D } */ status; // 결과.
	/** @type { NavigationPathPoint3D[] } */ points; // 시작부터 끝까지 꺾이는 점.
	/** @type { number[] } */ polygons; // 지나는 다각형 번호.
	/** @type { number } */ cost; // 구역 비용까지 곱한 어림 비용.

	//==============================================================================
	// 생성. (빈 길)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.status = NavigationPathStatus3D.invalid;
		this.points = [];
		this.polygons = [];
		this.cost = 0;
	}

	//==============================================================================
	// 길이 반환. (꺾이는 점을 곧게 이은 길이)
	//==============================================================================
	/**
	 * @returns { number } 길이.
	 */
	getLength() {
		let length = 0;
		for (let index = 1; index < this.points.length; ++index) {
			length += this.points[index].position.distance(this.points[index - 1].position);
		}
		return length;
	}
}


//==============================================================================
// 면 위로 쏜 광선의 결과.
//==============================================================================
/**
 * @example <caption>벽에 막힌 자리 읽기</caption>
 * import { Box3D, NavigationMesh3D, NavigationMeshSettings3D, NavigationMeshSource3D, NavigationQueryFilter3D, Vector3 } from "./vanilla.js";
 *
 * const source = new NavigationMeshSource3D();
 * source.addShape(Box3D.makeBox(10, 0.5, 10), Vector3.create(0, -0.5, 0));
 * const mesh = NavigationMesh3D.build(new NavigationMeshSettings3D(), source);
 * const filter = new NavigationQueryFilter3D();
 * const start = mesh.findNearestPoint(Vector3.zero(), filter);
 * const result = mesh.raycast(start, Vector3.create(20, 0, 0), filter);
 * console.log(result.isHit, result.position.x > 9, result.normal.x); // true true -1
 */
export class NavigationRaycastResult3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { boolean } */ isHit; // 끝에 닿기 전에 막혔는지.
	/** @type { number } */ fraction; // 간 거리의 비. (막히지 않으면 1)
	/** @type { Vector3 } */ position; // 멈춘 자리. (면 위)
	/** @type { Vector3 } */ normal; // 막은 변의 안쪽 방향. (수평 단위, 막히지 않으면 0)
	/** @type { number } */ polygon; // 멈춘 다각형 번호.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.isHit = false;
		this.fraction = 1;
		this.position = Vector3.zero();
		this.normal = Vector3.zero();
		this.polygon = 0;
	}
}


//==============================================================================
// 가장 가까운 벽의 자리.
//==============================================================================
/**
 * @example <caption>벽까지의 거리</caption>
 * import { Box3D, NavigationMesh3D, NavigationMeshSettings3D, NavigationMeshSource3D, NavigationQueryFilter3D, Vector3 } from "./vanilla.js";
 *
 * const source = new NavigationMeshSource3D();
 * source.addShape(Box3D.makeBox(4, 0.5, 4), Vector3.create(0, -0.5, 0));
 * const mesh = NavigationMesh3D.build(new NavigationMeshSettings3D(), source);
 * const filter = new NavigationQueryFilter3D();
 * const point = mesh.findNearestPoint(Vector3.create(3, 0, 0), filter);
 * const edge = mesh.findClosestEdge(point, 5, filter);
 * console.log(edge.distance.toFixed(2)); // 0.60
 */
export class NavigationEdgeResult3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ distance; // 벽까지의 수평 거리.
	/** @type { Vector3 } */ position; // 벽 위의 가장 가까운 자리.
	/** @type { Vector3 } */ normal; // 벽에서 안쪽으로 향하는 방향. (수평 단위)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } distance 거리.
	 * @param { Vector3 } position 자리.
	 * @param { Vector3 } normal 방향.
	 */
	constructor(distance, position, normal) {
		super();
		this.distance = distance;
		this.position = position;
		this.normal = normal;
	}
}


//==============================================================================
// 다각형들의 길. (안에서 쓴다)
//==============================================================================
export class NavigationCorridor3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.polygonList = []; // 지나는 다각형 번호.
		this.portalList = []; // 다음 다각형으로 가는 문턱. (오른쪽 끝과 왼쪽 끝, 이음이면 들어가는 자리와 나오는 자리, 여섯 값씩)
		this.linkList = []; // 다음 다각형으로 가는 이음의 번호. (변으로 가면 0)
		this.isComplete = false;
		this.cost = 0;
	}
}

//==============================================================================
// 가장 가까운 면의 자리 찾기.
//==============================================================================
/**
 * @param { any } mesh
 * @param { number } x
 * @param { number } y
 * @param { number } z
 * @param { Vector3 } halfExtents
 * @param { NavigationQueryFilter3D } filter
 * @returns { NavigationPoint3D | null }
 */
export function findNearestPoint(mesh, x, y, z, halfExtents, filter) {
	const settings = mesh.getSettingsReference();
	const tileLength = settings.tileSize * settings.cellSize;
	const firstTileX = System.Math.max(-TILE_LIMIT, System.Math.floor((x - halfExtents.x) / tileLength));
	const lastTileX = System.Math.min(TILE_LIMIT, System.Math.floor((x + halfExtents.x) / tileLength));
	const firstTileZ = System.Math.max(-TILE_LIMIT, System.Math.floor((z - halfExtents.z) / tileLength));
	const lastTileZ = System.Math.min(TILE_LIMIT, System.Math.floor((z + halfExtents.z) / tileLength));
	const boundary = new System.Float64Array(2);
	let bestDistance = System.Number.MAX_VALUE;
	let bestDrop = System.Number.MAX_VALUE;
	let bestX = 0;
	let bestY = 0;
	let bestZ = 0;
	let bestPolygon = 0;
	// 범위가 타일 수보다 넓으면 있는 타일만 훑는다. (어느 쪽이든 z, x 차례)
	const tileList = [];
	if ((lastTileX - firstTileX + 1) * (lastTileZ - firstTileZ + 1) > mesh.getTileCount()) {
		for (const tile of mesh.getSortedTiles()) {
			if (tile.data.x >= firstTileX && tile.data.x <= lastTileX && tile.data.z >= firstTileZ && tile.data.z <= lastTileZ) {
				tileList.push(tile);
			}
		}
	}
	else {
		for (let tileZ = firstTileZ; tileZ <= lastTileZ; ++tileZ) {
			for (let tileX = firstTileX; tileX <= lastTileX; ++tileX) {
				const tile = mesh.getTileAt(tileX, tileZ);
				if (tile !== null) {
					tileList.push(tile);
				}
			}
		}
	}
	for (const tile of tileList) {
		const bounds = tile.bounds;
		for (let polygon = 0; polygon < tile.data.polygonCount; ++polygon) {
			if (bounds[polygon * 6] > x + halfExtents.x || bounds[polygon * 6 + 3] < x - halfExtents.x || bounds[polygon * 6 + 1] > y + halfExtents.y || bounds[polygon * 6 + 4] < y - halfExtents.y || bounds[polygon * 6 + 2] > z + halfExtents.z || bounds[polygon * 6 + 5] < z - halfExtents.z || filter.isAreaBlocked(tile.data.polygonAreas[polygon])) {
				continue;
			}
			let pointX = x;
			let pointZ = z;
			let distance = 0;
			const isOver = tile.containsPoint(polygon, x, z, 0);
			if (!isOver) {
				distance = tile.findBoundaryPoint(polygon, x, z, boundary);
				pointX = boundary[0];
				pointZ = boundary[1];
				if (System.Math.abs(pointX - x) > halfExtents.x || System.Math.abs(pointZ - z) > halfExtents.z) {
					continue;
				}
			}
			const height = tile.getHeight(polygon, pointX, pointZ);
			const drop = System.Math.abs(y - height);
			if (drop > halfExtents.y) {
				continue;
			}
			// 바로 위나 아래의 면은 턱 높이 안이면 거리가 없는 것으로 본다.
			const excess = isOver ? System.Math.max(0, drop - settings.stepHeight) : drop;
			distance += excess * excess;
			if (distance < bestDistance || (distance === bestDistance && drop < bestDrop)) {
				bestDistance = distance;
				bestDrop = drop;
				bestX = pointX;
				bestY = height;
				bestZ = pointZ;
				bestPolygon = tile.getReference(polygon);
			}
		}
	}
	if (bestPolygon === 0) {
		return null;
	}
	return new NavigationPoint3D(Vector3.create(bestX, bestY, bestZ), bestPolygon);
}

//==============================================================================
// 문턱 위에서 앞 점과 목표를 잇는 길이 가장 짧은 자리의 비. (목표가 같은 쪽이면 거울에 비춰 셈한다)
//==============================================================================
/**
 * @param { number } fromX
 * @param { number } fromZ
 * @param { Float64Array } portal
 * @param { number } goalX
 * @param { number } goalZ
 * @returns { number }
 */
function choosePortalAmount(fromX, fromZ, portal, goalX, goalZ) {
	const directionX = portal[3] - portal[0];
	const directionZ = portal[5] - portal[2];
	const lengthSquared = directionX * directionX + directionZ * directionZ;
	if (lengthSquared <= 0) {
		return 0;
	}
	const fromAlong = ((fromX - portal[0]) * directionX + (fromZ - portal[2]) * directionZ) / lengthSquared;
	const goalAlong = ((goalX - portal[0]) * directionX + (goalZ - portal[2]) * directionZ) / lengthSquared;
	const fromSide = System.Math.abs(directionX * (fromZ - portal[2]) - directionZ * (fromX - portal[0]));
	const goalSide = System.Math.abs(directionX * (goalZ - portal[2]) - directionZ * (goalX - portal[0]));
	const total = fromSide + goalSide;
	const amount = total > 0 ? fromAlong + (goalAlong - fromAlong) * (fromSide / total) : fromAlong;
	if (amount <= 0) {
		return 0;
	}
	return amount >= 1 ? 1 : amount;
}

//==============================================================================
// 길 찾기의 노드 자리와 우선순위 줄. (합이 작은 것부터, 같으면 먼저 만든 것부터)
//==============================================================================
class NavigationNodePool3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.reference = [];
		this.parent = [];
		this.link = []; // 부모에서 온 이음. (변이면 그 타일의 이음 자리 x 2, 건너뛰는 이음이면 부호 x 2 + 1)
		this.x = [];
		this.y = [];
		this.z = [];
		this.cost = [];
		this.total = [];
		this.heapIndex = []; // 줄에서의 자리. (없으면 -1)
		this.heap = [];
		this.nodeOf = new System.Map();
	}

	//==============================================================================
	// 앞서는지.
	//==============================================================================
	/**
	 * @param { number } first
	 * @param { number } second
	 * @returns { boolean }
	 */
	isBefore(first, second) {
		return this.total[first] < this.total[second] || (this.total[first] === this.total[second] && first < second);
	}

	//==============================================================================
	// 줄에 넣거나 앞으로 당기기.
	//==============================================================================
	/**
	 * @param { number } node
	 */
	push(node) {
		let index = this.heapIndex[node];
		if (index < 0) {
			index = this.heap.length;
			this.heap.push(node);
		}
		while (index > 0) {
			const parent = (index - 1) >> 1;
			if (!this.isBefore(node, this.heap[parent])) {
				break;
			}
			this.heap[index] = this.heap[parent];
			this.heapIndex[this.heap[index]] = index;
			index = parent;
		}
		this.heap[index] = node;
		this.heapIndex[node] = index;
	}

	//==============================================================================
	// 가장 앞선 것 꺼내기.
	//==============================================================================
	/**
	 * @returns { number }
	 */
	pop() {
		const top = this.heap[0];
		const last = this.heap.pop();
		this.heapIndex[top] = -1;
		const count = this.heap.length;
		if (count === 0) {
			return top;
		}
		let index = 0;
		for (;;) {
			let child = index * 2 + 1;
			if (child >= count) {
				break;
			}
			if (child + 1 < count && this.isBefore(this.heap[child + 1], this.heap[child])) {
				child += 1;
			}
			if (!this.isBefore(this.heap[child], last)) {
				break;
			}
			this.heap[index] = this.heap[child];
			this.heapIndex[this.heap[index]] = index;
			index = child;
		}
		this.heap[index] = last;
		this.heapIndex[last] = index;
		return top;
	}
}

//==============================================================================
// 세 값의 거리.
//==============================================================================
/**
 * @param { number } offsetX
 * @param { number } offsetY
 * @param { number } offsetZ
 * @returns { number }
 */
function computeLength(offsetX, offsetY, offsetZ) {
	return System.Math.sqrt(offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ);
}

//==============================================================================
// 다각형들의 길 찾기. (A*, 닿지 못하면 목표에 가장 가까운 다각형까지)
//==============================================================================
/**
 * @param { any } mesh
 * @param { NavigationPoint3D } start
 * @param { NavigationPoint3D } end
 * @param { NavigationQueryFilter3D } filter
 * @returns { NavigationCorridor3D }
 */
export function findCorridor(mesh, start, end, filter) {
	const corridor = new NavigationCorridor3D();
	const pool = new NavigationNodePool3D();
	const portal = new System.Float64Array(6);
	const goalX = end.position.x;
	const goalY = end.position.y;
	const goalZ = end.position.z;
	const minimumCost = filter.getMinimumCost();

	//==============================================================================
	// 이웃 하나를 노드로 넣거나 더 싼 길로 고치기.
	//==============================================================================
	function visit(current, reference, link, x, y, z, cost, area) {
		let node = pool.nodeOf.get(reference);
		const remaining = computeLength(goalX - x, goalY - y, goalZ - z);
		const isGoal = reference === end.polygon;
		const nodeCost = isGoal ? cost + remaining * filter.getAreaCost(area) : cost;
		const total = isGoal ? nodeCost : cost + remaining * minimumCost;
		if (node === undefined) {
			node = pool.reference.length;
			pool.nodeOf.set(reference, node);
			pool.reference.push(reference);
			pool.parent.push(current);
			pool.link.push(link);
			pool.x.push(x);
			pool.y.push(y);
			pool.z.push(z);
			pool.cost.push(nodeCost);
			pool.total.push(total);
			pool.heapIndex.push(-1);
		}
		else {
			if (total >= pool.total[node]) {
				return;
			}
			// 지나온 다각형을 더 싸게 다시 들어가면 부모가 고리가 된다. (셈의 끝자리, 거리보다 싼 이음)
			for (let ancestor = current; ancestor >= 0; ancestor = pool.parent[ancestor]) {
				if (ancestor === node) {
					return;
				}
			}
			pool.parent[node] = current;
			pool.link[node] = link;
			pool.x[node] = x;
			pool.y[node] = y;
			pool.z[node] = z;
			pool.cost[node] = nodeCost;
			pool.total[node] = total;
		}
		pool.push(node);
	}

	const startTile = mesh.getTileOfPolygon(start.polygon);
	const startArea = startTile.data.polygonAreas[start.polygon % POLYGON_RANGE];
	visit(-1, start.polygon, -1, start.position.x, start.position.y, start.position.z, 0, startArea);
	let best = 0;
	let bestRemaining = System.Number.MAX_VALUE;
	let finished = -1;
	while (pool.heap.length > 0) {
		const current = pool.pop();
		const reference = pool.reference[current];
		if (reference === end.polygon) {
			finished = current;
			break;
		}
		const currentX = pool.x[current];
		const currentY = pool.y[current];
		const currentZ = pool.z[current];
		const remaining = computeLength(goalX - currentX, goalY - currentY, goalZ - currentZ);
		if (remaining < bestRemaining) {
			best = current;
			bestRemaining = remaining;
		}
		if (filter.maximumNodeCount > 0 && pool.reference.length >= filter.maximumNodeCount) {
			break;
		}
		const tile = mesh.getTileOfPolygon(reference);
		const polygon = reference % POLYGON_RANGE;
		const areaCost = filter.getAreaCost(tile.data.polygonAreas[polygon]);
		const parentReference = pool.parent[current] >= 0 ? pool.reference[pool.parent[current]] : 0;
		for (let link = tile.linkFirst[polygon]; link >= 0; link = tile.linkNext[link]) {
			const target = tile.linkTarget[link];
			if (target === parentReference) {
				continue;
			}
			const targetTile = mesh.getTileOfPolygon(target);
			const targetArea = targetTile.data.polygonAreas[target % POLYGON_RANGE];
			if (filter.isAreaBlocked(targetArea)) {
				continue;
			}
			tile.writePortal(polygon, link, portal, 0);
			const amount = choosePortalAmount(currentX, currentZ, portal, goalX, goalZ);
			const x = portal[0] + (portal[3] - portal[0]) * amount;
			const y = portal[1] + (portal[4] - portal[1]) * amount;
			const z = portal[2] + (portal[5] - portal[2]) * amount;
			const cost = pool.cost[current] + computeLength(x - currentX, y - currentY, z - currentZ) * areaCost;
			visit(current, target, link * 2, x, y, z, cost, targetArea);
		}
		const codeList = mesh.getPolygonLinks(reference);
		for (let order = 0; order < codeList.length; ++order) {
			const code = codeList[order];
			const entry = mesh.getLinkEntry(code >> 1);
			const isBackward = (code & 1) !== 0;
			const entrance = isBackward ? entry.endPoint : entry.startPoint;
			const exit = isBackward ? entry.startPoint : entry.endPoint;
			const exitTile = mesh.getTileOfPolygon(exit.polygon);
			const exitArea = exitTile.data.polygonAreas[exit.polygon % POLYGON_RANGE];
			if (!entry.isEnabled || filter.isAreaBlocked(entry.area) || filter.isAreaBlocked(exitArea)) {
				continue;
			}
			const approach = computeLength(entrance.position.x - currentX, entrance.position.y - currentY, entrance.position.z - currentZ) * areaCost;
			const crossing = entry.cost >= 0 ? entry.cost : exit.position.distance(entrance.position) * filter.getAreaCost(entry.area);
			visit(current, exit.polygon, code * 2 + 1, exit.position.x, exit.position.y, exit.position.z, pool.cost[current] + approach + crossing, exitArea);
		}
	}
	corridor.isComplete = finished >= 0;
	const last = finished >= 0 ? finished : best;
	corridor.cost = pool.cost[last];
	const nodeList = [];
	for (let node = last; node >= 0; node = pool.parent[node]) {
		nodeList.push(node);
	}
	nodeList.reverse();
	for (let index = 0; index < nodeList.length; ++index) {
		const node = nodeList[index];
		corridor.polygonList.push(pool.reference[node]);
		if (index === 0) {
			continue;
		}
		const link = pool.link[node];
		if ((link & 1) === 0) {
			const previous = pool.reference[nodeList[index - 1]];
			const tile = mesh.getTileOfPolygon(previous);
			tile.writePortal(previous % POLYGON_RANGE, link >> 1, portal, 0);
			corridor.linkList.push(0);
		}
		else {
			const entry = mesh.getLinkEntry(link >> 2);
			const isBackward = ((link >> 1) & 1) !== 0;
			const entrance = isBackward ? entry.endPoint : entry.startPoint;
			const exit = isBackward ? entry.startPoint : entry.endPoint;
			portal[0] = entrance.position.x;
			portal[1] = entrance.position.y;
			portal[2] = entrance.position.z;
			portal[3] = exit.position.x;
			portal[4] = exit.position.y;
			portal[5] = exit.position.z;
			corridor.linkList.push(entry.id);
		}
		for (let component = 0; component < 6; ++component) {
			corridor.portalList.push(portal[component]);
		}
	}
	return corridor;
}

//==============================================================================
// 위에서 보아 세 점이 도는 쪽. (양수면 반시계)
//==============================================================================
/**
 * @param { number } originX
 * @param { number } originZ
 * @param { number } firstX
 * @param { number } firstZ
 * @param { number } secondX
 * @param { number } secondZ
 * @returns { number }
 */
function turn(originX, originZ, firstX, firstZ, secondX, secondZ) {
	return (firstX - originX) * (secondZ - originZ) - (firstZ - originZ) * (secondX - originX);
}

//==============================================================================
// 반듯하게 펴진 깔때기인지. (꼭지가 문의 선 위라 두 쪽이 서로 반대편이고, 옮긴 쪽도 그 선 위인지)
//==============================================================================
/**
 * @param { number } sideX 옮기는 쪽의 지금 자리. (모두 꼭지에서 본 자리)
 * @param { number } sideZ
 * @param { number } newX 옮길 자리.
 * @param { number } newZ
 * @param { number } otherX 반대쪽.
 * @param { number } otherZ
 * @returns { boolean }
 */
function isStraightFunnel(sideX, sideZ, newX, newZ, otherX, otherZ) {
	const away = newX * otherX + newZ * otherZ;
	const cross = newX * otherZ - newZ * otherX;
	return away < 0 && newX * sideX + newZ * sideZ > 0 && System.Math.abs(cross) <= STRAIGHT_FUNNEL_SINE * -away;
}

//==============================================================================
// 다각형들의 길 안에서 끈을 당겨 꺾이는 점 뽑기. (깔때기, 시작점은 넣지 않는다)
//==============================================================================
/**
 * @param { NavigationCorridor3D } corridor
 * @param { Vector3 } start
 * @param { Vector3 } end
 * @returns { NavigationPathPoint3D[] }
 */
export function pullString(corridor, start, end) {
	const pointList = [];
	const portals = corridor.portalList;
	const transitionCount = corridor.linkList.length;
	let apexX = start.x;
	let apexY = start.y;
	let apexZ = start.z;
	let first = 0;

	//==============================================================================
	// 점 더하기. (앞 점과 같은 자리면 이음의 들어가는 점만 앞 점에 적는다)
	//==============================================================================
	function addPoint(x, y, z, polygonIndex, linkId) {
		const last = pointList.length > 0 ? pointList[pointList.length - 1] : null;
		const polygon = corridor.polygonList[polygonIndex];
		if (last !== null && last.linkId === 0 && last.position.x === x && last.position.y === y && last.position.z === z) {
			last.polygon = polygon;
			last.linkId = linkId;
			return;
		}
		pointList.push(new NavigationPathPoint3D(Vector3.create(x, y, z), polygon, linkId));
	}

	for (;;) {
		// 다음 이음(또는 끝)까지의 토막.
		let last = first;
		while (last < transitionCount && corridor.linkList[last] === 0) {
			last += 1;
		}
		const isGoal = last === transitionCount;
		const goalX = isGoal ? end.x : portals[last * 6];
		const goalY = isGoal ? end.y : portals[last * 6 + 1];
		const goalZ = isGoal ? end.z : portals[last * 6 + 2];
		let leftX = apexX;
		let leftY = apexY;
		let leftZ = apexZ;
		let rightX = apexX;
		let rightY = apexY;
		let rightZ = apexZ;
		let leftIndex = first - 1;
		let rightIndex = first - 1;
		for (let index = first; index <= last; ++index) {
			const isLast = index === last;
			const newRightX = isLast ? goalX : portals[index * 6];
			const newRightY = isLast ? goalY : portals[index * 6 + 1];
			const newRightZ = isLast ? goalZ : portals[index * 6 + 2];
			const newLeftX = isLast ? goalX : portals[index * 6 + 3];
			const newLeftY = isLast ? goalY : portals[index * 6 + 4];
			const newLeftZ = isLast ? goalZ : portals[index * 6 + 5];
			let cornerSide = 0;
			if (turn(apexX, apexZ, rightX, rightZ, newRightX, newRightZ) >= 0) {
				if ((apexX === rightX && apexZ === rightZ) || turn(apexX, apexZ, leftX, leftZ, newRightX, newRightZ) < 0
					|| isStraightFunnel(rightX - apexX, rightZ - apexZ, newRightX - apexX, newRightZ - apexZ, leftX - apexX, leftZ - apexZ)) {
					rightX = newRightX;
					rightY = newRightY;
					rightZ = newRightZ;
					rightIndex = index;
				}
				else {
					cornerSide = 1;
				}
			}
			if (cornerSide === 0 && turn(apexX, apexZ, leftX, leftZ, newLeftX, newLeftZ) <= 0) {
				if ((apexX === leftX && apexZ === leftZ) || turn(apexX, apexZ, rightX, rightZ, newLeftX, newLeftZ) > 0
					|| isStraightFunnel(leftX - apexX, leftZ - apexZ, newLeftX - apexX, newLeftZ - apexZ, rightX - apexX, rightZ - apexZ)) {
					leftX = newLeftX;
					leftY = newLeftY;
					leftZ = newLeftZ;
					leftIndex = index;
				}
				else {
					cornerSide = 2;
				}
			}
			if (cornerSide === 0) {
				continue;
			}
			// 한쪽이 다른 쪽을 넘었으니 그 모서리에서 꺾고 깔때기를 다시 편다.
			let cornerIndex = 0;
			if (cornerSide === 1) {
				apexX = leftX;
				apexY = leftY;
				apexZ = leftZ;
				cornerIndex = leftIndex;
			}
			else {
				apexX = rightX;
				apexY = rightY;
				apexZ = rightZ;
				cornerIndex = rightIndex;
			}
			if (cornerIndex >= last) {
				break;
			}
			addPoint(apexX, apexY, apexZ, cornerIndex + 1, 0);
			leftX = apexX;
			leftY = apexY;
			leftZ = apexZ;
			rightX = apexX;
			rightY = apexY;
			rightZ = apexZ;
			leftIndex = cornerIndex;
			rightIndex = cornerIndex;
			index = cornerIndex;
		}
		addPoint(goalX, goalY, goalZ, last, isGoal ? 0 : corridor.linkList[last]);
		if (isGoal) {
			return pointList;
		}
		apexX = portals[last * 6 + 3];
		apexY = portals[last * 6 + 4];
		apexZ = portals[last * 6 + 5];
		first = last + 1;
		pointList.push(new NavigationPathPoint3D(Vector3.create(apexX, apexY, apexZ), corridor.polygonList[first], 0));
	}
}

//==============================================================================
// 면 위를 곧게 걷기의 결과. (안에서 쓴다)
//==============================================================================
export class NavigationWalkResult3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.isHit = false;
		this.fraction = 1;
		this.normalX = 0;
		this.normalZ = 0;
		this.polygon = 0;
		this.polygonList = [];
	}
}

//==============================================================================
// 변의 한 자리에서 건너갈 수 있는 다각형 모으기. (이미 지난 것과 막힌 구역은 뺀다)
//==============================================================================
/**
 * @param { any } mesh
 * @param { NavigationTile3D } tile
 * @param { number } polygon
 * @param { number } edge
 * @param { number } x
 * @param { number } z
 * @param { number } tolerance
 * @param { NavigationQueryFilter3D } filter
 * @param { number[] } visitedList
 * @param { number[] } targetList
 */
function collectCrossings(mesh, tile, polygon, edge, x, z, tolerance, filter, visitedList, targetList) {
	const from = tile.data.polygonVertices[edge] * 3;
	const to = tile.data.polygonVertices[tile.getNextIndex(polygon, edge)] * 3;
	const edgeX = tile.vertices[to] - tile.vertices[from];
	const edgeZ = tile.vertices[to + 2] - tile.vertices[from + 2];
	const lengthSquared = edgeX * edgeX + edgeZ * edgeZ;
	const along = ((x - tile.vertices[from]) * edgeX + (z - tile.vertices[from + 2]) * edgeZ) / lengthSquared;
	const alongTolerance = tolerance / System.Math.sqrt(lengthSquared);
	for (let link = tile.linkFirst[polygon]; link >= 0; link = tile.linkNext[link]) {
		if (tile.linkEdge[link] !== edge || along < tile.linkLow[link] - alongTolerance || along > tile.linkHigh[link] + alongTolerance) {
			continue;
		}
		const target = tile.linkTarget[link];
		const targetTile = mesh.getTileOfPolygon(target);
		if (!filter.isAreaBlocked(targetTile.data.polygonAreas[target % POLYGON_RANGE]) && !visitedList.includes(target)) {
			targetList.push(target);
		}
	}
}

//==============================================================================
// 면 위로 광선 쏘기. (위에서 보아 곧게, 이음은 건너지 않는다)
//==============================================================================
/**
 * @param { any } mesh
 * @param { NavigationPoint3D } start
 * @param { number } endX
 * @param { number } endZ
 * @param { NavigationQueryFilter3D } filter
 * @returns { NavigationWalkResult3D }
 */
export function castRay(mesh, start, endX, endZ, filter) {
	const settings = mesh.getSettingsReference();
	const tolerance = settings.cellSize * 0.00001;
	const startX = start.position.x;
	const startZ = start.position.z;
	const result = new NavigationWalkResult3D();
	const travel = System.Math.sqrt((endX - startX) * (endX - startX) + (endZ - startZ) * (endZ - startZ));
	const amountTolerance = travel > 0 ? tolerance / travel : 0;
	const branchList = []; // 꼭짓점에서 갈라진 다른 다각형.
	const aroundList = []; // 막힌 꼭짓점의 둘레를 돌아 찾은 다각형.
	let blocked = null; // 막힌 자리의 다각형과 법선. (둘레를 돌아도 길이 없으면 이것이 답)
	let branchFraction = 0;
	let reference = start.polygon;
	let fraction = 0;
	for (;;) {
		result.polygon = reference;
		result.polygonList.push(reference);
		const tile = mesh.getTileOfPolygon(reference);
		const polygon = reference % POLYGON_RANGE;
		const data = tile.data;
		const vertices = tile.vertices;

		// 나가는 변. (끝점이 바깥쪽인 변 가운데 먼저 만나는 것, 꼭짓점을 지나면 여럿)
		const edgeList = [];
		const amountList = [];
		let exitAmount = System.Number.MAX_VALUE;
		for (let edge = data.polygonStarts[polygon]; edge < data.polygonStarts[polygon + 1]; ++edge) {
			const from = data.polygonVertices[edge] * 3;
			const to = data.polygonVertices[tile.getNextIndex(polygon, edge)] * 3;
			const edgeX = vertices[to] - vertices[from];
			const edgeZ = vertices[to + 2] - vertices[from + 2];
			const edgeLength = System.Math.sqrt(edgeX * edgeX + edgeZ * edgeZ);
			const startSide = edgeX * (startZ - vertices[from + 2]) - edgeZ * (startX - vertices[from]);
			const endSide = edgeX * (endZ - vertices[from + 2]) - edgeZ * (endX - vertices[from]);
			if (endSide >= -tolerance * edgeLength) {
				continue;
			}
			const amount = startSide <= 0 ? 0 : startSide / (startSide - endSide);
			edgeList.push(edge);
			amountList.push(amount);
			exitAmount = System.Math.min(exitAmount, amount);
		}
		if (edgeList.length === 0) {
			return result;
		}
		fraction = System.Math.max(fraction, exitAmount);
		if (fraction > branchFraction + amountTolerance) {
			branchList.length = 0;
			blocked = null;
			branchFraction = fraction;
		}
		const pointX = startX + (endX - startX) * fraction;
		const pointZ = startZ + (endZ - startZ) * fraction;
		const isAround = blocked !== null && aroundList.includes(reference);
		let next = 0;
		let blockedEdge = -1;
		for (let order = 0; order < edgeList.length; ++order) {
			if (isAround || amountList[order] > exitAmount + amountTolerance) {
				continue;
			}
			const edge = edgeList[order];
			if (blockedEdge < 0) {
				blockedEdge = edge;
			}
			collectCrossings(mesh, tile, polygon, edge, pointX, pointZ, tolerance, filter, result.polygonList, branchList);
		}
		if (branchList.length === 0 && !isAround) {
			// 변을 따라가다 이쪽 다각형이 끝났으면 변 건너편으로 넘어간다.
			for (let edge = data.polygonStarts[polygon]; edge < data.polygonStarts[polygon + 1]; ++edge) {
				const from = data.polygonVertices[edge] * 3;
				const to = data.polygonVertices[tile.getNextIndex(polygon, edge)] * 3;
				const edgeX = vertices[to] - vertices[from];
				const edgeZ = vertices[to + 2] - vertices[from + 2];
				const limit = tolerance * System.Math.sqrt(edgeX * edgeX + edgeZ * edgeZ);
				const startSide = edgeX * (startZ - vertices[from + 2]) - edgeZ * (startX - vertices[from]);
				const endSide = edgeX * (endZ - vertices[from + 2]) - edgeZ * (endX - vertices[from]);
				if (System.Math.abs(startSide) <= limit && System.Math.abs(endSide) <= limit) {
					collectCrossings(mesh, tile, polygon, edge, pointX, pointZ, tolerance, filter, result.polygonList, branchList);
				}
			}
		}
		if (branchList.length === 0 && blocked === null) {
			const from = data.polygonVertices[blockedEdge] * 3;
			const to = data.polygonVertices[tile.getNextIndex(polygon, blockedEdge)] * 3;
			const edgeX = vertices[to] - vertices[from];
			const edgeZ = vertices[to + 2] - vertices[from + 2];
			const edgeLength = System.Math.sqrt(edgeX * edgeX + edgeZ * edgeZ);
			blocked = { polygon: reference, normalX: -edgeZ / edgeLength, normalZ: edgeX / edgeLength };
		}
		if (blocked !== null) {
			// 벽의 꼭짓점에 선 광선은 그 꼭짓점을 둘러싼 다각형을 차례로 돌아 나갈 쪽을 찾는다.
			for (let edge = data.polygonStarts[polygon]; edge < data.polygonStarts[polygon + 1]; ++edge) {
				const from = data.polygonVertices[edge] * 3;
				const to = data.polygonVertices[tile.getNextIndex(polygon, edge)] * 3;
				const edgeX = vertices[to] - vertices[from];
				const edgeZ = vertices[to + 2] - vertices[from + 2];
				const side = edgeX * (pointZ - vertices[from + 2]) - edgeZ * (pointX - vertices[from]);
				if (System.Math.abs(side) <= tolerance * System.Math.sqrt(edgeX * edgeX + edgeZ * edgeZ)) {
					const count = branchList.length;
					collectCrossings(mesh, tile, polygon, edge, pointX, pointZ, tolerance, filter, result.polygonList, branchList);
					aroundList.push(...branchList.slice(count));
				}
			}
		}
		while (next === 0 && branchList.length > 0) {
			// 꼭짓점을 지날 때는 갈래가 여럿이다. 한쪽이 막히면 남은 갈래로 간다.
			const target = branchList.pop();
			if (!result.polygonList.includes(target)) {
				next = target;
			}
		}
		if (next === 0) {
			result.isHit = true;
			result.fraction = fraction;
			result.polygon = blocked.polygon;
			result.normalX = blocked.normalX;
			result.normalZ = blocked.normalZ;
			return result;
		}
		reference = next;
	}
}

//==============================================================================
// 면 위를 미끄러지며 옮기기의 결과. (안에서 쓴다)
//==============================================================================
export class NavigationMoveResult3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.x = 0;
		this.y = 0;
		this.z = 0;
		this.polygon = 0;
		this.polygonList = []; // 지난 다각형. (처음부터 끝까지)
	}
}

//==============================================================================
// 면 위를 미끄러지며 옮기기. (둘레의 이어진 다각형에서 목표와 가장 가까운 자리)
//==============================================================================
/**
 * @param { any } mesh
 * @param { NavigationPoint3D } start
 * @param { number } targetX
 * @param { number } targetZ
 * @param { NavigationQueryFilter3D } filter
 * @returns { NavigationMoveResult3D }
 */
export function moveAlongSurface(mesh, start, targetX, targetZ, filter) {
	const settings = mesh.getSettingsReference();
	const tolerance = settings.cellSize * 0.00001;
	const middleX = (start.position.x + targetX) * 0.5;
	const middleZ = (start.position.z + targetZ) * 0.5;
	const travelX = targetX - start.position.x;
	const travelZ = targetZ - start.position.z;
	const searchRadius = System.Math.sqrt(travelX * travelX + travelZ * travelZ) * 0.5 + settings.cellSize * 0.01;
	const referenceList = [start.polygon];
	const parentList = [-1];
	const portal = new System.Float64Array(6);
	const boundary = new System.Float64Array(2);
	const result = new NavigationMoveResult3D();
	let best = 0;
	let bestDistance = System.Number.MAX_VALUE;
	for (let order = 0; order < referenceList.length; ++order) {
		const reference = referenceList[order];
		const tile = mesh.getTileOfPolygon(reference);
		const polygon = reference % POLYGON_RANGE;
		if (tile.containsPoint(polygon, targetX, targetZ, tolerance)) {
			best = order;
			result.x = targetX;
			result.z = targetZ;
			break;
		}
		const distance = tile.findBoundaryPoint(polygon, targetX, targetZ, boundary);
		if (distance < bestDistance) {
			best = order;
			bestDistance = distance;
			result.x = boundary[0];
			result.z = boundary[1];
		}
		for (let link = tile.linkFirst[polygon]; link >= 0; link = tile.linkNext[link]) {
			const target = tile.linkTarget[link];
			if (referenceList.includes(target)) {
				continue;
			}
			const targetTile = mesh.getTileOfPolygon(target);
			if (filter.isAreaBlocked(targetTile.data.polygonAreas[target % POLYGON_RANGE])) {
				continue;
			}
			tile.writePortal(polygon, link, portal, 0);
			const amount = computeSegmentAmount(middleX, middleZ, portal[0], portal[2], portal[3], portal[5]);
			const offsetX = portal[0] + (portal[3] - portal[0]) * amount - middleX;
			const offsetZ = portal[2] + (portal[5] - portal[2]) * amount - middleZ;
			if (offsetX * offsetX + offsetZ * offsetZ <= searchRadius * searchRadius) {
				referenceList.push(target);
				parentList.push(order);
			}
		}
	}
	result.polygon = referenceList[best];
	for (let order = best; order >= 0; order = parentList[order]) {
		result.polygonList.push(referenceList[order]);
	}
	result.polygonList.reverse();
	const tile = mesh.getTileOfPolygon(result.polygon);
	result.y = tile.getHeight(result.polygon % POLYGON_RANGE, result.x, result.z);
	return result;
}

//==============================================================================
// 둘레의 벽 선분 모으기. (이어진 다각형을 거리 안에서만 넓혀 간다, 네 값씩: 시작 x z, 끝 x z, 왼쪽이 안)
//==============================================================================
/**
 * @param { any } mesh
 * @param { number } startPolygon
 * @param { number } x
 * @param { number } z
 * @param { number } radius
 * @param { NavigationQueryFilter3D } filter
 * @returns { number[] }
 */
export function collectWalls(mesh, startPolygon, x, z, radius, filter) {
	const wallList = [];
	const referenceList = [startPolygon];
	const portal = new System.Float64Array(6);
	for (let order = 0; order < referenceList.length; ++order) {
		const reference = referenceList[order];
		const tile = mesh.getTileOfPolygon(reference);
		const polygon = reference % POLYGON_RANGE;
		const data = tile.data;
		const vertices = tile.vertices;
		let link = tile.linkFirst[polygon];
		for (let edge = data.polygonStarts[polygon]; edge < data.polygonStarts[polygon + 1]; ++edge) {
			const from = data.polygonVertices[edge] * 3;
			const to = data.polygonVertices[tile.getNextIndex(polygon, edge)] * 3;
			// 이 변의 이음을 낮은 쪽부터 훑으며 이어지지 않은 토막을 벽으로 적는다.
			let covered = 0;
			for (;;) {
				let nextLow = 1;
				let nextHigh = 1;
				let nextLink = -1;
				for (let candidate = link; candidate >= 0 && tile.linkEdge[candidate] === edge; candidate = tile.linkNext[candidate]) {
					const target = tile.linkTarget[candidate];
					const targetTile = mesh.getTileOfPolygon(target);
					if (filter.isAreaBlocked(targetTile.data.polygonAreas[target % POLYGON_RANGE])) {
						continue;
					}
					if (tile.linkHigh[candidate] > covered && (nextLink < 0 || tile.linkLow[candidate] < nextLow)) {
						nextLow = tile.linkLow[candidate];
						nextHigh = tile.linkHigh[candidate];
						nextLink = candidate;
					}
				}
				if (nextLow > covered) {
					const wallStartX = vertices[from] + (vertices[to] - vertices[from]) * covered;
					const wallStartZ = vertices[from + 2] + (vertices[to + 2] - vertices[from + 2]) * covered;
					const wallEndX = nextLow >= 1 ? vertices[to] : vertices[from] + (vertices[to] - vertices[from]) * nextLow;
					const wallEndZ = nextLow >= 1 ? vertices[to + 2] : vertices[from + 2] + (vertices[to + 2] - vertices[from + 2]) * nextLow;
					const amount = computeSegmentAmount(x, z, wallStartX, wallStartZ, wallEndX, wallEndZ);
					const offsetX = wallStartX + (wallEndX - wallStartX) * amount - x;
					const offsetZ = wallStartZ + (wallEndZ - wallStartZ) * amount - z;
					if (offsetX * offsetX + offsetZ * offsetZ <= radius * radius) {
						wallList.push(wallStartX, wallStartZ, wallEndX, wallEndZ);
					}
				}
				if (nextLink < 0) {
					break;
				}
				const target = tile.linkTarget[nextLink];
				if (!referenceList.includes(target)) {
					tile.writePortal(polygon, nextLink, portal, 0);
					const amount = computeSegmentAmount(x, z, portal[0], portal[2], portal[3], portal[5]);
					const offsetX = portal[0] + (portal[3] - portal[0]) * amount - x;
					const offsetZ = portal[2] + (portal[5] - portal[2]) * amount - z;
					if (offsetX * offsetX + offsetZ * offsetZ <= radius * radius) {
						referenceList.push(target);
					}
				}
				covered = nextHigh;
			}
			while (link >= 0 && tile.linkEdge[link] === edge) {
				link = tile.linkNext[link];
			}
		}
	}
	return wallList;
}
