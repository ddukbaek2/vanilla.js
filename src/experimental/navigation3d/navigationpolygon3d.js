//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { NavigationTileWork3D } from "./navigationtilebuilder3d.js";
import { NavigationContourSet3D, NavigationFan3D, areSegmentsConflicting, collectFan, collectRegionRings, computeTurn, getFanHeight } from "./navigationcontour3d.js";
import { NavigationTileData3D } from "./navigationtile3d.js";
import { buildPolygonDetail } from "./navigationdetail3d.js";


//==============================================================================
// 구역의 고리를 볼록 다각형으로 나누기. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 구멍을 다리로 바깥 고리에 잇고 귀를 잘라 삼각형으로 나눈 뒤, 뒤집기로 델로네 삼각형을 만들고, 긴 변부터 지워 볼록 다각형으로 합친다.
//   점은 칸 모서리의 정수라 도는 쪽과 외접원 견주기가 정확하다.
// - 러스트 vanilla-engine 의 experimental::navigation3d::navigationpolygon3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 다각형 하나의 꼭짓점 한도.
const MAXIMUM_POLYGON_VERTICES = 8;
// 이웃이 없는 변. (다 이으면 남지 않는다)
const NO_NEIGHBOR = -1073741824;


//==============================================================================
// 점 고리. (두 방향으로 이은 목록)
//==============================================================================
class NavigationNodeList3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.x = [];
		this.z = [];
		this.vertex = [];
		this.next = [];
		this.previous = [];
	}

	//==============================================================================
	// 점 더하기.
	//==============================================================================
	/**
	 * @param { number } x
	 * @param { number } z
	 * @param { number } vertex
	 * @returns { number }
	 */
	add(x, z, vertex) {
		this.x.push(x);
		this.z.push(z);
		this.vertex.push(vertex);
		this.next.push(-1);
		this.previous.push(-1);
		return this.x.length - 1;
	}

	//==============================================================================
	// 두 점을 잇기.
	//==============================================================================
	/**
	 * @param { number } first
	 * @param { number } second
	 */
	link(first, second) {
		this.next[first] = second;
		this.previous[second] = first;
	}

	//==============================================================================
	// 세 점이 도는 쪽.
	//==============================================================================
	/**
	 * @param { number } first
	 * @param { number } second
	 * @param { number } third
	 * @returns { number }
	 */
	turn(first, second, third) {
		return computeTurn(this.x[first], this.z[first], this.x[second], this.z[second], this.x[third], this.z[third]);
	}

	//==============================================================================
	// 자리가 같은지.
	//==============================================================================
	/**
	 * @param { number } first
	 * @param { number } second
	 * @returns { boolean }
	 */
	isSamePlace(first, second) {
		return this.x[first] === this.x[second] && this.z[first] === this.z[second];
	}

	//==============================================================================
	// 점에서 다른 점으로 가는 선이 고리 안쪽으로 뻗는지.
	//==============================================================================
	/**
	 * @param { number } node
	 * @param { number } target
	 * @returns { boolean }
	 */
	isInsideCone(node, target) {
		const previous = this.previous[node];
		const next = this.next[node];
		if (this.isSamePlace(previous, next)) {
			// 틈의 끝은 온 둘레가 안쪽이다. (틈을 따라 되돌아가는 쪽만 빼고)
			const along = (this.x[target] - this.x[node]) * (this.x[next] - this.x[node]) + (this.z[target] - this.z[node]) * (this.z[next] - this.z[node]);
			return this.turn(node, target, next) !== 0 || along < 0;
		}
		if (this.turn(previous, node, next) >= 0) {
			return this.turn(node, target, previous) > 0 && this.turn(target, node, next) > 0;
		}
		return !(this.turn(node, target, next) >= 0 && this.turn(target, node, previous) >= 0);
	}
}

//==============================================================================
// 구멍 하나를 바깥 고리에 잇기. (잇지 못하면 거짓)
//==============================================================================
/**
 * @param { NavigationNodeList3D } nodes
 * @param { number } outer 바깥 고리의 점 하나.
 * @param { number } hole 구멍의 가장 왼쪽 점.
 * @returns { boolean }
 */
function connectHole(nodes, outer, hole) {
	let best = -1;
	let bestDistance = System.Number.MAX_VALUE;
	let candidate = outer;
	do {
		const offsetX = nodes.x[candidate] - nodes.x[hole];
		const offsetZ = nodes.z[candidate] - nodes.z[hole];
		const distance = offsetX * offsetX + offsetZ * offsetZ;
		if (distance === 0) {
			// 같은 자리에서 닿았으면 다리 없이 고리를 바꿔 잇는다.
			const next = nodes.next[candidate];
			nodes.link(candidate, nodes.next[hole]);
			nodes.link(hole, next);
			return true;
		}
		if (distance < bestDistance && nodes.isInsideCone(candidate, hole) && nodes.isInsideCone(hole, candidate)) {
			let isClear = true;
			for (let edge = 0; edge < nodes.x.length && isClear; ++edge) {
				const end = nodes.next[edge];
				isClear = !areSegmentsConflicting(nodes.x[candidate], nodes.z[candidate], nodes.x[hole], nodes.z[hole], nodes.x[edge], nodes.z[edge], nodes.x[end], nodes.z[end]);
			}
			if (isClear) {
				best = candidate;
				bestDistance = distance;
			}
		}
		candidate = nodes.next[candidate];
	} while (candidate !== outer);
	if (best < 0) {
		return false;
	}
	const outerCopy = nodes.add(nodes.x[best], nodes.z[best], nodes.vertex[best]);
	const holeCopy = nodes.add(nodes.x[hole], nodes.z[hole], nodes.vertex[hole]);
	const outerNext = nodes.next[best];
	const holePrevious = nodes.previous[hole];
	nodes.link(best, hole);
	nodes.link(holePrevious, holeCopy);
	nodes.link(holeCopy, outerCopy);
	nodes.link(outerCopy, outerNext);
	return true;
}

//==============================================================================
// 귀인지. (볼록하고 안에 다른 점이 없는 모퉁이)
//==============================================================================
/**
 * @param { NavigationNodeList3D } nodes
 * @param { number } node
 * @returns { boolean }
 */
function isEar(nodes, node) {
	const previous = nodes.previous[node];
	const next = nodes.next[node];
	if (nodes.turn(previous, node, next) <= 0 || !nodes.isInsideCone(previous, next) || !nodes.isInsideCone(next, previous)) {
		return false;
	}
	for (let other = nodes.next[next]; other !== previous; other = nodes.next[other]) {
		if (nodes.isSamePlace(other, previous) || nodes.isSamePlace(other, node) || nodes.isSamePlace(other, next)) {
			continue;
		}
		if (nodes.turn(previous, node, other) >= 0 && nodes.turn(node, next, other) >= 0 && nodes.turn(next, previous, other) >= 0) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 귀를 잘라 삼각형으로 나누기. (꼭짓점 번호로 셋씩)
//==============================================================================
/**
 * @param { NavigationNodeList3D } nodes
 * @param { number } start
 * @param { number[] } triangleList
 * @returns { boolean } 온전히 나눴으면 참.
 */
function clipEars(nodes, start, triangleList) {
	let isComplete = true;
	let remaining = 1;
	for (let node = nodes.next[start]; node !== start; node = nodes.next[node]) {
		remaining += 1;
	}
	let node = start;
	while (remaining > 3) {
		let ear = -1;
		let candidate = node;
		for (let attempt = 0; attempt < remaining; ++attempt) {
			if (isEar(nodes, candidate)) {
				ear = candidate;
				break;
			}
			candidate = nodes.next[candidate];
		}
		if (ear < 0) {
			// 바른 고리에는 늘 귀가 있다. 그래도 없으면 볼록한 모퉁이를 억지로 자른다.
			isComplete = false;
			ear = node;
			for (let attempt = 0; attempt < remaining; ++attempt) {
				if (nodes.turn(nodes.previous[candidate], candidate, nodes.next[candidate]) > 0) {
					ear = candidate;
					break;
				}
				candidate = nodes.next[candidate];
			}
		}
		const previous = nodes.previous[ear];
		const next = nodes.next[ear];
		if (nodes.turn(previous, ear, next) > 0) {
			triangleList.push(nodes.vertex[previous], nodes.vertex[ear], nodes.vertex[next]);
		}
		nodes.link(previous, next);
		remaining -= 1;
		node = nodes.next[next];
	}
	const previous = nodes.previous[node];
	const next = nodes.next[node];
	if (nodes.turn(previous, node, next) > 0) {
		triangleList.push(nodes.vertex[previous], nodes.vertex[node], nodes.vertex[next]);
	}
	else {
		isComplete = false;
	}
	return isComplete;
}

//==============================================================================
// 넷째 점이 세 점의 외접원 안에 있는지. (양수면 안, 정수라 정확하다)
//==============================================================================
/**
 * @param { ArrayLike<number> } x
 * @param { ArrayLike<number> } z
 * @param { number } a
 * @param { number } b
 * @param { number } c
 * @param { number } d
 * @returns { number }
 */
export function computeInCircle(x, z, a, b, c, d) {
	const ax = x[a] - x[d];
	const az = z[a] - z[d];
	const bx = x[b] - x[d];
	const bz = z[b] - z[d];
	const cx = x[c] - x[d];
	const cz = z[c] - z[d];
	const aSquared = ax * ax + az * az;
	const bSquared = bx * bx + bz * bz;
	const cSquared = cx * cx + cz * cz;
	return ax * (bz * cSquared - bSquared * cz) - az * (bx * cSquared - bSquared * cx) + aSquared * (bx * cz - bz * cx);
}

//==============================================================================
// 삼각형 그물의 변 뒤집기. (변 번호는 삼각형 x 3 + 변, 두 삼각형의 맞은편 점을 잇는 대각선으로 바꾼다)
//==============================================================================
/**
 * @param { number[] } triangles
 * @param { number[] } neighbors
 * @param { number } edge
 * @param { number[] } stack 다시 볼 변.
 */
export function flipEdge(triangles, neighbors, edge, stack) {
	const other = neighbors[edge];
	const first = edge - edge % 3;
	const second = other - other % 3;
	const edgeNext = first + (edge + 1) % 3;
	const edgePrevious = first + (edge + 2) % 3;
	const otherNext = second + (other + 1) % 3;
	const otherPrevious = second + (other + 2) % 3;
	const a = triangles[edge];
	const b = triangles[edgeNext];
	const c = triangles[edgePrevious];
	const d = triangles[otherPrevious];
	const neighborBC = neighbors[edgeNext];
	const neighborCA = neighbors[edgePrevious];
	const neighborAD = neighbors[otherNext];
	const neighborDB = neighbors[otherPrevious];
	triangles[first] = c;
	triangles[first + 1] = a;
	triangles[first + 2] = d;
	triangles[second] = d;
	triangles[second + 1] = b;
	triangles[second + 2] = c;
	neighbors[first] = neighborCA;
	neighbors[first + 1] = neighborAD;
	neighbors[first + 2] = second + 2;
	neighbors[second] = neighborDB;
	neighbors[second + 1] = neighborBC;
	neighbors[second + 2] = first + 2;
	const outerList = [first, first + 1, second, second + 1];
	for (const outer of outerList) {
		if (neighbors[outer] >= 0) {
			neighbors[neighbors[outer]] = outer;
			stack.push(outer);
		}
	}
}

//==============================================================================
// 델로네가 될 때까지 뒤집기.
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { number[] } triangles
 * @param { number[] } neighbors
 */
function flipToDelaunay(contours, triangles, neighbors) {
	const stack = [];
	for (let edge = triangles.length - 1; edge >= 0; --edge) {
		if (neighbors[edge] > edge) {
			stack.push(edge);
		}
	}
	while (stack.length > 0) {
		const edge = stack.pop();
		const other = neighbors[edge];
		if (other < 0) {
			continue;
		}
		const first = edge - edge % 3;
		const second = other - other % 3;
		const a = triangles[edge];
		const b = triangles[first + (edge + 1) % 3];
		const c = triangles[first + (edge + 2) % 3];
		const d = triangles[second + (other + 2) % 3];
		if (computeInCircle(contours.vertexX, contours.vertexZ, a, b, c, d) > 0) {
			flipEdge(triangles, neighbors, edge, stack);
		}
	}
}

//==============================================================================
// 구역 하나를 볼록 다각형들로. (결과는 다각형 목록에 붙인다)
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { number } region
 * @param { number } area
 * @param { NavigationPolygonList3D } polygons
 * @returns { boolean } 온전히 나눴으면 참.
 */
function polygonizeRegion(contours, region, area, polygons) {
	const ringStartList = [];
	const vertexList = [];
	const segmentList = [];
	collectRegionRings(contours, region, ringStartList, vertexList, segmentList);
	const nodes = new NavigationNodeList3D();
	const segmentOfEdge = new System.Map();
	const holeList = [];
	for (let ring = 0; ring + 1 < ringStartList.length; ++ring) {
		const start = ringStartList[ring];
		const end = ringStartList[ring + 1];
		let leftmost = start;
		for (let index = start; index < end; ++index) {
			const vertex = vertexList[index];
			nodes.add(contours.vertexX[vertex], contours.vertexZ[vertex], vertex);
			if (nodes.x[index] < nodes.x[leftmost] || (nodes.x[index] === nodes.x[leftmost] && nodes.z[index] < nodes.z[leftmost])) {
				leftmost = index;
			}
		}
		for (let index = start; index < end; ++index) {
			const next = index + 1 < end ? index + 1 : start;
			nodes.link(index, next);
			segmentOfEdge.set(vertexList[index] * 65536 + vertexList[next], segmentList[index]);
		}
		if (ring > 0) {
			holeList.push(leftmost);
		}
	}
	holeList.sort((first, second) => {
		if (nodes.x[first] !== nodes.x[second]) {
			return nodes.x[first] - nodes.x[second];
		}
		if (nodes.z[first] !== nodes.z[second]) {
			return nodes.z[first] - nodes.z[second];
		}
		return first - second;
	});
	let isComplete = true;
	for (const hole of holeList) {
		if (!connectHole(nodes, 0, hole)) {
			isComplete = false;
		}
	}
	const triangles = [];
	if (!clipEars(nodes, 0, triangles)) {
		isComplete = false;
	}

	// 이웃 잇기. (구역 경계의 변은 -1 - 선분 번호)
	const neighbors = [];
	const edgeOfPair = new System.Map();
	for (let edge = 0; edge < triangles.length; ++edge) {
		const from = triangles[edge];
		const to = triangles[edge - edge % 3 + (edge + 1) % 3];
		const segment = segmentOfEdge.get(from * 65536 + to);
		if (segment !== undefined) {
			neighbors.push(-1 - segment);
			continue;
		}
		neighbors.push(NO_NEIGHBOR);
		const other = edgeOfPair.get(to * 65536 + from);
		if (other !== undefined) {
			neighbors[edge] = other;
			neighbors[other] = edge;
		}
		edgeOfPair.set(from * 65536 + to, edge);
	}
	flipToDelaunay(contours, triangles, neighbors);
	mergeTriangles(contours, triangles, neighbors, area, polygons);
	return isComplete;
}

//==============================================================================
// 타일의 다각형 목록. (모으는 동안)
//==============================================================================
class NavigationPolygonList3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.vertexLists = []; // 다각형마다 꼭짓점 번호.
		this.edgeLists = []; // 변마다 이웃 다각형, 또는 -1 - 선분 번호.
		this.triangleLists = []; // 다각형마다 삼각형. (꼭짓점 번호 셋씩)
		this.areaList = [];
		this.regionList = [];
	}
}

//==============================================================================
// 삼각형을 볼록 다각형으로 합치기. (긴 변부터 한 번씩)
//==============================================================================
/**
 * @param { NavigationContourSet3D } contours
 * @param { number[] } triangles
 * @param { number[] } neighbors
 * @param { number } area
 * @param { NavigationPolygonList3D } polygons
 */
function mergeTriangles(contours, triangles, neighbors, area, polygons) {
	const { vertexX, vertexZ } = contours;
	const triangleCount = System.Math.floor(triangles.length / 3);
	const root = [];
	const vertexLists = [];
	const edgeLists = [];
	const orderList = [];
	const lengthList = [];
	for (let triangle = 0; triangle < triangleCount; ++triangle) {
		root.push(triangle);
		const base = triangle * 3;
		vertexLists.push([triangles[base], triangles[base + 1], triangles[base + 2]]);
		const edges = [];
		for (let side = 0; side < 3; ++side) {
			const edge = base + side;
			const other = neighbors[edge];
			const from = triangles[edge];
			const to = triangles[base + (side + 1) % 3];
			const offsetX = vertexX[to] - vertexX[from];
			const offsetZ = vertexZ[to] - vertexZ[from];
			lengthList.push(offsetX * offsetX + offsetZ * offsetZ);
			edges.push(other >= 0 ? System.Math.min(edge, other) : other);
			if (other > edge) {
				orderList.push(edge);
			}
		}
		edgeLists.push(edges);
	}
	orderList.sort((first, second) => {
		if (lengthList[first] !== lengthList[second]) {
			return lengthList[second] - lengthList[first];
		}
		return first - second;
	});
	for (const edge of orderList) {
		const first = findRoot(root, System.Math.floor(edge / 3));
		const second = findRoot(root, System.Math.floor(neighbors[edge] / 3));
		if (first === second) {
			continue;
		}
		const firstVertices = vertexLists[first];
		const secondVertices = vertexLists[second];
		const firstCount = firstVertices.length;
		const secondCount = secondVertices.length;
		if (firstCount + secondCount - 2 > MAXIMUM_POLYGON_VERTICES) {
			continue;
		}
		const firstSide = edgeLists[first].indexOf(edge);
		const secondSide = edgeLists[second].indexOf(edge);
		const start = firstVertices[firstSide];
		const end = firstVertices[(firstSide + 1) % firstCount];
		const beforeStart = firstVertices[(firstSide + firstCount - 1) % firstCount];
		const afterEnd = firstVertices[(firstSide + 2) % firstCount];
		const afterStart = secondVertices[(secondSide + 2) % secondCount];
		const beforeEnd = secondVertices[(secondSide + secondCount - 1) % secondCount];
		if (computeTurn(vertexX[beforeStart], vertexZ[beforeStart], vertexX[start], vertexZ[start], vertexX[afterStart], vertexZ[afterStart]) < 0
			|| computeTurn(vertexX[beforeEnd], vertexZ[beforeEnd], vertexX[end], vertexZ[end], vertexX[afterEnd], vertexZ[afterEnd]) < 0) {
			continue;
		}
		const mergedVertices = [];
		const mergedEdges = [];
		for (let step = 1; step < firstCount; ++step) {
			mergedVertices.push(firstVertices[(firstSide + step) % firstCount]);
			mergedEdges.push(edgeLists[first][(firstSide + step) % firstCount]);
		}
		for (let step = 1; step < secondCount; ++step) {
			mergedVertices.push(secondVertices[(secondSide + step) % secondCount]);
			mergedEdges.push(edgeLists[second][(secondSide + step) % secondCount]);
		}
		const target = System.Math.min(first, second);
		root[System.Math.max(first, second)] = target;
		vertexLists[target] = mergedVertices;
		edgeLists[target] = mergedEdges;
	}
	const polygonOfRoot = [];
	const firstPolygon = polygons.vertexLists.length;
	for (let triangle = 0; triangle < triangleCount; ++triangle) {
		polygonOfRoot.push(-1);
		if (root[triangle] === triangle) {
			polygonOfRoot[triangle] = polygons.vertexLists.length;
			polygons.vertexLists.push(vertexLists[triangle]);
			polygons.edgeLists.push(edgeLists[triangle]);
			polygons.triangleLists.push([]);
			polygons.areaList.push(area);
		}
	}
	for (let triangle = 0; triangle < triangleCount; ++triangle) {
		polygons.triangleLists[polygonOfRoot[findRoot(root, triangle)]].push(triangles[triangle * 3], triangles[triangle * 3 + 1], triangles[triangle * 3 + 2]);
	}
	for (let polygon = firstPolygon; polygon < polygons.edgeLists.length; ++polygon) {
		const edges = polygons.edgeLists[polygon];
		for (let side = 0; side < edges.length; ++side) {
			if (edges[side] >= 0) {
				const first = polygonOfRoot[findRoot(root, System.Math.floor(edges[side] / 3))];
				const second = polygonOfRoot[findRoot(root, System.Math.floor(neighbors[edges[side]] / 3))];
				edges[side] = first === polygon ? second : first;
			}
		}
	}
}

//==============================================================================
// 합친 다각형의 대표 삼각형.
//==============================================================================
/**
 * @param { number[] } root
 * @param { number } triangle
 * @returns { number }
 */
function findRoot(root, triangle) {
	let current = triangle;
	while (root[current] !== current) {
		root[current] = root[root[current]];
		current = root[current];
	}
	return current;
}

//==============================================================================
// 타일의 다각형 모두 짓기.
//==============================================================================
/**
 * @param { NavigationTileWork3D } work
 * @param { NavigationContourSet3D } contours
 * @param { NavigationTileData3D } tileData
 */
export function buildTilePolygons(work, contours, tileData) {
	const polygons = new NavigationPolygonList3D();
	for (let region = 1; region <= work.regionCount; ++region) {
		if (!polygonizeRegion(contours, region, work.regionArea[region], polygons)) {
			tileData.failureCount += 1;
		}
		while (polygons.regionList.length < polygons.vertexLists.length) {
			polygons.regionList.push(region);
		}
	}
	const polygonCount = polygons.vertexLists.length;

	// 구역 경계의 변을 건너편 다각형으로 바꾼다.
	const segmentPolygon = new System.Int32Array(contours.segmentLabel.length * 2).fill(-1);
	for (let polygon = 0; polygon < polygonCount; ++polygon) {
		for (const edge of polygons.edgeLists[polygon]) {
			if (edge < 0 && edge !== NO_NEIGHBOR) {
				segmentPolygon[-1 - edge] = polygon;
			}
		}
	}

	for (let vertex = 0; vertex < contours.vertexX.length; ++vertex) {
		tileData.cornerX.push(contours.vertexX[vertex]);
		tileData.cornerZ.push(contours.vertexZ[vertex]);
		tileData.heights.push(System.Math.fround(contours.vertexHeight[vertex]));
	}
	const heightBoard = new NavigationHeightBoard3D(work);
	let boardRegion = 0;
	for (let polygon = 0; polygon < polygonCount; ++polygon) {
		const vertices = polygons.vertexLists[polygon];
		const edges = polygons.edgeLists[polygon];
		for (let side = 0; side < vertices.length; ++side) {
			let neighbor = edges[side];
			if (neighbor < 0) {
				if (neighbor === NO_NEIGHBOR) {
					neighbor = -1;
				}
				else {
					const segment = -1 - neighbor;
					const label = contours.segmentLabel[segment >> 1];
					if (label > 0) {
						neighbor = segmentPolygon[segment ^ 1];
					}
					else {
						neighbor = label === 0 ? -1 : label - 1;
					}
				}
			}
			tileData.polygonVertices.push(vertices[side]);
			tileData.polygonNeighbors.push(neighbor);
		}
		tileData.polygonStarts.push(tileData.polygonVertices.length);
		tileData.polygonAreas.push(polygons.areaList[polygon]);
		if (work.settings.detailSampleDistance > 0 && boardRegion !== polygons.regionList[polygon]) {
			boardRegion = polygons.regionList[polygon];
			heightBoard.fill(boardRegion);
		}
		buildPolygonDetail(work, contours, heightBoard, vertices, polygons.triangleLists[polygon], tileData);
	}
	tileData.polygonCount = polygonCount;
}


//==============================================================================
// 구역 하나의 모서리 높이판. (구역의 칸과, 이어진 둘레 두 칸)
//==============================================================================
export class NavigationHeightBoard3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { NavigationTileWork3D } work
	 */
	constructor(work) {
		super();
		this.work = work;
		this.stride = work.size + 1;
		this.heights = new System.Float64Array(this.stride * this.stride).fill(System.NaN);
		this.fan = new NavigationFan3D();
		this.touchedList = [];
		this.stamp = new System.Int32Array(work.openCount);
	}

	//==============================================================================
	// 구역의 높이 채우기.
	//==============================================================================
	/**
	 * @param { number } region
	 */
	fill(region) {
		const work = this.work;
		for (const corner of this.touchedList) {
			this.heights[corner] = System.NaN;
		}
		this.touchedList = [];
		let frontList = [work.regionFirst[region]];
		this.stamp[frontList[0]] = region;
		for (let order = 0; order < frontList.length; ++order) {
			this.#write(frontList[order]);
			for (let direction = 0; direction < 4; ++direction) {
				const neighbor = work.openLink[frontList[order] * 4 + direction];
				if (neighbor >= 0 && work.openRegion[neighbor] === region && this.stamp[neighbor] !== region) {
					this.stamp[neighbor] = region;
					frontList.push(neighbor);
				}
			}
		}
		// 줄인 외곽선이 구역 밖으로 조금 나가므로 둘레로 두 칸 더 채운다.
		for (let ring = 0; ring < 2; ++ring) {
			const nextList = [];
			for (const index of frontList) {
				for (let direction = 0; direction < 4; ++direction) {
					const neighbor = work.openLink[index * 4 + direction];
					if (neighbor >= 0 && this.stamp[neighbor] !== region) {
						this.stamp[neighbor] = region;
						this.#write(neighbor);
						nextList.push(neighbor);
					}
				}
			}
			frontList = nextList;
		}
	}

	//==============================================================================
	// 칸 하나의 네 모서리 적기. (이미 적힌 모서리는 둔다)
	//==============================================================================
	/**
	 * @param { number } index
	 */
	#write(index) {
		const work = this.work;
		const column = work.openColumn[index] % work.width - work.border;
		const row = System.Math.floor(work.openColumn[index] / work.width) - work.border;
		if (column < 0 || row < 0 || column >= work.size || row >= work.size) {
			return;
		}
		for (let corner = 0; corner < 4; ++corner) {
			const x = column + (corner === 1 || corner === 2 ? 1 : 0);
			const z = row + (corner === 0 || corner === 1 ? 1 : 0);
			const place = z * this.stride + x;
			if (System.Number.isNaN(this.heights[place])) {
				collectFan(work, index, corner, this.fan);
				this.heights[place] = getFanHeight(work, this.fan);
				this.touchedList.push(place);
			}
		}
	}

	//==============================================================================
	// 자리의 높이. (네 모서리의 겹선형 보간, 아는 모서리가 없으면 NaN)
	//==============================================================================
	/**
	 * @param { number } x
	 * @param { number } z
	 * @returns { number }
	 */
	sample(x, z) {
		const column = System.Math.min(System.Math.floor(x), this.stride - 2);
		const row = System.Math.min(System.Math.floor(z), this.stride - 2);
		const amountX = x - column;
		const amountZ = z - row;
		let sum = 0;
		let weightSum = 0;
		for (let corner = 0; corner < 4; ++corner) {
			const isRight = corner === 1 || corner === 3;
			const isFar = corner >= 2;
			const height = this.heights[(row + (isFar ? 1 : 0)) * this.stride + column + (isRight ? 1 : 0)];
			const weight = (isRight ? amountX : 1 - amountX) * (isFar ? amountZ : 1 - amountZ);
			if (weight > 0 && !System.Number.isNaN(height)) {
				sum += height * weight;
				weightSum += weight;
			}
		}
		return weightSum > 0.000001 ? sum / weightSum : System.NaN;
	}
}
