//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 볼록 껍질 자료와 짓기. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 껍질은 바깥에서 가장 먼 점을 하나씩 더해 가며 짓는다. (퀵헐: 점마다 보이는 면을 지우고 지평선 모서리에서 새 면을 세운다, Barber 1996)
//   다 지은 뒤 한 평면에 놓인 삼각형을 다각형 면으로 합치고, 면 둘에만 걸친 꼭짓점(곧은 모서리 위의 점)은 뺀다.
// - 러스트 vanilla-engine 의 experimental::physics3d::hullbuilder3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 볼록 다면체 자료. (꼭짓점, 면, 모서리)
// - 면의 꼭짓점은 바깥에서 보아 반시계다. 모서리 e 는 edgeVertices[2e] 에서 [2e + 1] 로 가고, 그 방향으로 도는 면이 edgeFaces[2e], 거꾸로 도는 면이 [2e + 1] 이다.
//==============================================================================
export class HullData3D extends Object {
	//==============================================================================
	// 생성. (빈 자료)
	//==============================================================================
	constructor() {
		super();
		this.vertexCount = 0;
		this.vertices = new System.Float64Array(0);
		this.faceCount = 0;
		this.faceNormals = new System.Float64Array(0);
		this.faceOffsets = new System.Float64Array(0);
		this.faceStarts = new System.Int32Array(1);
		this.faceVertices = new System.Int32Array(0);
		this.edgeCount = 0;
		this.edgeVertices = new System.Int32Array(0);
		this.edgeFaces = new System.Int32Array(0);
	}
}

//==============================================================================
// 꼭짓점과 면 고리로 다면체 자료 채우기. (면 법선, 평면, 모서리를 셈한다)
//==============================================================================
/**
 * @param { ArrayLike<number> } vertices 꼭짓점. (세 값씩)
 * @param { ArrayLike<number> } faceStarts 면마다 고리의 시작. (면 수 + 1)
 * @param { ArrayLike<number> } faceVertices 고리의 꼭짓점 번호.
 * @returns { HullData3D }
 */
export function createHullData(vertices, faceStarts, faceVertices) {
	const hull = new HullData3D();
	const vertexCount = System.Math.floor(vertices.length / 3);
	const faceCount = faceStarts.length - 1;
	hull.vertexCount = vertexCount;
	hull.vertices = System.Float64Array.from(vertices);
	hull.faceCount = faceCount;
	hull.faceNormals = new System.Float64Array(faceCount * 3);
	hull.faceOffsets = new System.Float64Array(faceCount);
	hull.faceStarts = System.Int32Array.from(faceStarts);
	hull.faceVertices = System.Int32Array.from(faceVertices);
	for (let faceIndex = 0; faceIndex < faceCount; ++faceIndex) {
		const start = faceStarts[faceIndex];
		const end = faceStarts[faceIndex + 1];
		// 고리의 법선. (뉴웰의 셈, 넓이의 두 배 길이)
		let normalX = 0;
		let normalY = 0;
		let normalZ = 0;
		const base = faceVertices[start] * 3;
		for (let index = start + 1; index + 1 < end; ++index) {
			const second = faceVertices[index] * 3;
			const third = faceVertices[index + 1] * 3;
			const edge1X = vertices[second] - vertices[base];
			const edge1Y = vertices[second + 1] - vertices[base + 1];
			const edge1Z = vertices[second + 2] - vertices[base + 2];
			const edge2X = vertices[third] - vertices[base];
			const edge2Y = vertices[third + 1] - vertices[base + 1];
			const edge2Z = vertices[third + 2] - vertices[base + 2];
			normalX += edge1Y * edge2Z - edge1Z * edge2Y;
			normalY += edge1Z * edge2X - edge1X * edge2Z;
			normalZ += edge1X * edge2Y - edge1Y * edge2X;
		}
		const length = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
		if (length > 0) {
			normalX = normalX / length;
			normalY = normalY / length;
			normalZ = normalZ / length;
		}
		let planeOffset = -System.Number.MAX_VALUE;
		for (let index = start; index < end; ++index) {
			const vertex = faceVertices[index] * 3;
			planeOffset = System.Math.max(planeOffset, normalX * vertices[vertex] + normalY * vertices[vertex + 1] + normalZ * vertices[vertex + 2]);
		}
		hull.faceNormals[faceIndex * 3] = normalX;
		hull.faceNormals[faceIndex * 3 + 1] = normalY;
		hull.faceNormals[faceIndex * 3 + 2] = normalZ;
		hull.faceOffsets[faceIndex] = planeOffset;
	}

	// 모서리. (면마다 도는 방향의 모서리를 보고, 거꾸로 도는 짝 면을 찾는다)
	const edgeVertexList = [];
	const edgeFaceList = [];
	for (let faceIndex = 0; faceIndex < faceCount; ++faceIndex) {
		const start = faceStarts[faceIndex];
		const end = faceStarts[faceIndex + 1];
		for (let index = start; index < end; ++index) {
			const vertex1 = faceVertices[index];
			const vertex2 = faceVertices[index + 1 < end ? index + 1 : start];
			if (vertex1 > vertex2) {
				continue;
			}
			const twinFace = findFaceWithEdge(faceStarts, faceVertices, faceCount, vertex2, vertex1);
			if (twinFace < 0) {
				continue;
			}
			edgeVertexList.push(vertex1);
			edgeVertexList.push(vertex2);
			edgeFaceList.push(faceIndex);
			edgeFaceList.push(twinFace);
		}
	}
	hull.edgeCount = System.Math.floor(edgeVertexList.length / 2);
	hull.edgeVertices = System.Int32Array.from(edgeVertexList);
	hull.edgeFaces = System.Int32Array.from(edgeFaceList);
	return hull;
}

//==============================================================================
// 그 방향의 모서리를 가진 면 찾기. (없으면 -1)
//==============================================================================
/**
 * @param { ArrayLike<number> } faceStarts
 * @param { ArrayLike<number> } faceVertices
 * @param { number } faceCount
 * @param { number } vertex1
 * @param { number } vertex2
 * @returns { number }
 */
function findFaceWithEdge(faceStarts, faceVertices, faceCount, vertex1, vertex2) {
	for (let faceIndex = 0; faceIndex < faceCount; ++faceIndex) {
		const start = faceStarts[faceIndex];
		const end = faceStarts[faceIndex + 1];
		for (let index = start; index < end; ++index) {
			if (faceVertices[index] === vertex1 && faceVertices[index + 1 < end ? index + 1 : start] === vertex2) {
				return faceIndex;
			}
		}
	}
	return -1;
}

//==============================================================================
// 짓는 동안의 삼각형 면 묶음.
//==============================================================================
class HullBuildState extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.triangleVertices = []; // 면마다 세 점.
		this.triangleNeighbors = []; // 면마다 세 이웃. (i 번째 모서리 건너편)
		this.triangleNormals = []; // 면마다 세 값.
		this.triangleOffsets = [];
		this.triangleAreas = [];
		this.triangleAlive = [];
	}
}

//==============================================================================
// 삼각형 면 더하기. (번호를 돌려준다)
//==============================================================================
/**
 * @param { HullBuildState } state
 * @param { Float64Array } points
 * @param { number } vertex1
 * @param { number } vertex2
 * @param { number } vertex3
 * @returns { number }
 */
function addTriangle(state, points, vertex1, vertex2, vertex3) {
	const first = vertex1 * 3;
	const second = vertex2 * 3;
	const third = vertex3 * 3;
	const edge1X = points[second] - points[first];
	const edge1Y = points[second + 1] - points[first + 1];
	const edge1Z = points[second + 2] - points[first + 2];
	const edge2X = points[third] - points[first];
	const edge2Y = points[third + 1] - points[first + 1];
	const edge2Z = points[third + 2] - points[first + 2];
	let normalX = edge1Y * edge2Z - edge1Z * edge2Y;
	let normalY = edge1Z * edge2X - edge1X * edge2Z;
	let normalZ = edge1X * edge2Y - edge1Y * edge2X;
	const length = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
	if (length > 0) {
		normalX = normalX / length;
		normalY = normalY / length;
		normalZ = normalZ / length;
	}
	state.triangleVertices.push(vertex1);
	state.triangleVertices.push(vertex2);
	state.triangleVertices.push(vertex3);
	state.triangleNeighbors.push(-1);
	state.triangleNeighbors.push(-1);
	state.triangleNeighbors.push(-1);
	state.triangleNormals.push(normalX);
	state.triangleNormals.push(normalY);
	state.triangleNormals.push(normalZ);
	state.triangleOffsets.push(normalX * points[first] + normalY * points[first + 1] + normalZ * points[first + 2]);
	state.triangleAreas.push(length);
	state.triangleAlive.push(true);
	return state.triangleAlive.length - 1;
}

//==============================================================================
// 점에서 삼각형 면까지의 거리. (바깥이 양수)
//==============================================================================
/**
 * @param { HullBuildState } state
 * @param { Float64Array } points
 * @param { number } triangle
 * @param { number } point
 * @returns { number }
 */
function computePlaneDistance(state, points, triangle, point) {
	const normal = triangle * 3;
	const position = point * 3;
	return state.triangleNormals[normal] * points[position] + state.triangleNormals[normal + 1] * points[position + 1] + state.triangleNormals[normal + 2] * points[position + 2] - state.triangleOffsets[triangle];
}

//==============================================================================
// 점 무리에서 볼록 껍질 짓기. (점이 넷보다 적거나 한 평면에 놓였으면 null)
//==============================================================================
/**
 * @param { Float64Array } points 점. (세 값씩)
 * @param { number } maximumVertices 꼭짓점 한도. (먼 점부터 채우고 멈춘다)
 * @returns { HullData3D | null }
 */
export function buildConvexHull(points, maximumVertices) {
	const pointCount = System.Math.floor(points.length / 3);
	if (pointCount < 4) {
		return null;
	}

	// 점 무리의 크기와 허용 오차.
	let extent = 0;
	const extremeList = [0, 0, 0, 0, 0, 0];
	for (let axis = 0; axis < 3; ++axis) {
		let minimumPoint = 0;
		let maximumPoint = 0;
		for (let point = 1; point < pointCount; ++point) {
			if (points[point * 3 + axis] < points[minimumPoint * 3 + axis]) {
				minimumPoint = point;
			}
			if (points[point * 3 + axis] > points[maximumPoint * 3 + axis]) {
				maximumPoint = point;
			}
		}
		extremeList[axis * 2] = minimumPoint;
		extremeList[axis * 2 + 1] = maximumPoint;
		extent = System.Math.max(extent, points[maximumPoint * 3 + axis] - points[minimumPoint * 3 + axis]);
	}
	if (!(extent > 0)) {
		return null;
	}
	const outsideTolerance = 0.000001 * extent;
	const coplanarTolerance = 0.000004 * extent;

	// 처음 사면체: 가장 먼 두 점, 그 선에서 가장 먼 점, 그 면에서 가장 먼 점.
	let vertex1 = 0;
	let vertex2 = 0;
	let bestDistance = -1;
	for (let first = 0; first < 6; ++first) {
		for (let second = first + 1; second < 6; ++second) {
			const offsetX = points[extremeList[second] * 3] - points[extremeList[first] * 3];
			const offsetY = points[extremeList[second] * 3 + 1] - points[extremeList[first] * 3 + 1];
			const offsetZ = points[extremeList[second] * 3 + 2] - points[extremeList[first] * 3 + 2];
			const distanceSquared = offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ;
			if (distanceSquared > bestDistance) {
				bestDistance = distanceSquared;
				vertex1 = extremeList[first];
				vertex2 = extremeList[second];
			}
		}
	}
	const lineLength = System.Math.sqrt(bestDistance);
	const lineX = (points[vertex2 * 3] - points[vertex1 * 3]) / lineLength;
	const lineY = (points[vertex2 * 3 + 1] - points[vertex1 * 3 + 1]) / lineLength;
	const lineZ = (points[vertex2 * 3 + 2] - points[vertex1 * 3 + 2]) / lineLength;
	let vertex3 = -1;
	let bestLineDistance = outsideTolerance * outsideTolerance;
	for (let point = 0; point < pointCount; ++point) {
		const offsetX = points[point * 3] - points[vertex1 * 3];
		const offsetY = points[point * 3 + 1] - points[vertex1 * 3 + 1];
		const offsetZ = points[point * 3 + 2] - points[vertex1 * 3 + 2];
		const crossX = offsetY * lineZ - offsetZ * lineY;
		const crossY = offsetZ * lineX - offsetX * lineZ;
		const crossZ = offsetX * lineY - offsetY * lineX;
		const distanceSquared = crossX * crossX + crossY * crossY + crossZ * crossZ;
		if (distanceSquared > bestLineDistance) {
			bestLineDistance = distanceSquared;
			vertex3 = point;
		}
	}
	if (vertex3 < 0) {
		return null;
	}
	const state = new HullBuildState();
	addTriangle(state, points, vertex1, vertex2, vertex3);
	let vertex4 = -1;
	let bestPlaneDistance = coplanarTolerance;
	let isInFront = false;
	for (let point = 0; point < pointCount; ++point) {
		const distance = computePlaneDistance(state, points, 0, point);
		if (System.Math.abs(distance) > bestPlaneDistance) {
			bestPlaneDistance = System.Math.abs(distance);
			vertex4 = point;
			isInFront = distance > 0;
		}
	}
	if (vertex4 < 0) {
		return null;
	}
	if (isInFront) {
		// 넷째 점이 첫 면의 뒤에 놓이게 두 점을 바꾼다.
		const swapped = vertex2;
		vertex2 = vertex3;
		vertex3 = swapped;
	}
	state.triangleVertices.length = 0;
	state.triangleNeighbors.length = 0;
	state.triangleNormals.length = 0;
	state.triangleOffsets.length = 0;
	state.triangleAreas.length = 0;
	state.triangleAlive.length = 0;
	addTriangle(state, points, vertex1, vertex2, vertex3);
	addTriangle(state, points, vertex2, vertex1, vertex4);
	addTriangle(state, points, vertex3, vertex2, vertex4);
	addTriangle(state, points, vertex1, vertex3, vertex4);
	const initialNeighborList = [1, 2, 3, 0, 3, 2, 0, 1, 3, 0, 2, 1];
	for (let index = 0; index < 12; ++index) {
		state.triangleNeighbors[index] = initialNeighborList[index];
	}

	// 점마다 가장 멀리 바깥인 면을 적는다.
	const pointTriangle = new System.Int32Array(pointCount).fill(-1);
	const pointDistance = new System.Float64Array(pointCount);
	const isUsed = new System.Uint8Array(pointCount);
	isUsed[vertex1] = 1;
	isUsed[vertex2] = 1;
	isUsed[vertex3] = 1;
	isUsed[vertex4] = 1;
	for (let point = 0; point < pointCount; ++point) {
		assignPoint(state, points, point, 0, 4, outsideTolerance, isUsed, pointTriangle, pointDistance);
	}

	// 가장 먼 점을 하나씩 더한다.
	let vertexCount = 4;
	const horizonStart = new System.Int32Array(pointCount).fill(-1);
	const visibleMark = [];
	while (vertexCount < maximumVertices) {
		let farthestPoint = -1;
		let farthestDistance = outsideTolerance;
		for (let point = 0; point < pointCount; ++point) {
			if (pointTriangle[point] >= 0 && pointDistance[point] > farthestDistance) {
				farthestDistance = pointDistance[point];
				farthestPoint = point;
			}
		}
		if (farthestPoint < 0) {
			break;
		}

		// 보이는 면 모으기.
		while (visibleMark.length < state.triangleAlive.length) {
			visibleMark.push(false);
		}
		const visibleList = [pointTriangle[farthestPoint]];
		visibleMark[visibleList[0]] = true;
		for (let cursor = 0; cursor < visibleList.length; ++cursor) {
			for (let side = 0; side < 3; ++side) {
				const neighbor = state.triangleNeighbors[visibleList[cursor] * 3 + side];
				if (!visibleMark[neighbor] && computePlaneDistance(state, points, neighbor, farthestPoint) > 0.1 * outsideTolerance) {
					visibleMark[neighbor] = true;
					visibleList.push(neighbor);
				}
			}
		}

		// 지평선 모서리. (시작점마다 하나여야 고리다)
		const horizonList = [];
		let isSimple = true;
		for (let cursor = 0; cursor < visibleList.length; ++cursor) {
			const triangle = visibleList[cursor];
			for (let side = 0; side < 3; ++side) {
				const neighbor = state.triangleNeighbors[triangle * 3 + side];
				if (visibleMark[neighbor]) {
					continue;
				}
				const startVertex = state.triangleVertices[triangle * 3 + side];
				const endVertex = state.triangleVertices[triangle * 3 + (side + 1) % 3];
				if (horizonStart[startVertex] >= 0) {
					isSimple = false;
				}
				horizonStart[startVertex] = System.Math.floor(horizonList.length / 3);
				horizonList.push(startVertex);
				horizonList.push(endVertex);
				horizonList.push(neighbor);
			}
		}
		const horizonCount = System.Math.floor(horizonList.length / 3);
		for (let index = 0; index < horizonCount; ++index) {
			if (horizonStart[horizonList[index * 3 + 1]] < 0) {
				isSimple = false;
			}
		}
		if (!isSimple || horizonCount < 3) {
			// 수의 끝자리 탓에 고리가 깨졌으면 그 점을 버린다.
			for (let index = 0; index < horizonCount; ++index) {
				horizonStart[horizonList[index * 3]] = -1;
			}
			for (let cursor = 0; cursor < visibleList.length; ++cursor) {
				visibleMark[visibleList[cursor]] = false;
			}
			isUsed[farthestPoint] = 1;
			pointTriangle[farthestPoint] = -1;
			continue;
		}

		// 새 면.
		const firstTriangle = state.triangleAlive.length;
		for (let index = 0; index < horizonCount; ++index) {
			addTriangle(state, points, horizonList[index * 3], horizonList[index * 3 + 1], farthestPoint);
		}
		for (let index = 0; index < horizonCount; ++index) {
			const triangle = firstTriangle + index;
			const startVertex = horizonList[index * 3];
			const endVertex = horizonList[index * 3 + 1];
			const neighbor = horizonList[index * 3 + 2];
			const nextTriangle = firstTriangle + horizonStart[endVertex];
			state.triangleNeighbors[triangle * 3] = neighbor;
			state.triangleNeighbors[triangle * 3 + 1] = nextTriangle;
			state.triangleNeighbors[nextTriangle * 3 + 2] = triangle;
			for (let side = 0; side < 3; ++side) {
				if (state.triangleVertices[neighbor * 3 + side] === endVertex && state.triangleVertices[neighbor * 3 + (side + 1) % 3] === startVertex) {
					state.triangleNeighbors[neighbor * 3 + side] = triangle;
				}
			}
		}
		for (let index = 0; index < horizonCount; ++index) {
			horizonStart[horizonList[index * 3]] = -1;
		}
		for (let cursor = 0; cursor < visibleList.length; ++cursor) {
			visibleMark[visibleList[cursor]] = false;
			state.triangleAlive[visibleList[cursor]] = false;
		}
		isUsed[farthestPoint] = 1;
		pointTriangle[farthestPoint] = -1;
		vertexCount += 1;
		for (let point = 0; point < pointCount; ++point) {
			if (pointTriangle[point] >= 0 && !state.triangleAlive[pointTriangle[point]]) {
				assignPoint(state, points, point, firstTriangle, state.triangleAlive.length, outsideTolerance, isUsed, pointTriangle, pointDistance);
			}
		}
	}
	return mergeTriangles(state, points, coplanarTolerance);
}

//==============================================================================
// 점을 [firstTriangle, endTriangle) 가운데 가장 멀리 바깥인 면에 맡기기. (안이면 맡기지 않는다)
//==============================================================================
/**
 * @param { HullBuildState } state
 * @param { Float64Array } points
 * @param { number } point
 * @param { number } firstTriangle
 * @param { number } endTriangle
 * @param { number } tolerance
 * @param { Uint8Array } isUsed
 * @param { Int32Array } pointTriangle
 * @param { Float64Array } pointDistance
 */
function assignPoint(state, points, point, firstTriangle, endTriangle, tolerance, isUsed, pointTriangle, pointDistance) {
	pointTriangle[point] = -1;
	pointDistance[point] = 0;
	if (isUsed[point] !== 0) {
		return;
	}
	let bestDistance = tolerance;
	for (let triangle = firstTriangle; triangle < endTriangle; ++triangle) {
		const distance = computePlaneDistance(state, points, triangle, point);
		if (distance > bestDistance) {
			bestDistance = distance;
			pointTriangle[point] = triangle;
			pointDistance[point] = distance;
		}
	}
}

//==============================================================================
// 한 평면의 삼각형을 다각형 면으로 합쳐 다면체 자료로. (넓은 면부터 씨앗으로 삼는다)
//==============================================================================
/**
 * @param { HullBuildState } state
 * @param { Float64Array } points
 * @param { number } coplanarTolerance
 * @returns { HullData3D | null }
 */
function mergeTriangles(state, points, coplanarTolerance) {
	const orderList = [];
	for (let triangle = 0; triangle < state.triangleAlive.length; ++triangle) {
		if (state.triangleAlive[triangle]) {
			orderList.push(triangle);
		}
	}
	orderList.sort((first, second) => {
		if (state.triangleAreas[first] !== state.triangleAreas[second]) {
			return state.triangleAreas[first] > state.triangleAreas[second] ? -1 : 1;
		}
		return first - second;
	});
	const groupOf = new System.Int32Array(state.triangleAlive.length).fill(-1);
	const pointCount = System.Math.floor(points.length / 3);
	const nextVertex = new System.Int32Array(pointCount).fill(-1);
	const loopList = [];
	let groupCount = 0;
	for (const seed of orderList) {
		if (groupOf[seed] >= 0) {
			continue;
		}
		const memberList = [seed];
		groupOf[seed] = groupCount;
		for (let cursor = 0; cursor < memberList.length; ++cursor) {
			for (let side = 0; side < 3; ++side) {
				const neighbor = state.triangleNeighbors[memberList[cursor] * 3 + side];
				if (groupOf[neighbor] >= 0) {
					continue;
				}
				const alignment = state.triangleNormals[neighbor * 3] * state.triangleNormals[seed * 3] + state.triangleNormals[neighbor * 3 + 1] * state.triangleNormals[seed * 3 + 1] + state.triangleNormals[neighbor * 3 + 2] * state.triangleNormals[seed * 3 + 2];
				if (alignment < 0.99) {
					continue;
				}
				let isCoplanar = true;
				for (let corner = 0; corner < 3; ++corner) {
					const distance = computePlaneDistance(state, points, seed, state.triangleVertices[neighbor * 3 + corner]);
					if (System.Math.abs(distance) > coplanarTolerance) {
						isCoplanar = false;
					}
				}
				if (isCoplanar) {
					groupOf[neighbor] = groupCount;
					memberList.push(neighbor);
				}
			}
		}

		// 무리의 바깥 고리.
		const boundaryList = [];
		let isSimple = true;
		for (const triangle of memberList) {
			for (let side = 0; side < 3; ++side) {
				if (groupOf[state.triangleNeighbors[triangle * 3 + side]] === groupCount) {
					continue;
				}
				const startVertex = state.triangleVertices[triangle * 3 + side];
				if (nextVertex[startVertex] >= 0) {
					isSimple = false;
				}
				nextVertex[startVertex] = state.triangleVertices[triangle * 3 + (side + 1) % 3];
				boundaryList.push(startVertex);
			}
		}
		const loop = [];
		if (isSimple) {
			let startVertex = boundaryList[0];
			for (const vertex of boundaryList) {
				startVertex = System.Math.min(startVertex, vertex);
			}
			let vertex = startVertex;
			while (loop.length < boundaryList.length && vertex >= 0) {
				loop.push(vertex);
				vertex = nextVertex[vertex];
			}
			isSimple = vertex === startVertex && loop.length === boundaryList.length;
		}
		for (const vertex of boundaryList) {
			nextVertex[vertex] = -1;
		}
		if (isSimple) {
			loopList.push(loop);
			groupCount += 1;
		}
		else {
			// 고리가 하나로 이어지지 않으면 씨앗만 한 면으로 두고 나머지는 저마다 다시 본다.
			for (const triangle of memberList) {
				groupOf[triangle] = -1;
			}
			groupOf[seed] = groupCount;
			loopList.push([state.triangleVertices[seed * 3], state.triangleVertices[seed * 3 + 1], state.triangleVertices[seed * 3 + 2]]);
			groupCount += 1;
		}
	}

	// 면 둘에만 걸친 꼭짓점을 뺀다.
	const useCount = new System.Int32Array(pointCount);
	for (const loop of loopList) {
		for (const vertex of loop) {
			useCount[vertex] += 1;
		}
	}
	const newIndex = new System.Int32Array(pointCount).fill(-1);
	const vertexList = [];
	let vertexCount = 0;
	for (let point = 0; point < pointCount; ++point) {
		if (useCount[point] >= 3) {
			newIndex[point] = vertexCount;
			vertexCount += 1;
			vertexList.push(points[point * 3]);
			vertexList.push(points[point * 3 + 1]);
			vertexList.push(points[point * 3 + 2]);
		}
	}
	const faceStartList = [0];
	const faceVertexList = [];
	for (const loop of loopList) {
		const loopStart = faceVertexList.length;
		for (const vertex of loop) {
			if (newIndex[vertex] >= 0) {
				faceVertexList.push(newIndex[vertex]);
			}
		}
		if (faceVertexList.length - loopStart < 3) {
			faceVertexList.length = loopStart;
			continue;
		}
		faceStartList.push(faceVertexList.length);
	}
	if (vertexCount < 4 || faceStartList.length < 5) {
		return null;
	}
	return createHullData(vertexList, faceStartList, faceVertexList);
}

//==============================================================================
// 다면체의 부피, 무게 중심, 관성. ([부피, 중심 xyz, 중심에 대한 xx yy zz xy xz yz], 밀도 1)
//==============================================================================
/**
 * @param { HullData3D } hull
 * @returns { number[] }
 */
export function computeHullMass(hull) {
	const vertices = hull.vertices;
	const originX = vertices[0];
	const originY = vertices[1];
	const originZ = vertices[2];
	let volume = 0;
	let centerX = 0;
	let centerY = 0;
	let centerZ = 0;
	let squareX = 0;
	let squareY = 0;
	let squareZ = 0;
	let productXY = 0;
	let productXZ = 0;
	let productYZ = 0;
	for (let faceIndex = 0; faceIndex < hull.faceCount; ++faceIndex) {
		const start = hull.faceStarts[faceIndex];
		const end = hull.faceStarts[faceIndex + 1];
		const first = hull.faceVertices[start] * 3;
		const aX = vertices[first] - originX;
		const aY = vertices[first + 1] - originY;
		const aZ = vertices[first + 2] - originZ;
		for (let index = start + 1; index + 1 < end; ++index) {
			const second = hull.faceVertices[index] * 3;
			const third = hull.faceVertices[index + 1] * 3;
			const bX = vertices[second] - originX;
			const bY = vertices[second + 1] - originY;
			const bZ = vertices[second + 2] - originZ;
			const cX = vertices[third] - originX;
			const cY = vertices[third + 1] - originY;
			const cZ = vertices[third + 2] - originZ;
			const determinant = aX * (bY * cZ - bZ * cY) + aY * (bZ * cX - bX * cZ) + aZ * (bX * cY - bY * cX);
			volume += determinant;
			centerX += determinant * (aX + bX + cX);
			centerY += determinant * (aY + bY + cY);
			centerZ += determinant * (aZ + bZ + cZ);
			squareX += determinant * (aX * aX + bX * bX + cX * cX + aX * bX + bX * cX + cX * aX);
			squareY += determinant * (aY * aY + bY * bY + cY * cY + aY * bY + bY * cY + cY * aY);
			squareZ += determinant * (aZ * aZ + bZ * bZ + cZ * cZ + aZ * bZ + bZ * cZ + cZ * aZ);
			productXY += determinant * (2 * (aX * aY + bX * bY + cX * cY) + aX * bY + aY * bX + bX * cY + bY * cX + cX * aY + cY * aX);
			productXZ += determinant * (2 * (aX * aZ + bX * bZ + cX * cZ) + aX * bZ + aZ * bX + bX * cZ + bZ * cX + cX * aZ + cZ * aX);
			productYZ += determinant * (2 * (aY * aZ + bY * bZ + cY * cZ) + aY * bZ + aZ * bY + bY * cZ + bZ * cY + cY * aZ + cZ * aY);
		}
	}
	volume = volume / 6;
	if (!(volume > 0)) {
		return [0, originX, originY, originZ, 0, 0, 0, 0, 0, 0];
	}
	centerX = centerX / (24 * volume);
	centerY = centerY / (24 * volume);
	centerZ = centerZ / (24 * volume);
	// 원점 기준 적분을 무게 중심 기준으로. (평행축)
	const integralXX = squareX / 60 - volume * centerX * centerX;
	const integralYY = squareY / 60 - volume * centerY * centerY;
	const integralZZ = squareZ / 60 - volume * centerZ * centerZ;
	const integralXY = productXY / 120 - volume * centerX * centerY;
	const integralXZ = productXZ / 120 - volume * centerX * centerZ;
	const integralYZ = productYZ / 120 - volume * centerY * centerZ;
	return [volume, centerX + originX, centerY + originY, centerZ + originZ, integralYY + integralZZ, integralXX + integralZZ, integralXX + integralYY, -integralXY, -integralXZ, -integralYZ];
}
