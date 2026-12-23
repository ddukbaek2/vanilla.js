//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { NavigationTileWork3D } from "./navigationtilebuilder3d.js";


//==============================================================================
// 구역의 경계를 사슬로 뽑고 줄이기. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 구역의 둘레를 칸 모서리를 따라 돌며 고리로 뽑고, 건너편이 바뀌는 곳과 세 구역이 만나는 곳에서 끊어 사슬로 나눈다.
//   두 구역 사이의 사슬은 하나만 두고 나눠 가지므로, 한 번 줄이면 두 쪽의 선이 늘 같다.
// - 줄인 고리가 서로 닿거나 뒤집히면 그 선만 원래 점을 되살린다. (다 되살리면 원래 고리라 늘 끝난다)
// - 칸 (x, z) 의 모서리 번호: 3 (x, z), 2 (x + 1, z), 1 (x + 1, z + 1), 0 (x, z + 1). 변 d 는 방향 d 쪽의 변이고 모서리 d 에서 시작한다. (xz 평면에서 반시계)
// - 러스트 vanilla-engine 의 experimental::navigation3d::navigationcontour3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 고리 하나. (사슬들의 이음)
//==============================================================================
export class NavigationRing3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.chainList = []; // 사슬 번호.
		this.reversedList = []; // 거꾸로 지나는지. (0, 1)
		this.isHole = false;
	}
}

//==============================================================================
// 타일 하나의 경계.
//==============================================================================
export class NavigationContourSet3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		// 사슬. (label 은 건너편: 0 벽, 양수 구역 번호, 음수 타일 밖으로 이어진 -(방향 + 1))
		this.chainCount = 0;
		this.chainLabel = [];
		this.chainStart = [0]; // 점 목록의 시작. (사슬 수 + 1)
		this.pointX = [];
		this.pointZ = [];
		this.pointOpen = [];
		this.pointCorner = [];
		this.isKept = [];
		this.regionRings = [];
		// 줄인 뒤.
		this.segmentStart = [0]; // 사슬마다 첫 선분 번호. (사슬 수 + 1)
		this.segmentLabel = [];
		this.vertexX = [];
		this.vertexZ = [];
		this.vertexHeight = [];
		this.pointVertex = []; // 남은 점의 꼭짓점 번호.
	}
}

//==============================================================================
// 한 모서리를 둘러싼 이어진 자리들. (다시 쓰는 자리)
//==============================================================================
export class NavigationFan3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.count = 0;
		this.openIndices = new System.Int32Array(8);
		this.corners = new System.Int32Array(8);
	}
}

//==============================================================================
// 모서리를 둘러싼 자리 모으기. (이어진 쪽으로만, 양쪽으로 돈다)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } start
 * @param { number } corner
 * @param { NavigationFan3D } fan
 */
export function collectFan(work, start, corner, fan) {
	fan.count = 1;
	fan.openIndices[0] = start;
	fan.corners[0] = corner;
	let current = start;
	let currentCorner = corner;
	for (let step = 0; step < 3; ++step) {
		current = work.openLink[current * 4 + currentCorner];
		if (current < 0) {
			break;
		}
		currentCorner = (currentCorner + 1) & 3;
		fan.openIndices[fan.count] = current;
		fan.corners[fan.count] = currentCorner;
		fan.count += 1;
	}
	current = start;
	currentCorner = corner;
	const forwardCount = fan.count;
	for (let step = 0; step < 3; ++step) {
		current = work.openLink[current * 4 + ((currentCorner + 1) & 3)];
		if (current < 0) {
			break;
		}
		currentCorner = (currentCorner + 3) & 3;
		let isKnown = false;
		for (let index = 0; index < forwardCount; ++index) {
			if (fan.openIndices[index] === current) {
				isKnown = true;
			}
		}
		if (isKnown) {
			break;
		}
		fan.openIndices[fan.count] = current;
		fan.corners[fan.count] = currentCorner;
		fan.count += 1;
	}
}

//==============================================================================
// 모서리의 높이. (둘러싼 칸들의 가장 높은 면 가운데 가장 낮은 것)
// - 칸의 가장 높은 면은 모서리의 실제 높이보다 낮을 수 없고, 평평한 비탈에서는 내리막 쪽 칸의 값이 바로 모서리의 높이다.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationFan3D } fan
 * @returns { number }
 */
export function getFanHeight(work, fan) {
	let height = work.openHigh[fan.openIndices[0]];
	for (let index = 1; index < fan.count; ++index) {
		const value = work.openHigh[fan.openIndices[index]];
		if (value < height) {
			height = value;
		}
	}
	return height;
}

//==============================================================================
// 사슬이 끊겨야 하는 모서리인지. (구역의 경계가 셋 이상 모이거나 두 층이 갈라지는 곳)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } start
 * @param { number } corner
 * @returns { boolean }
 */
function isJunction(work, start, corner) {
	const quadrant = [start, -1, -1, -1];
	let current = start;
	for (let step = 1; step < 4; ++step) {
		current = work.openLink[current * 4 + ((corner + step - 1) & 3)];
		if (current < 0) {
			break;
		}
		quadrant[step] = current;
	}
	current = start;
	for (let step = 3; step > 0; --step) {
		current = work.openLink[current * 4 + ((corner + step + 2) & 3)];
		if (current < 0) {
			break;
		}
		if (quadrant[step] >= 0 && quadrant[step] !== current) {
			return true;
		}
		quadrant[step] = current;
	}
	let spokeCount = 0;
	for (let step = 0; step < 4; ++step) {
		const first = quadrant[step];
		const second = quadrant[(step + 1) & 3];
		const firstRegion = first < 0 ? 0 : work.openRegion[first];
		const secondRegion = second < 0 ? 0 : work.openRegion[second];
		if (firstRegion !== secondRegion) {
			spokeCount += 1;
		}
		else if (firstRegion > 0 && work.openLink[first * 4 + ((corner + step) & 3)] !== second) {
			spokeCount += 1;
		}
	}
	return spokeCount !== 2;
}

//==============================================================================
// 변 건너편의 이름. (0 벽, 양수 구역, 음수 타일 밖)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } index
 * @param { number } direction
 * @returns { number }
 */
function getEdgeLabel(work, index, direction) {
	const neighbor = work.openLink[index * 4 + direction];
	if (neighbor < 0 || work.openArea[neighbor] === 0) {
		return 0;
	}
	const region = work.openRegion[neighbor];
	return region > 0 ? region : -(direction + 1);
}

//==============================================================================
// 경계 뽑고 줄이기.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationContourSet3D } contours
 */
export function buildContours(work, contours) {
	const openLink = work.openLink;
	const openRegion = work.openRegion;
	const chainOfEdge = new System.Int32Array(work.openCount * 4).fill(-1);
	const isVisited = new System.Uint8Array(work.openCount * 4);
	const fan = new NavigationFan3D();
	for (let region = 0; region <= work.regionCount; ++region) {
		contours.regionRings.push([]);
	}
	for (let start = 0; start < work.openCount; ++start) {
		const region = openRegion[start];
		if (region === 0) {
			continue;
		}
		for (let startDirection = 0; startDirection < 4; ++startDirection) {
			const across = openLink[start * 4 + startDirection];
			if (isVisited[start * 4 + startDirection] !== 0 || (across >= 0 && openRegion[across] === region)) {
				continue;
			}
			// 구역을 왼쪽에 두고 한 바퀴 돈다.
			const edgeList = [];
			let index = start;
			let direction = startDirection;
			let area = 0;
			do {
				isVisited[index * 4 + direction] = 1;
				edgeList.push(index * 4 + direction);
				const x = getCornerX(work, index, direction);
				const z = getCornerZ(work, index, direction);
				const endX = getCornerX(work, index, (direction + 3) & 3);
				const endZ = getCornerZ(work, index, (direction + 3) & 3);
				area += x * endZ - z * endX;
				direction = (direction + 3) & 3;
				for (;;) {
					const neighbor = openLink[index * 4 + direction];
					if (neighbor < 0 || openRegion[neighbor] !== region) {
						break;
					}
					index = neighbor;
					direction = (direction + 1) & 3;
				}
			} while (index !== start || direction !== startDirection);
			const ring = createRing(work, contours, edgeList, chainOfEdge, fan);
			// 이어지지 않은 턱이 구역 안에 선으로 놓이면 넓이가 0 인 구멍이다.
			ring.isHole = area <= 0;
			contours.regionRings[region].push(ring);
		}
	}
	for (let chain = 0; chain < contours.chainCount; ++chain) {
		simplifyChain(work, contours, chain, fan);
	}
	let isChanged = true;
	while (isChanged) {
		isChanged = false;
		for (let region = 1; region <= work.regionCount; ++region) {
			if (repairRegion(contours, contours.regionRings[region])) {
				isChanged = true;
			}
		}
	}
	createVertices(work, contours, fan);
}

//==============================================================================
// 자리의 모서리 x. (타일 안의 칸 좌표)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } index
 * @param { number } corner
 * @returns { number }
 */
function getCornerX(work, index, corner) {
	return work.openColumn[index] % work.width - work.border + (corner === 1 || corner === 2 ? 1 : 0);
}

//==============================================================================
// 자리의 모서리 z. (타일 안의 칸 좌표)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { number } index
 * @param { number } corner
 * @returns { number }
 */
function getCornerZ(work, index, corner) {
	return System.Math.floor(work.openColumn[index] / work.width) - work.border + (corner === 0 || corner === 1 ? 1 : 0);
}

//==============================================================================
// 변의 고리를 사슬로 나누기. (건너편 구역이 먼저 만든 사슬은 거꾸로 쓴다)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationContourSet3D } contours
 * @param { number[] } edgeList 변. (자리 x 4 + 방향)
 * @param { Int32Array } chainOfEdge
 * @param { NavigationFan3D } fan
 * @returns { NavigationRing3D }
 */
function createRing(work, contours, edgeList, chainOfEdge, fan) {
	const ring = new NavigationRing3D();
	const edgeCount = edgeList.length;
	const labelList = [];
	for (let edge = 0; edge < edgeCount; ++edge) {
		labelList.push(getEdgeLabel(work, edgeList[edge] >> 2, edgeList[edge] & 3));
	}
	const breakList = [];
	for (let edge = 0; edge < edgeCount; ++edge) {
		const label = labelList[edge];
		if (labelList[(edge + edgeCount - 1) % edgeCount] !== label || (label > 0 && isJunction(work, edgeList[edge] >> 2, edgeList[edge] & 3))) {
			breakList.push(edge);
		}
	}
	if (breakList.length === 0) {
		// 끊길 곳이 없는 고리는 가장 앞선 모서리에서 시작한다.
		let first = 0;
		let firstX = getCornerX(work, edgeList[0] >> 2, edgeList[0] & 3);
		let firstZ = getCornerZ(work, edgeList[0] >> 2, edgeList[0] & 3);
		for (let edge = 1; edge < edgeCount; ++edge) {
			const x = getCornerX(work, edgeList[edge] >> 2, edgeList[edge] & 3);
			const z = getCornerZ(work, edgeList[edge] >> 2, edgeList[edge] & 3);
			if (x < firstX || (x === firstX && z < firstZ)) {
				first = edge;
				firstX = x;
				firstZ = z;
			}
		}
		breakList.push(first);
	}
	for (let run = 0; run < breakList.length; ++run) {
		const start = breakList[run];
		const end = run + 1 < breakList.length ? breakList[run + 1] : breakList[0] + edgeCount;
		const known = chainOfEdge[edgeList[start]];
		if (known >= 0) {
			ring.chainList.push(known);
			ring.reversedList.push(1);
			continue;
		}
		const chain = contours.chainCount;
		const label = labelList[start];
		contours.chainCount += 1;
		contours.chainLabel.push(label);
		for (let edge = start; edge < end; ++edge) {
			const code = edgeList[edge % edgeCount];
			const index = code >> 2;
			const direction = code & 3;
			chainOfEdge[code] = chain;
			if (label > 0) {
				chainOfEdge[work.openLink[code] * 4 + ((direction + 2) & 3)] = chain;
			}
			addChainPoint(work, contours, index, direction);
			if (edge + 1 === end) {
				addChainPoint(work, contours, index, (direction + 3) & 3);
			}
		}
		contours.chainStart.push(contours.pointX.length);
		ring.chainList.push(chain);
		ring.reversedList.push(0);
	}
	return ring;
}

//==============================================================================
// 사슬의 점 하나 더하기.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationContourSet3D } contours
 * @param { number } index
 * @param { number } corner
 */
function addChainPoint(work, contours, index, corner) {
	contours.pointX.push(getCornerX(work, index, corner));
	contours.pointZ.push(getCornerZ(work, index, corner));
	contours.pointOpen.push(index);
	contours.pointCorner.push(corner);
	contours.isKept.push(0);
}

//==============================================================================
// 점과 선분의 거리 제곱.
//==============================================================================
/**
 * @param { number } x
 * @param { number } z
 * @param { number } startX
 * @param { number } startZ
 * @param { number } endX
 * @param { number } endZ
 * @returns { number }
 */
function computeSegmentDistanceSquared(x, z, startX, startZ, endX, endZ) {
	const directionX = endX - startX;
	const directionZ = endZ - startZ;
	const offsetX = x - startX;
	const offsetZ = z - startZ;
	const lengthSquared = directionX * directionX + directionZ * directionZ;
	const along = offsetX * directionX + offsetZ * directionZ;
	if (along <= 0 || lengthSquared === 0) {
		return offsetX * offsetX + offsetZ * offsetZ;
	}
	if (along >= lengthSquared) {
		return (x - endX) * (x - endX) + (z - endZ) * (z - endZ);
	}
	const cross = directionX * offsetZ - directionZ * offsetX;
	return cross * cross / lengthSquared;
}

//==============================================================================
// 사슬 한 토막에서 선분과 가장 먼 점 찾기. (없으면 -1)
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { number } from
 * @param { number } to
 * @returns { number }
 */
function findFarthestPoint(contours, from, to) {
	let farthest = -1;
	let farthestDistance = -1;
	for (let point = from + 1; point < to; ++point) {
		const distance = computeSegmentDistanceSquared(contours.pointX[point], contours.pointZ[point], contours.pointX[from], contours.pointZ[from], contours.pointX[to], contours.pointZ[to]);
		if (distance > farthestDistance) {
			farthest = point;
			farthestDistance = distance;
		}
	}
	return farthest;
}

//==============================================================================
// 사슬 줄이기. (더글러스 포이커, 타일 밖으로 이어진 곧은 사슬은 높이로 줄인다)
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationContourSet3D } contours
 * @param { number } chain
 * @param { NavigationFan3D } fan
 */
function simplifyChain(work, contours, chain, fan) {
	const start = contours.chainStart[chain];
	const end = contours.chainStart[chain + 1] - 1;
	contours.isKept[start] = 1;
	contours.isKept[end] = 1;
	const stack = [];
	if (contours.pointX[start] === contours.pointX[end] && contours.pointZ[start] === contours.pointZ[end]) {
		const farthest = findFarthestPoint(contours, start, end);
		contours.isKept[farthest] = 1;
		stack.push(farthest, end, start, farthest);
	}
	else {
		stack.push(start, end);
	}
	if (contours.chainLabel[chain] < 0) {
		const limit = work.settings.agentHeight * 0.125;
		const heightList = [];
		for (let point = start; point <= end; ++point) {
			collectFan(work, contours.pointOpen[point], contours.pointCorner[point], fan);
			heightList.push(getFanHeight(work, fan));
		}
		while (stack.length > 0) {
			const to = stack.pop();
			const from = stack.pop();
			let farthest = -1;
			let farthestError = limit;
			for (let point = from + 1; point < to; ++point) {
				const amount = (point - from) / (to - from);
				const expected = heightList[from - start] + (heightList[to - start] - heightList[from - start]) * amount;
				const error = System.Math.abs(heightList[point - start] - expected);
				if (error > farthestError) {
					farthest = point;
					farthestError = error;
				}
			}
			if (farthest >= 0) {
				contours.isKept[farthest] = 1;
				stack.push(farthest, to, from, farthest);
			}
		}
		return;
	}
	const limit = work.settings.edgeMaximumError * work.settings.edgeMaximumError;
	while (stack.length > 0) {
		const to = stack.pop();
		const from = stack.pop();
		const farthest = findFarthestPoint(contours, from, to);
		if (farthest < 0) {
			continue;
		}
		const distance = computeSegmentDistanceSquared(contours.pointX[farthest], contours.pointZ[farthest], contours.pointX[from], contours.pointZ[from], contours.pointX[to], contours.pointZ[to]);
		if (distance > limit) {
			contours.isKept[farthest] = 1;
			stack.push(farthest, to, from, farthest);
		}
	}
}

//==============================================================================
// 세 점이 도는 쪽. (양수면 xz 평면에서 반시계, 정수라 정확하다)
//==============================================================================
/**
 * @param { number } firstX
 * @param { number } firstZ
 * @param { number } secondX
 * @param { number } secondZ
 * @param { number } thirdX
 * @param { number } thirdZ
 * @returns { number }
 */
export function computeTurn(firstX, firstZ, secondX, secondZ, thirdX, thirdZ) {
	return (secondX - firstX) * (thirdZ - firstZ) - (secondZ - firstZ) * (thirdX - firstX);
}

//==============================================================================
// 두 선분이 함께 쓰는 끝점 말고 다른 데서 닿는지.
//==============================================================================
/**
 * @param { number } ax
 * @param { number } az
 * @param { number } bx
 * @param { number } bz
 * @param { number } cx
 * @param { number } cz
 * @param { number } dx
 * @param { number } dz
 * @returns { boolean }
 */
export function areSegmentsConflicting(ax, az, bx, bz, cx, cz, dx, dz) {
	if (System.Math.max(ax, bx) < System.Math.min(cx, dx) || System.Math.max(cx, dx) < System.Math.min(ax, bx) || System.Math.max(az, bz) < System.Math.min(cz, dz) || System.Math.max(cz, dz) < System.Math.min(az, bz)) {
		return false;
	}
	const isStartShared = (ax === cx && az === cz) || (ax === dx && az === dz);
	const isEndShared = (bx === cx && bz === cz) || (bx === dx && bz === dz);
	if (isStartShared && isEndShared) {
		return true;
	}
	if (isStartShared || isEndShared) {
		// 함께 쓰는 점에서 같은 쪽으로 겹쳐 뻗는지.
		const sharedX = isStartShared ? ax : bx;
		const sharedZ = isStartShared ? az : bz;
		const firstX = (isStartShared ? bx : ax) - sharedX;
		const firstZ = (isStartShared ? bz : az) - sharedZ;
		const isOtherStart = cx === sharedX && cz === sharedZ;
		const secondX = (isOtherStart ? dx : cx) - sharedX;
		const secondZ = (isOtherStart ? dz : cz) - sharedZ;
		return firstX * secondZ - firstZ * secondX === 0 && firstX * secondX + firstZ * secondZ > 0;
	}
	const turn1 = computeTurn(ax, az, bx, bz, cx, cz);
	const turn2 = computeTurn(ax, az, bx, bz, dx, dz);
	if ((turn1 > 0 && turn2 > 0) || (turn1 < 0 && turn2 < 0)) {
		return false;
	}
	const turn3 = computeTurn(cx, cz, dx, dz, ax, az);
	const turn4 = computeTurn(cx, cz, dx, dz, bx, bz);
	return !((turn3 > 0 && turn4 > 0) || (turn3 < 0 && turn4 < 0));
}

//==============================================================================
// 구역의 줄인 고리가 바른지 보고 틀린 선의 점 되살리기. (되살렸으면 참)
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { NavigationRing3D[] } ringList
 * @returns { boolean }
 */
function repairRegion(contours, ringList) {
	const segmentFrom = [];
	const segmentTo = [];
	const ringStart = [0];
	const ringArea = [];
	// 고리의 점. (지나는 차례, 점마다 다음 점으로 가는 선)
	const nodePoint = [];
	const nodeSegment = [];
	const nodeNext = [];
	const nodePrevious = [];
	for (const ring of ringList) {
		const firstNode = nodePoint.length;
		let area = 0;
		for (let order = 0; order < ring.chainList.length; ++order) {
			const chain = ring.chainList[order];
			const end = contours.chainStart[chain + 1] - 1;
			const firstSegment = segmentFrom.length;
			let from = contours.chainStart[chain];
			let chainArea = 0;
			while (from < end) {
				let to = from + 1;
				while (contours.isKept[to] === 0) {
					to += 1;
				}
				segmentFrom.push(from);
				segmentTo.push(to);
				chainArea += contours.pointX[from] * contours.pointZ[to] - contours.pointZ[from] * contours.pointX[to];
				from = to;
			}
			if (ring.reversedList[order] === 0) {
				area += chainArea;
				for (let segment = firstSegment; segment < segmentFrom.length; ++segment) {
					nodePoint.push(segmentFrom[segment]);
					nodeSegment.push(segment);
				}
			}
			else {
				area -= chainArea;
				for (let segment = segmentFrom.length - 1; segment >= firstSegment; --segment) {
					nodePoint.push(segmentTo[segment]);
					nodeSegment.push(segment);
				}
			}
		}
		for (let node = firstNode; node < nodePoint.length; ++node) {
			nodeNext.push(node + 1 < nodePoint.length ? node + 1 : firstNode);
			nodePrevious.push(node > firstNode ? node - 1 : nodePoint.length - 1);
		}
		ringStart.push(segmentFrom.length);
		ringArea.push(area);
	}
	const { pointX, pointZ } = contours;
	const segmentCount = segmentFrom.length;
	const isRefined = new System.Uint8Array(segmentCount);
	let isChanged = false;

	// 서로 닿는 선.
	for (let first = 0; first < segmentCount; ++first) {
		const a = segmentFrom[first];
		const b = segmentTo[first];
		for (let second = first + 1; second < segmentCount; ++second) {
			if (isRefined[first] !== 0) {
				break;
			}
			if (isRefined[second] !== 0) {
				continue;
			}
			const c = segmentFrom[second];
			const d = segmentTo[second];
			if (!areSegmentsConflicting(pointX[a], pointZ[a], pointX[b], pointZ[b], pointX[c], pointZ[c], pointX[d], pointZ[d])) {
				continue;
			}
			const middle1 = findFarthestPoint(contours, a, b);
			const middle2 = findFarthestPoint(contours, c, d);
			if (middle1 >= 0) {
				contours.isKept[middle1] = 1;
				isRefined[first] = 1;
				isChanged = true;
			}
			if (middle2 >= 0) {
				contours.isKept[middle2] = 1;
				isRefined[second] = 1;
				isChanged = true;
			}
		}
	}
	if (isChanged) {
		return true;
	}

	// 같은 자리를 두 번 지나며 그 점에서 엇갈리는 선. (넓이 없는 틈의 두 쪽을 따로 줄이면 생긴다)
	const nodesOfPlace = new System.Map();
	for (let node = 0; node < nodePoint.length; ++node) {
		const key = pointX[nodePoint[node]] * 65536 + pointZ[nodePoint[node]];
		const otherList = nodesOfPlace.get(key);
		if (otherList === undefined) {
			nodesOfPlace.set(key, [node]);
			continue;
		}
		for (const other of otherList) {
			let isCrossed = false;
			for (const [first, second] of [[node, other], [other, node]]) {
				const before = nodePoint[nodePrevious[first]];
				const place = nodePoint[first];
				const after = nodePoint[nodeNext[first]];
				for (const point of [nodePoint[nodePrevious[second]], nodePoint[nodeNext[second]]]) {
					if (!isInsideClosedCone(contours, before, place, after, point)) {
						isCrossed = true;
					}
				}
			}
			if (!isCrossed) {
				continue;
			}
			for (const segment of [nodeSegment[nodePrevious[node]], nodeSegment[node], nodeSegment[nodePrevious[other]], nodeSegment[other]]) {
				const middle = findFarthestPoint(contours, segmentFrom[segment], segmentTo[segment]);
				if (middle >= 0) {
					contours.isKept[middle] = 1;
					isChanged = true;
				}
			}
		}
		otherList.push(node);
	}
	if (isChanged) {
		return true;
	}

	// 뒤집힌 고리와 바깥 고리 밖으로 나간 구멍.
	let outer = 0;
	for (let ring = 0; ring < ringList.length; ++ring) {
		if (!ringList[ring].isHole) {
			outer = ring;
		}
	}
	for (let ring = 0; ring < ringList.length; ++ring) {
		let brokenRing = -1;
		if (ringList[ring].isHole ? ringArea[ring] > 0 : ringArea[ring] <= 0) {
			brokenRing = ring;
		}
		else if (ringList[ring].isHole) {
			const point = segmentFrom[ringStart[ring]];
			if (!isPointInSegments(contours, segmentFrom, segmentTo, ringStart[outer], ringStart[outer + 1], pointX[point], pointZ[point])) {
				brokenRing = outer;
			}
		}
		if (brokenRing < 0) {
			continue;
		}
		let farthest = -1;
		let farthestDistance = -1;
		for (let segment = ringStart[brokenRing]; segment < ringStart[brokenRing + 1]; ++segment) {
			const from = segmentFrom[segment];
			const to = segmentTo[segment];
			const point = findFarthestPoint(contours, from, to);
			if (point < 0) {
				continue;
			}
			const distance = computeSegmentDistanceSquared(pointX[point], pointZ[point], pointX[from], pointZ[from], pointX[to], pointZ[to]);
			if (distance > farthestDistance) {
				farthest = point;
				farthestDistance = distance;
			}
		}
		if (farthest >= 0) {
			contours.isKept[farthest] = 1;
			isChanged = true;
		}
	}
	return isChanged;
}

//==============================================================================
// 고리의 한 점에서 다른 점이 안쪽(왼쪽)으로 놓였는지. (두 변 위도 안으로 친다)
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { number } before 앞 점.
 * @param { number } place 그 점.
 * @param { number } after 다음 점.
 * @param { number } point 볼 점.
 * @returns { boolean }
 */
function isInsideClosedCone(contours, before, place, after, point) {
	const { pointX, pointZ } = contours;
	const turnAfter = computeTurn(pointX[place], pointZ[place], pointX[after], pointZ[after], pointX[point], pointZ[point]);
	const turnBefore = computeTurn(pointX[before], pointZ[before], pointX[place], pointZ[place], pointX[point], pointZ[point]);
	if (computeTurn(pointX[before], pointZ[before], pointX[place], pointZ[place], pointX[after], pointZ[after]) > 0) {
		return turnAfter >= 0 && turnBefore >= 0;
	}
	return turnAfter >= 0 || turnBefore >= 0;
}

//==============================================================================
// 점이 선분들로 둘러싸인 안에 있는지. (선 위도 안으로 친다)
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { number[] } segmentFrom
 * @param { number[] } segmentTo
 * @param { number } start
 * @param { number } end
 * @param { number } x
 * @param { number } z
 * @returns { boolean }
 */
function isPointInSegments(contours, segmentFrom, segmentTo, start, end, x, z) {
	let isInside = false;
	for (let segment = start; segment < end; ++segment) {
		const fromX = contours.pointX[segmentFrom[segment]];
		const fromZ = contours.pointZ[segmentFrom[segment]];
		const toX = contours.pointX[segmentTo[segment]];
		const toZ = contours.pointZ[segmentTo[segment]];
		const turn = computeTurn(fromX, fromZ, toX, toZ, x, z);
		if (turn === 0 && System.Math.min(fromX, toX) <= x && x <= System.Math.max(fromX, toX) && System.Math.min(fromZ, toZ) <= z && z <= System.Math.max(fromZ, toZ)) {
			return true;
		}
		if ((fromZ > z) !== (toZ > z)) {
			// 오른쪽으로 뻗은 반직선과 만나는지. (위로 가는 선은 왼쪽에, 아래로 가는 선은 오른쪽에 점이 있어야 한다)
			if (toZ > fromZ ? turn > 0 : turn < 0) {
				isInside = !isInside;
			}
		}
	}
	return isInside;
}

//==============================================================================
// 남은 점에 꼭짓점을, 남은 선에 번호를 매기기.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationContourSet3D } contours
 * @param { NavigationFan3D } fan
 */
function createVertices(work, contours, fan) {
	const vertexOfCorner = new System.Int32Array(work.openCount * 4).fill(-1);
	for (let point = 0; point < contours.pointX.length; ++point) {
		if (contours.isKept[point] === 0) {
			contours.pointVertex.push(-1);
			continue;
		}
		collectFan(work, contours.pointOpen[point], contours.pointCorner[point], fan);
		let key = fan.openIndices[0] * 4 + fan.corners[0];
		for (let index = 1; index < fan.count; ++index) {
			key = System.Math.min(key, fan.openIndices[index] * 4 + fan.corners[index]);
		}
		if (vertexOfCorner[key] < 0) {
			vertexOfCorner[key] = contours.vertexX.length;
			contours.vertexX.push(contours.pointX[point]);
			contours.vertexZ.push(contours.pointZ[point]);
			contours.vertexHeight.push(getFanHeight(work, fan));
		}
		contours.pointVertex.push(vertexOfCorner[key]);
	}
	for (let chain = 0; chain < contours.chainCount; ++chain) {
		for (let point = contours.chainStart[chain] + 1; point < contours.chainStart[chain + 1]; ++point) {
			if (contours.isKept[point] !== 0) {
				contours.segmentLabel.push(contours.chainLabel[chain]);
			}
		}
		contours.segmentStart.push(contours.segmentLabel.length);
	}
}

//==============================================================================
// 구역 하나의 줄인 고리들을 점 목록으로. (바깥 고리가 먼저)
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { number } region
 * @param { number[] } ringStartList 고리마다 첫 점. (고리 수 + 1, 채워 돌려준다)
 * @param { number[] } vertexList 점의 꼭짓점 번호.
 * @param { number[] } segmentList 점에서 다음 점으로 가는 선. (선분 번호 x 2 + 거꾸로 지나는지)
 */
export function collectRegionRings(contours, region, ringStartList, vertexList, segmentList) {
	const ringList = contours.regionRings[region];
	ringStartList.push(0);
	for (let pass = 0; pass < 2; ++pass) {
		for (const ring of ringList) {
			if (ring.isHole !== (pass === 1)) {
				continue;
			}
			for (let order = 0; order < ring.chainList.length; ++order) {
				const chain = ring.chainList[order];
				const start = contours.chainStart[chain];
				const end = contours.chainStart[chain + 1] - 1;
				if (ring.reversedList[order] === 0) {
					let segment = contours.segmentStart[chain];
					for (let point = start; point < end; ++point) {
						if (contours.isKept[point] !== 0) {
							vertexList.push(contours.pointVertex[point]);
							segmentList.push(segment * 2);
							segment += 1;
						}
					}
				}
				else {
					let segment = contours.segmentStart[chain + 1] - 1;
					for (let point = end; point > start; --point) {
						if (contours.isKept[point] !== 0) {
							vertexList.push(contours.pointVertex[point]);
							segmentList.push(segment * 2 + 1);
							segment -= 1;
						}
					}
				}
			}
			ringStartList.push(vertexList.length);
		}
	}
}
