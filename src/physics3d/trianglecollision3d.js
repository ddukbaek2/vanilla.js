//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { ShapeType3D, TRIANGLE_EDGE_BOUNDARY, TRIANGLE_EDGE_CONVEX, TRIANGLE_EDGE_FLAT, TriangleMeshData3D, HeightFieldData3D, isHeightFieldHole, classifyTriangleEdge } from "./geometry3d.js";
import { computeDistance, computeTriangleBarycentric } from "./distance3d.js";
import { WorldShape3D, CollisionWork3D, CONTACT_POINT_STRIDE, clipPolygon, clipPolygonToFace, findIncidentFace, loadFacePolygon, projectMinimum, pushContactPoint, pushEdgeContact, pushPolygonContacts, reduceContactPoints, writeHullEdge } from "./narrowphase3d.js";


//==============================================================================
// 삼각형과 볼록 모양의 부딪힘. (메시와 높이판, 안에서 쓴다, 공개 API 아님)
// - 삼각형마다 볼록 모양과 맞대고, 법선이 비슷한 것끼리 매니폴드 하나로 모은다.
// - 안쪽 모서리에 걸리지 않게: 접점 법선은 그 삼각형의 가우스 지도(면 법선, 볼록한 모서리의 두 면 법선 사이, 가장자리의 바깥쪽) 안에 있어야 한다.
//   평평하거나 오목한 모서리로 기운 법선은 이웃 삼각형이 맡을 몫이라 버리고 면 법선으로 본다.
// - 앞면 쪽에 중심이 있는 모양만 막는다.
// - 러스트 vanilla-engine 의 physics3d::trianglecollision3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 닿음 하나가 가지는 매니폴드의 한도.
export const MAXIMUM_MANIFOLDS = 8;
// 무리 하나에 모으는 접점의 한도. (차면 넷으로 줄이고 이어서 모은다)
const MAXIMUM_CLUSTER_POINTS = 64;
// 같은 무리로 모으는 법선 기울기의 코사인. (약 2.5 도)
const CLUSTER_ALIGNMENT = 0.999;
// 면 법선과 같다고 보는 기울기의 코사인.
const FACE_ALIGNMENT = 0.9995;
// 법선이 모서리 쪽으로 기울었다고 보는 문턱.
const TILT_TOLERANCE = 0.0001;
// 삼각형마다 접점 번호에 곱하는 수.
const TRIANGLE_IDENTIFIER_SCALE = 2048;


//==============================================================================
// 월드로 옮긴 삼각형 하나.
//==============================================================================
export class TriangleWork3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.vertices = new System.Float64Array(9);
		this.normalX = 0;
		this.normalY = 1;
		this.normalZ = 0;
		this.planeOffset = 0;
		this.outwards = new System.Float64Array(9); // 변마다 면 위의 바깥 방향. (단위)
		this.edgeKinds = new System.Int32Array(3);
		this.neighborNormals = new System.Float64Array(9); // 변 건너 이웃의 법선.
		this.barycentric = new System.Float64Array(3);
		this.identifier = 0; // 삼각형 번호.
		this.scratch = new System.Float64Array(9);
		this.scratchNeighbor = new System.Float64Array(9);
		this.scratchNormal = new System.Float64Array(3);
		// 모은 매니폴드.
		this.clusterCount = 0;
		this.clusterNormals = new System.Float64Array(MAXIMUM_MANIFOLDS * 3);
		this.clusterPointCounts = new System.Int32Array(MAXIMUM_MANIFOLDS);
		this.clusterPoints = new System.Float64Array(MAXIMUM_MANIFOLDS * MAXIMUM_CLUSTER_POINTS * CONTACT_POINT_STRIDE);
		// 찾은 삼각형 번호.
		this.triangleList = [];
		this.stack = [];
	}
}

//==============================================================================
// 메시의 삼각형을 월드로 옮기기.
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { TriangleMeshData3D } mesh
 * @param { number } index 나무 잎 차례의 번호.
 * @param { number } positionX
 * @param { number } positionY
 * @param { number } positionZ
 * @param { Float64Array } matrix
 */
export function loadMeshTriangle(triangle, mesh, index, positionX, positionY, positionZ, matrix) {
	for (let corner = 0; corner < 3; ++corner) {
		const vertex = mesh.triangleVertices[index * 3 + corner] * 3;
		const x = mesh.vertices[vertex];
		const y = mesh.vertices[vertex + 1];
		const z = mesh.vertices[vertex + 2];
		triangle.vertices[corner * 3] = matrix[0] * x + matrix[1] * y + matrix[2] * z + positionX;
		triangle.vertices[corner * 3 + 1] = matrix[3] * x + matrix[4] * y + matrix[5] * z + positionY;
		triangle.vertices[corner * 3 + 2] = matrix[6] * x + matrix[7] * y + matrix[8] * z + positionZ;
		triangle.edgeKinds[corner] = mesh.edgeKinds[index * 3 + corner];
		const neighborX = mesh.neighborNormals[index * 9 + corner * 3];
		const neighborY = mesh.neighborNormals[index * 9 + corner * 3 + 1];
		const neighborZ = mesh.neighborNormals[index * 9 + corner * 3 + 2];
		triangle.neighborNormals[corner * 3] = matrix[0] * neighborX + matrix[1] * neighborY + matrix[2] * neighborZ;
		triangle.neighborNormals[corner * 3 + 1] = matrix[3] * neighborX + matrix[4] * neighborY + matrix[5] * neighborZ;
		triangle.neighborNormals[corner * 3 + 2] = matrix[6] * neighborX + matrix[7] * neighborY + matrix[8] * neighborZ;
	}
	const normalX = mesh.normals[index * 3];
	const normalY = mesh.normals[index * 3 + 1];
	const normalZ = mesh.normals[index * 3 + 2];
	triangle.normalX = matrix[0] * normalX + matrix[1] * normalY + matrix[2] * normalZ;
	triangle.normalY = matrix[3] * normalX + matrix[4] * normalY + matrix[5] * normalZ;
	triangle.normalZ = matrix[6] * normalX + matrix[7] * normalY + matrix[8] * normalZ;
	triangle.identifier = index;
	finishTriangle(triangle);
}

//==============================================================================
// 높이판 점의 몸 기준 자리 쓰기.
//==============================================================================
/**
 * @param { HeightFieldData3D } field
 * @param { number } column
 * @param { number } row
 * @param { Float64Array } target
 * @param { number } offset
 */
function writeHeightFieldPoint(field, column, row, target, offset) {
	target[offset] = column * field.cellWidth;
	target[offset + 1] = field.heights[row * field.columnCount + column];
	target[offset + 2] = row * field.cellDepth;
}

//==============================================================================
// 높이판 삼각형의 세 점 쓰기. (칸마다 둘, 짝수는 대각선 아래, 홀수는 위)
//==============================================================================
/**
 * @param { HeightFieldData3D } field
 * @param { number } index
 * @param { Float64Array } target
 */
export function writeHeightFieldTriangle(field, index, target) {
	const cell = System.Math.floor(index / 2);
	const cellColumnCount = field.columnCount - 1;
	const row = System.Math.floor(cell / cellColumnCount);
	const column = cell - row * cellColumnCount;
	writeHeightFieldPoint(field, column, row, target, 0);
	if (index % 2 === 0) {
		writeHeightFieldPoint(field, column, row + 1, target, 3);
		writeHeightFieldPoint(field, column + 1, row + 1, target, 6);
	}
	else {
		writeHeightFieldPoint(field, column + 1, row + 1, target, 3);
		writeHeightFieldPoint(field, column + 1, row, target, 6);
	}
}

//==============================================================================
// 높이판 삼각형의 변 건너 이웃 번호. (없으면 -1)
//==============================================================================
/**
 * @param { HeightFieldData3D } field
 * @param { number } index
 * @param { number } side
 * @returns { number }
 */
function findHeightFieldNeighbor(field, index, side) {
	const cell = System.Math.floor(index / 2);
	const cellColumnCount = field.columnCount - 1;
	const cellRowCount = field.rowCount - 1;
	const row = System.Math.floor(cell / cellColumnCount);
	const column = cell - row * cellColumnCount;
	if (index % 2 === 0) {
		if (side === 0) {
			return column > 0 ? index - 1 : -1;
		}
		if (side === 1) {
			return row + 1 < cellRowCount ? index + cellColumnCount * 2 + 1 : -1;
		}
		return index + 1;
	}
	if (side === 0) {
		return index - 1;
	}
	if (side === 1) {
		return column + 1 < cellColumnCount ? index + 1 : -1;
	}
	return row > 0 ? index - cellColumnCount * 2 - 1 : -1;
}

//==============================================================================
// 높이판의 삼각형을 월드로 옮기기. (이웃의 법선은 그 자리에서 셈한다)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { HeightFieldData3D } field
 * @param { number } index
 * @param { number } positionX
 * @param { number } positionY
 * @param { number } positionZ
 * @param { Float64Array } matrix
 */
export function loadHeightFieldTriangle(triangle, field, index, positionX, positionY, positionZ, matrix) {
	const local = triangle.scratch;
	const normal = triangle.scratchNormal;
	writeHeightFieldTriangle(field, index, local);
	writeTriangleNormal(local, normal);
	const normalX = normal[0];
	const normalY = normal[1];
	const normalZ = normal[2];
	for (let corner = 0; corner < 3; ++corner) {
		const x = local[corner * 3];
		const y = local[corner * 3 + 1];
		const z = local[corner * 3 + 2];
		triangle.vertices[corner * 3] = matrix[0] * x + matrix[1] * y + matrix[2] * z + positionX;
		triangle.vertices[corner * 3 + 1] = matrix[3] * x + matrix[4] * y + matrix[5] * z + positionY;
		triangle.vertices[corner * 3 + 2] = matrix[6] * x + matrix[7] * y + matrix[8] * z + positionZ;
	}
	const neighborVertices = triangle.scratchNeighbor;
	for (let side = 0; side < 3; ++side) {
		const neighbor = findHeightFieldNeighbor(field, index, side);
		if (neighbor < 0 || isHeightFieldHole(field, System.Math.floor(neighbor / 2))) {
			triangle.edgeKinds[side] = TRIANGLE_EDGE_BOUNDARY;
			continue;
		}
		writeHeightFieldTriangle(field, neighbor, neighborVertices);
		writeTriangleNormal(neighborVertices, normal);
		// 변의 점에서 이웃 삼각형의 가운데까지로 볼록과 오목을 가른다.
		const offsetX = (neighborVertices[0] + neighborVertices[3] + neighborVertices[6]) / 3 - local[side * 3];
		const offsetY = (neighborVertices[1] + neighborVertices[4] + neighborVertices[7]) / 3 - local[side * 3 + 1];
		const offsetZ = (neighborVertices[2] + neighborVertices[5] + neighborVertices[8]) / 3 - local[side * 3 + 2];
		triangle.edgeKinds[side] = classifyTriangleEdge(normalX, normalY, normalZ, normal[0], normal[1], normal[2], offsetX, offsetY, offsetZ);
		triangle.neighborNormals[side * 3] = matrix[0] * normal[0] + matrix[1] * normal[1] + matrix[2] * normal[2];
		triangle.neighborNormals[side * 3 + 1] = matrix[3] * normal[0] + matrix[4] * normal[1] + matrix[5] * normal[2];
		triangle.neighborNormals[side * 3 + 2] = matrix[6] * normal[0] + matrix[7] * normal[1] + matrix[8] * normal[2];
	}
	triangle.normalX = matrix[0] * normalX + matrix[1] * normalY + matrix[2] * normalZ;
	triangle.normalY = matrix[3] * normalX + matrix[4] * normalY + matrix[5] * normalZ;
	triangle.normalZ = matrix[6] * normalX + matrix[7] * normalY + matrix[8] * normalZ;
	triangle.identifier = index;
	finishTriangle(triangle);
}

//==============================================================================
// 세 점의 단위 법선 쓰기.
//==============================================================================
/**
 * @param { Float64Array } vertices
 * @param { Float64Array } target
 */
export function writeTriangleNormal(vertices, target) {
	const edge1X = vertices[3] - vertices[0];
	const edge1Y = vertices[4] - vertices[1];
	const edge1Z = vertices[5] - vertices[2];
	const edge2X = vertices[6] - vertices[0];
	const edge2Y = vertices[7] - vertices[1];
	const edge2Z = vertices[8] - vertices[2];
	const normalX = edge1Y * edge2Z - edge1Z * edge2Y;
	const normalY = edge1Z * edge2X - edge1X * edge2Z;
	const normalZ = edge1X * edge2Y - edge1Y * edge2X;
	const length = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
	const scale = length > 0 ? 1 / length : 0;
	target[0] = normalX * scale;
	target[1] = normalY * scale;
	target[2] = normalZ * scale;
}

//==============================================================================
// 월드 점과 법선이 채워진 삼각형의 평면과 변의 바깥 방향 셈하기.
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 */
function finishTriangle(triangle) {
	const vertices = triangle.vertices;
	triangle.planeOffset = triangle.normalX * vertices[0] + triangle.normalY * vertices[1] + triangle.normalZ * vertices[2];
	for (let side = 0; side < 3; ++side) {
		const next = (side + 1) % 3;
		const edgeX = vertices[next * 3] - vertices[side * 3];
		const edgeY = vertices[next * 3 + 1] - vertices[side * 3 + 1];
		const edgeZ = vertices[next * 3 + 2] - vertices[side * 3 + 2];
		const outwardX = edgeY * triangle.normalZ - edgeZ * triangle.normalY;
		const outwardY = edgeZ * triangle.normalX - edgeX * triangle.normalZ;
		const outwardZ = edgeX * triangle.normalY - edgeY * triangle.normalX;
		const length = System.Math.sqrt(outwardX * outwardX + outwardY * outwardY + outwardZ * outwardZ);
		const scale = length > 0 ? 1 / length : 0;
		triangle.outwards[side * 3] = outwardX * scale;
		triangle.outwards[side * 3 + 1] = outwardY * scale;
		triangle.outwards[side * 3 + 2] = outwardZ * scale;
	}
}

//==============================================================================
// 삼각형 뒤집기. (두 쪽 다 막는 메시에서 뒤쪽에 있는 모양과 만날 때)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 */
function flipTriangle(triangle) {
	for (let axis = 0; axis < 3; ++axis) {
		const swapped = triangle.vertices[3 + axis];
		triangle.vertices[3 + axis] = triangle.vertices[6 + axis];
		triangle.vertices[6 + axis] = swapped;
		// 변 0 과 2 가 바뀐다. (점 0 1 2 -> 0 2 1)
		const swappedNormal = triangle.neighborNormals[axis];
		triangle.neighborNormals[axis] = -triangle.neighborNormals[6 + axis];
		triangle.neighborNormals[6 + axis] = -swappedNormal;
		triangle.neighborNormals[3 + axis] = -triangle.neighborNormals[3 + axis];
	}
	const firstKind = flipEdgeKind(triangle, 2);
	const secondKind = flipEdgeKind(triangle, 1);
	const thirdKind = flipEdgeKind(triangle, 0);
	triangle.normalX = -triangle.normalX;
	triangle.normalY = -triangle.normalY;
	triangle.normalZ = -triangle.normalZ;
	triangle.edgeKinds[0] = firstKind;
	triangle.edgeKinds[1] = secondKind;
	triangle.edgeKinds[2] = thirdKind;
	finishTriangle(triangle);
}

//==============================================================================
// 뒤에서 본 변의 종류. (볼록과 오목이 바뀐다, 평평한 것은 그대로)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle 이웃 법선만 먼저 뒤집힌 삼각형.
 * @param { number } side 뒤집기 앞의 변.
 * @returns { number }
 */
function flipEdgeKind(triangle, side) {
	const kind = triangle.edgeKinds[side];
	if (kind === TRIANGLE_EDGE_BOUNDARY) {
		return TRIANGLE_EDGE_BOUNDARY;
	}
	if (kind === TRIANGLE_EDGE_CONVEX) {
		return TRIANGLE_EDGE_FLAT;
	}
	// 평평한 것과 오목한 것은 이웃 법선이 나란한지로 가른다.
	const slot = (2 - side) * 3;
	const alignment = -(triangle.neighborNormals[slot] * triangle.normalX + triangle.neighborNormals[slot + 1] * triangle.normalY + triangle.neighborNormals[slot + 2] * triangle.normalZ);
	return alignment > 0.999998 ? TRIANGLE_EDGE_FLAT : TRIANGLE_EDGE_CONVEX;
}

//==============================================================================
// 면 법선에서 기운 접점 법선이 이 삼각형의 몫인지. (삼각형에서 모양으로 가는 단위 법선, 면 법선과 거의 같으면 면으로 다루라고 거짓)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @returns { boolean }
 */
export function isTriangleNormalAllowed(triangle, normalX, normalY, normalZ) {
	const alignment = normalX * triangle.normalX + normalY * triangle.normalY + normalZ * triangle.normalZ;
	if (alignment > FACE_ALIGNMENT) {
		return false;
	}
	const vertices = triangle.vertices;
	const outwards = triangle.outwards;
	// 법선이 면 위로 기운 방향에서 가장 먼 꼭짓점과, 그 꼭짓점의 두 변.
	const tiltX = normalX - alignment * triangle.normalX;
	const tiltY = normalY - alignment * triangle.normalY;
	const tiltZ = normalZ - alignment * triangle.normalZ;
	let corner = 0;
	let bestValue = -System.Number.MAX_VALUE;
	for (let index = 0; index < 3; ++index) {
		const value = tiltX * vertices[index * 3] + tiltY * vertices[index * 3 + 1] + tiltZ * vertices[index * 3 + 2];
		if (value > bestValue) {
			bestValue = value;
			corner = index;
		}
	}
	const side1 = corner;
	const side2 = (corner + 2) % 3;
	// tilt 를 두 변의 바깥 방향으로 나눈 몫.
	const cosine = outwards[side1 * 3] * outwards[side2 * 3] + outwards[side1 * 3 + 1] * outwards[side2 * 3 + 1] + outwards[side1 * 3 + 2] * outwards[side2 * 3 + 2];
	const along1 = tiltX * outwards[side1 * 3] + tiltY * outwards[side1 * 3 + 1] + tiltZ * outwards[side1 * 3 + 2];
	const along2 = tiltX * outwards[side2 * 3] + tiltY * outwards[side2 * 3 + 1] + tiltZ * outwards[side2 * 3 + 2];
	const determinant = 1 - cosine * cosine;
	if (!(determinant > 0)) {
		return false;
	}
	const weight1 = (along1 - cosine * along2) / determinant;
	const weight2 = (along2 - cosine * along1) / determinant;
	if (weight1 > TILT_TOLERANCE && !isTiltAllowed(triangle, side1, normalX, normalY, normalZ)) {
		return false;
	}
	if (weight2 > TILT_TOLERANCE && !isTiltAllowed(triangle, side2, normalX, normalY, normalZ)) {
		return false;
	}
	return true;
}

//==============================================================================
// 법선이 그 변 쪽으로 기울어도 되는지. (가장자리면 되고, 볼록하면 이웃 법선을 넘지 않을 때만)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { number } side
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @returns { boolean }
 */
function isTiltAllowed(triangle, side, normalX, normalY, normalZ) {
	const kind = triangle.edgeKinds[side];
	if (kind === TRIANGLE_EDGE_BOUNDARY) {
		return normalX * triangle.normalX + normalY * triangle.normalY + normalZ * triangle.normalZ > -0.01;
	}
	if (kind === TRIANGLE_EDGE_FLAT) {
		return false;
	}
	// 이웃 면 위에서 이 변의 바깥 방향. (이웃은 변을 거꾸로 돈다)
	const next = (side + 1) % 3;
	const edgeX = triangle.vertices[side * 3] - triangle.vertices[next * 3];
	const edgeY = triangle.vertices[side * 3 + 1] - triangle.vertices[next * 3 + 1];
	const edgeZ = triangle.vertices[side * 3 + 2] - triangle.vertices[next * 3 + 2];
	const neighborX = triangle.neighborNormals[side * 3];
	const neighborY = triangle.neighborNormals[side * 3 + 1];
	const neighborZ = triangle.neighborNormals[side * 3 + 2];
	const outwardX = edgeY * neighborZ - edgeZ * neighborY;
	const outwardY = edgeZ * neighborX - edgeX * neighborZ;
	const outwardZ = edgeX * neighborY - edgeY * neighborX;
	const length = System.Math.sqrt(outwardX * outwardX + outwardY * outwardY + outwardZ * outwardZ);
	return normalX * outwardX + normalY * outwardY + normalZ * outwardZ >= -0.001 * length;
}

//==============================================================================
// 월드로 옮긴 삼각형과 볼록 모양의 접점 짓기. (답은 work 의 법선과 접점들)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { boolean } isDoubleSided
 * @param { WorldShape3D } shape
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
export function collideTriangle(triangle, isDoubleSided, shape, speculativeDistance, linearSlop, work) {
	work.pointCount = 0;
	const height = triangle.normalX * shape.centerX + triangle.normalY * shape.centerY + triangle.normalZ * shape.centerZ - triangle.planeOffset;
	if (height < 0) {
		if (!isDoubleSided) {
			return;
		}
		flipTriangle(triangle);
	}
	if (shape.type === ShapeType3D.sphere) {
		collideTriangleAndSphere(triangle, shape, speculativeDistance, work);
		return;
	}
	if (shape.type === ShapeType3D.capsule) {
		collideTriangleAndCapsule(triangle, shape, speculativeDistance, linearSlop, work);
		return;
	}
	collideTriangleAndHull(triangle, shape, speculativeDistance, linearSlop, work);
}

//==============================================================================
// 삼각형과 공.
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { WorldShape3D } shape
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 */
function collideTriangleAndSphere(triangle, shape, speculativeDistance, work) {
	const vertices = triangle.vertices;
	const centerX = shape.vertices[0];
	const centerY = shape.vertices[1];
	const centerZ = shape.vertices[2];
	const radius = shape.radius;
	const planeDistance = triangle.normalX * centerX + triangle.normalY * centerY + triangle.normalZ * centerZ - triangle.planeOffset;
	if (planeDistance > radius + speculativeDistance) {
		return;
	}
	const weights = triangle.barycentric;
	computeTriangleBarycentric(vertices[0] - centerX, vertices[1] - centerY, vertices[2] - centerZ, vertices[3] - centerX, vertices[4] - centerY, vertices[5] - centerZ, vertices[6] - centerX, vertices[7] - centerY, vertices[8] - centerZ, weights);
	const closestX = weights[0] * vertices[0] + weights[1] * vertices[3] + weights[2] * vertices[6];
	const closestY = weights[0] * vertices[1] + weights[1] * vertices[4] + weights[2] * vertices[7];
	const closestZ = weights[0] * vertices[2] + weights[1] * vertices[5] + weights[2] * vertices[8];
	const deltaX = centerX - closestX;
	const deltaY = centerY - closestY;
	const deltaZ = centerZ - closestZ;
	const distance = System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);
	if (distance > radius + speculativeDistance) {
		return;
	}
	let normalX = triangle.normalX;
	let normalY = triangle.normalY;
	let normalZ = triangle.normalZ;
	let separation = planeDistance - radius;
	// 모서리나 꼭짓점이 가장 가까우면 그쪽으로 기운 법선이다.
	if (distance > 1e-9) {
		const edgeX = deltaX / distance;
		const edgeY = deltaY / distance;
		const edgeZ = deltaZ / distance;
		if (edgeX * normalX + edgeY * normalY + edgeZ * normalZ <= FACE_ALIGNMENT) {
			const isAllowed = isTriangleNormalAllowed(triangle, edgeX, edgeY, edgeZ);
			if (!isAllowed) {
				return;
			}
			normalX = edgeX;
			normalY = edgeY;
			normalZ = edgeZ;
			separation = distance - radius;
		}
	}
	work.normalX = normalX;
	work.normalY = normalY;
	work.normalZ = normalZ;
	const offset = -(radius + 0.5 * separation);
	pushContactPoint(work, centerX + offset * normalX, centerY + offset * normalY, centerZ + offset * normalZ, separation, 0);
}

//==============================================================================
// 캡슐의 선분을 삼각형의 옆면으로 잘라 면 법선의 접점 내기. (구간이 없으면 내지 않는다)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { WorldShape3D } shape
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 * @returns { boolean }
 */
function clipCapsuleToTriangle(triangle, shape, speculativeDistance, work) {
	const vertices = triangle.vertices;
	const point1X = shape.vertices[0];
	const point1Y = shape.vertices[1];
	const point1Z = shape.vertices[2];
	const directionX = shape.vertices[3] - point1X;
	const directionY = shape.vertices[4] - point1Y;
	const directionZ = shape.vertices[5] - point1Z;
	let low = 0;
	let high = 1;
	for (let side = 0; side < 3; ++side) {
		const outwardX = triangle.outwards[side * 3];
		const outwardY = triangle.outwards[side * 3 + 1];
		const outwardZ = triangle.outwards[side * 3 + 2];
		const distance = outwardX * (point1X - vertices[side * 3]) + outwardY * (point1Y - vertices[side * 3 + 1]) + outwardZ * (point1Z - vertices[side * 3 + 2]);
		const speed = outwardX * directionX + outwardY * directionY + outwardZ * directionZ;
		if (speed > 0) {
			high = System.Math.min(high, -distance / speed);
		}
		else if (speed < 0) {
			low = System.Math.max(low, -distance / speed);
		}
		else if (distance > 0) {
			return false;
		}
		if (low > high) {
			return false;
		}
	}
	const normalX = triangle.normalX;
	const normalY = triangle.normalY;
	const normalZ = triangle.normalZ;
	work.normalX = normalX;
	work.normalY = normalY;
	work.normalZ = normalZ;
	const count = high - low > 0.000001 ? 2 : 1;
	for (let index = 0; index < count; ++index) {
		const ratio = index === 0 ? low : high;
		const pointX = point1X + ratio * directionX;
		const pointY = point1Y + ratio * directionY;
		const pointZ = point1Z + ratio * directionZ;
		const distance = normalX * pointX + normalY * pointY + normalZ * pointZ - triangle.planeOffset;
		const separation = distance - shape.radius;
		if (separation <= speculativeDistance) {
			const shift = 0.5 * separation - distance;
			pushContactPoint(work, pointX + shift * normalX, pointY + shift * normalY, pointZ + shift * normalZ, separation, 1 + index);
		}
	}
	return work.pointCount > 0;
}

//==============================================================================
// 삼각형과 캡슐.
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { WorldShape3D } shape
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
function collideTriangleAndCapsule(triangle, shape, speculativeDistance, linearSlop, work) {
	const radius = shape.radius;
	const planeDistance = projectMinimum(shape, triangle.normalX, triangle.normalY, triangle.normalZ) - triangle.planeOffset;
	if (planeDistance > radius + speculativeDistance) {
		return;
	}
	computeDistance(triangle.vertices, 3, shape.vertices, 2, 0, 0, 0, work.distance);
	const result = work.distance;
	if (result.distance > radius + speculativeDistance) {
		return;
	}
	if (result.distance > 0.01 * linearSlop) {
		const normalX = result.normalX;
		const normalY = result.normalY;
		const normalZ = result.normalZ;
		const alignment = normalX * triangle.normalX + normalY * triangle.normalY + normalZ * triangle.normalZ;
		if (alignment <= FACE_ALIGNMENT) {
			const isAllowed = isTriangleNormalAllowed(triangle, normalX, normalY, normalZ);
			if (isAllowed) {
				work.normalX = normalX;
				work.normalY = normalY;
				work.normalZ = normalZ;
				const separation = result.distance - radius;
				const offset = 0.5 * separation;
				pushContactPoint(work, result.pointAX + offset * normalX, result.pointAY + offset * normalY, result.pointAZ + offset * normalZ, separation, 0);
				return;
			}
		}
	}
	clipCapsuleToTriangle(triangle, shape, speculativeDistance, work);
}

//==============================================================================
// 삼각형과 상자, 다면체. (면 법선을 먼저, 상대의 면과 모서리는 이 삼각형의 몫일 때만)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { WorldShape3D } shape
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
function collideTriangleAndHull(triangle, shape, speculativeDistance, linearSlop, work) {
	const vertices = triangle.vertices;
	const normals = shape.normals;
	const hull = shape.hull;
	const triangleSeparation = projectMinimum(shape, triangle.normalX, triangle.normalY, triangle.normalZ) - triangle.planeOffset;
	if (triangleSeparation > speculativeDistance) {
		return;
	}
	let bestFace = 0;
	let faceSeparation = -System.Number.MAX_VALUE;
	for (let face = 0; face < hull.faceCount; ++face) {
		const normalX = normals[face * 3];
		const normalY = normals[face * 3 + 1];
		const normalZ = normals[face * 3 + 2];
		const value1 = normalX * vertices[0] + normalY * vertices[1] + normalZ * vertices[2];
		const value2 = normalX * vertices[3] + normalY * vertices[4] + normalZ * vertices[5];
		const value3 = normalX * vertices[6] + normalY * vertices[7] + normalZ * vertices[8];
		let minimum = value1 < value2 ? value1 : value2;
		if (value3 < minimum) {
			minimum = value3;
		}
		const separation = minimum - shape.offsets[face];
		if (separation > speculativeDistance) {
			return;
		}
		if (separation > faceSeparation) {
			faceSeparation = separation;
			bestFace = face;
		}
	}

	// 걸릴 수 있는 변과 상대 모서리의 짝.
	let edgeSeparation = -System.Number.MAX_VALUE;
	let bestSide = -1;
	let bestEdge = -1;
	let edgeNormalX = 0;
	let edgeNormalY = 0;
	let edgeNormalZ = 0;
	for (let side = 0; side < 3; ++side) {
		if (triangle.edgeKinds[side] === TRIANGLE_EDGE_FLAT) {
			continue;
		}
		const next = (side + 1) % 3;
		const directionX = vertices[next * 3] - vertices[side * 3];
		const directionY = vertices[next * 3 + 1] - vertices[side * 3 + 1];
		const directionZ = vertices[next * 3 + 2] - vertices[side * 3 + 2];
		for (let edge = 0; edge < hull.edgeCount; ++edge) {
			const face1 = hull.edgeFaces[edge * 2] * 3;
			const face2 = hull.edgeFaces[edge * 2 + 1] * 3;
			const side1 = normals[face1] * directionX + normals[face1 + 1] * directionY + normals[face1 + 2] * directionZ;
			const side2 = normals[face2] * directionX + normals[face2 + 1] * directionY + normals[face2 + 2] * directionZ;
			if (side1 * side2 >= 0) {
				continue;
			}
			// 상대의 두 면 법선 사이에서 이 변에 수직인 방향을 뒤집은 것. (삼각형에서 상대로)
			const weight1 = System.Math.abs(side2);
			const weight2 = System.Math.abs(side1);
			const axisX = -(weight1 * normals[face1] + weight2 * normals[face2]);
			const axisY = -(weight1 * normals[face1 + 1] + weight2 * normals[face2 + 1]);
			const axisZ = -(weight1 * normals[face1 + 2] + weight2 * normals[face2 + 2]);
			if (axisX * triangle.outwards[side * 3] + axisY * triangle.outwards[side * 3 + 1] + axisZ * triangle.outwards[side * 3 + 2] <= 0) {
				continue;
			}
			const length = System.Math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ);
			if (!(length > 0)) {
				continue;
			}
			const vertex = hull.edgeVertices[edge * 2] * 3;
			const separation = (axisX * (shape.vertices[vertex] - vertices[side * 3]) + axisY * (shape.vertices[vertex + 1] - vertices[side * 3 + 1]) + axisZ * (shape.vertices[vertex + 2] - vertices[side * 3 + 2])) / length;
			if (separation > speculativeDistance) {
				return;
			}
			if (separation > edgeSeparation) {
				edgeSeparation = separation;
				bestSide = side;
				bestEdge = edge;
				edgeNormalX = axisX / length;
				edgeNormalY = axisY / length;
				edgeNormalZ = axisZ / length;
			}
		}
	}

	const tolerance = 0.1 * linearSlop;
	const isFaceUsable = faceSeparation > triangleSeparation + tolerance && isTriangleNormalAllowed(triangle, -normals[bestFace * 3], -normals[bestFace * 3 + 1], -normals[bestFace * 3 + 2]);
	const compared = isFaceUsable ? faceSeparation : triangleSeparation;
	if (bestSide >= 0 && edgeSeparation > compared + tolerance && isTriangleNormalAllowed(triangle, edgeNormalX, edgeNormalY, edgeNormalZ)) {
		const next = (bestSide + 1) % 3;
		const lines = work.edgeLines;
		writeHullEdge(shape, bestEdge, lines, 6);
		work.normalX = edgeNormalX;
		work.normalY = edgeNormalY;
		work.normalZ = edgeNormalZ;
		pushEdgeContact(
			vertices[bestSide * 3], vertices[bestSide * 3 + 1], vertices[bestSide * 3 + 2],
			vertices[next * 3] - vertices[bestSide * 3], vertices[next * 3 + 1] - vertices[bestSide * 3 + 1], vertices[next * 3 + 2] - vertices[bestSide * 3 + 2],
			lines[6], lines[7], lines[8], lines[9], lines[10], lines[11], edgeSeparation, 0, work
		);
		return;
	}
	if (isFaceUsable) {
		for (let corner = 0; corner < 3; ++corner) {
			work.polygon[corner * 4] = vertices[corner * 3];
			work.polygon[corner * 4 + 1] = vertices[corner * 3 + 1];
			work.polygon[corner * 4 + 2] = vertices[corner * 3 + 2];
			work.polygon[corner * 4 + 3] = corner;
		}
		work.polygonCount = 3;
		clipPolygonToFace(shape, bestFace, true, speculativeDistance, work);
		return;
	}
	const incidentFace = findIncidentFace(shape, triangle.normalX, triangle.normalY, triangle.normalZ);
	loadFacePolygon(shape, incidentFace, work);
	for (let side = 0; side < 3; ++side) {
		clipPolygon(work, vertices[side * 3], vertices[side * 3 + 1], vertices[side * 3 + 2], triangle.outwards[side * 3], triangle.outwards[side * 3 + 1], triangle.outwards[side * 3 + 2], side);
	}
	work.normalX = triangle.normalX;
	work.normalY = triangle.normalY;
	work.normalZ = triangle.normalZ;
	pushPolygonContacts(work, triangle.normalX, triangle.normalY, triangle.normalZ, triangle.planeOffset, false, speculativeDistance);
}

//==============================================================================
// 방금 지은 접점을 법선이 비슷한 무리에 넣기. (없으면 새 무리, 무리가 다 찼으면 가장 비슷한 무리)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
export function appendToCluster(triangle, linearSlop, work) {
	if (work.pointCount === 0) {
		return;
	}
	let cluster = -1;
	let bestAlignment = -2;
	for (let index = 0; index < triangle.clusterCount; ++index) {
		const alignment = triangle.clusterNormals[index * 3] * work.normalX + triangle.clusterNormals[index * 3 + 1] * work.normalY + triangle.clusterNormals[index * 3 + 2] * work.normalZ;
		if (alignment > bestAlignment) {
			bestAlignment = alignment;
			cluster = index;
		}
	}
	if (bestAlignment < CLUSTER_ALIGNMENT && triangle.clusterCount < MAXIMUM_MANIFOLDS) {
		cluster = triangle.clusterCount;
		triangle.clusterCount += 1;
		triangle.clusterPointCounts[cluster] = 0;
		triangle.clusterNormals[cluster * 3] = work.normalX;
		triangle.clusterNormals[cluster * 3 + 1] = work.normalY;
		triangle.clusterNormals[cluster * 3 + 2] = work.normalZ;
	}
	const clusterBase = cluster * MAXIMUM_CLUSTER_POINTS * CONTACT_POINT_STRIDE;
	for (let index = 0; index < work.pointCount; ++index) {
		if (triangle.clusterPointCounts[cluster] >= MAXIMUM_CLUSTER_POINTS) {
			compactCluster(triangle, cluster, linearSlop, work);
		}
		const target = clusterBase + triangle.clusterPointCounts[cluster] * CONTACT_POINT_STRIDE;
		const source = index * CONTACT_POINT_STRIDE;
		for (let slot = 0; slot < 4; ++slot) {
			triangle.clusterPoints[target + slot] = work.points[source + slot];
		}
		triangle.clusterPoints[target + 4] = work.points[source + 4] + triangle.identifier * TRIANGLE_IDENTIFIER_SCALE;
		triangle.clusterPointCounts[cluster] += 1;
	}
}

//==============================================================================
// 무리의 접점을 넷까지로 줄여 앞으로 모으기.
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { number } cluster
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
export function compactCluster(triangle, cluster, linearSlop, work) {
	const base = cluster * MAXIMUM_CLUSTER_POINTS * CONTACT_POINT_STRIDE;
	const count = reduceContactPoints(triangle.clusterPoints, base, triangle.clusterPointCounts[cluster], triangle.clusterNormals[cluster * 3], triangle.clusterNormals[cluster * 3 + 1], triangle.clusterNormals[cluster * 3 + 2], linearSlop, work.selected);
	for (let index = 0; index < count; ++index) {
		const source = base + work.selected[index] * CONTACT_POINT_STRIDE;
		const target = base + index * CONTACT_POINT_STRIDE;
		for (let slot = 0; slot < CONTACT_POINT_STRIDE; ++slot) {
			triangle.clusterPoints[target + slot] = triangle.clusterPoints[source + slot];
		}
	}
	triangle.clusterPointCounts[cluster] = count;
}

//==============================================================================
// 무리의 첫 접점 칸. (compactCluster 뒤 매니폴드로 옮길 때)
//==============================================================================
/**
 * @param { number } cluster
 * @returns { number }
 */
export function getClusterBase(cluster) {
	return cluster * MAXIMUM_CLUSTER_POINTS * CONTACT_POINT_STRIDE;
}

//==============================================================================
// 몸 기준 상자와 겹치는 메시 삼각형 찾기. (번호를 triangleList 에 나무 차례로 넣는다)
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { TriangleMeshData3D } mesh
 * @param { number } minX
 * @param { number } minY
 * @param { number } minZ
 * @param { number } maxX
 * @param { number } maxY
 * @param { number } maxZ
 */
export function queryMeshTriangles(triangle, mesh, minX, minY, minZ, maxX, maxY, maxZ) {
	const bounds = mesh.nodeBounds;
	const vertices = mesh.vertices;
	triangle.triangleList.length = 0;
	triangle.stack.length = 0;
	triangle.stack.push(0);
	while (triangle.stack.length > 0) {
		const node = triangle.stack.pop();
		const base = node * 6;
		if (minX > bounds[base + 3] || minY > bounds[base + 4] || minZ > bounds[base + 5] || bounds[base] > maxX || bounds[base + 1] > maxY || bounds[base + 2] > maxZ) {
			continue;
		}
		if (mesh.nodeCount[node] === 0) {
			triangle.stack.push(mesh.nodeRight[node]);
			triangle.stack.push(mesh.nodeLeft[node]);
			continue;
		}
		const start = mesh.nodeLeft[node];
		const end = start + mesh.nodeCount[node];
		for (let index = start; index < end; ++index) {
			const vertex1 = mesh.triangleVertices[index * 3] * 3;
			const vertex2 = mesh.triangleVertices[index * 3 + 1] * 3;
			const vertex3 = mesh.triangleVertices[index * 3 + 2] * 3;
			if ((vertices[vertex1] < minX && vertices[vertex2] < minX && vertices[vertex3] < minX) || (vertices[vertex1] > maxX && vertices[vertex2] > maxX && vertices[vertex3] > maxX)) {
				continue;
			}
			if ((vertices[vertex1 + 1] < minY && vertices[vertex2 + 1] < minY && vertices[vertex3 + 1] < minY) || (vertices[vertex1 + 1] > maxY && vertices[vertex2 + 1] > maxY && vertices[vertex3 + 1] > maxY)) {
				continue;
			}
			if ((vertices[vertex1 + 2] < minZ && vertices[vertex2 + 2] < minZ && vertices[vertex3 + 2] < minZ) || (vertices[vertex1 + 2] > maxZ && vertices[vertex2 + 2] > maxZ && vertices[vertex3 + 2] > maxZ)) {
				continue;
			}
			triangle.triangleList.push(index);
		}
	}
}

//==============================================================================
// 몸 기준 상자와 겹치는 높이판 삼각형 찾기.
//==============================================================================
/**
 * @param { TriangleWork3D } triangle
 * @param { HeightFieldData3D } field
 * @param { number } minX
 * @param { number } minY
 * @param { number } minZ
 * @param { number } maxX
 * @param { number } maxY
 * @param { number } maxZ
 */
export function queryHeightFieldTriangles(triangle, field, minX, minY, minZ, maxX, maxY, maxZ) {
	triangle.triangleList.length = 0;
	const width = (field.columnCount - 1) * field.cellWidth;
	const depth = (field.rowCount - 1) * field.cellDepth;
	if (maxX < 0 || maxZ < 0 || minX > width || minZ > depth || minY > field.maximumHeight || maxY < field.minimumHeight) {
		return;
	}
	const firstColumn = System.Math.floor(System.Math.max(0, minX) / field.cellWidth);
	const firstRow = System.Math.floor(System.Math.max(0, minZ) / field.cellDepth);
	const lastColumn = System.Math.min(field.columnCount - 2, System.Math.floor(System.Math.min(width, maxX) / field.cellWidth));
	const lastRow = System.Math.min(field.rowCount - 2, System.Math.floor(System.Math.min(depth, maxZ) / field.cellDepth));
	for (let row = System.Math.min(firstRow, lastRow); row <= lastRow; ++row) {
		for (let column = System.Math.min(firstColumn, lastColumn); column <= lastColumn; ++column) {
			const height00 = field.heights[row * field.columnCount + column];
			const height10 = field.heights[row * field.columnCount + column + 1];
			const height01 = field.heights[(row + 1) * field.columnCount + column];
			const height11 = field.heights[(row + 1) * field.columnCount + column + 1];
			const cell = row * (field.columnCount - 1) + column;
			if (isHeightFieldHole(field, cell)) {
				continue;
			}
			const lowShared = System.Math.min(height00, height11);
			const highShared = System.Math.max(height00, height11);
			if (System.Math.min(lowShared, height01) <= maxY && System.Math.max(highShared, height01) >= minY) {
				triangle.triangleList.push(cell * 2);
			}
			if (System.Math.min(lowShared, height10) <= maxY && System.Math.max(highShared, height10) >= minY) {
				triangle.triangleList.push(cell * 2 + 1);
			}
		}
	}
}
