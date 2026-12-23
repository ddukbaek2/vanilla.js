//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { ShapeType3D } from "./geometry3d.js";
import { HullData3D } from "./hullbuilder3d.js";
import { DistanceWork3D, computeDistance } from "./distance3d.js";


//==============================================================================
// 3D 물리의 좁은 단계. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 월드 자리로 옮긴 두 모양(WorldShape3D)에서 법선 하나와 접점들을 짓는다. 법선은 A 에서 B 로 간다.
//   공과 캡슐은 거리(GJK)로, 상자와 다면체는 분리축(면 법선, 모서리 외적)으로 고른 면에 맞은편 면을 옆면으로 잘라 접점을 얻는다. (Dirk Gregorius, GDC 2013 의 공개 강연)
// - 접점은 넷까지로 줄인다. 점마다 번호가 있어 앞 걸음의 충격을 잇는다.
// - 러스트 vanilla-engine 의 experimental::physics3d::narrowphase3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 접점 하나의 칸 수. (x, y, z, 떨어진 거리, 번호)
export const CONTACT_POINT_STRIDE = 5;
// 한 번에 모으는 접점의 한도.
export const MAXIMUM_CLIP_POINTS = 160;
// 매니폴드 하나의 접점 한도.
export const MAXIMUM_MANIFOLD_POINTS = 4;
// 면 법선과 같다고 보는 기울기의 코사인. (약 1.8 도)
const FACE_ALIGNMENT = 0.9995;
// 점 번호의 갈래. (맞은편 꼭짓점 < 256 <= 옆면에 잘린 점 < 512, 기준이 B 면 512 를 더한다, 모서리끼리는 1024)
const CLIP_IDENTIFIER = 256;
const FLIP_IDENTIFIER = 512;
const EDGE_IDENTIFIER = 1024;


//==============================================================================
// 월드로 옮긴 모양 하나. (모양마다 하나씩 들고 몸이 움직이면 고친다)
//==============================================================================
export class WorldShape3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.type = ShapeType3D.sphere;
		this.radius = 0;
		this.hull = new HullData3D(); // 몸 기준 자료. (공은 꼭짓점 하나, 캡슐은 둘)
		this.vertexCount = 0;
		this.vertices = new System.Float64Array(0);
		this.normals = new System.Float64Array(0);
		this.offsets = new System.Float64Array(0);
		this.centerX = 0;
		this.centerY = 0;
		this.centerZ = 0;
		this.localCenterX = 0;
		this.localCenterY = 0;
		this.localCenterZ = 0;
		// 상자의 반 크기. (축은 면 0, 2, 4 의 법선)
		this.halfWidth = 0;
		this.halfHeight = 0;
		this.halfDepth = 0;
	}
}

//==============================================================================
// 다면체 자료로 월드 모양 준비하기. (자리는 아직 옮기지 않는다)
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } type
 * @param { HullData3D } hull
 * @param { number } radius
 */
export function setWorldShapeHull(shape, type, hull, radius) {
	shape.type = type;
	shape.radius = radius;
	shape.hull = hull;
	shape.vertexCount = hull.vertexCount;
	shape.vertices = new System.Float64Array(hull.vertexCount * 3);
	shape.normals = new System.Float64Array(hull.faceCount * 3);
	shape.offsets = new System.Float64Array(hull.faceCount);
	let centerX = 0;
	let centerY = 0;
	let centerZ = 0;
	for (let index = 0; index < hull.vertexCount; ++index) {
		centerX += hull.vertices[index * 3];
		centerY += hull.vertices[index * 3 + 1];
		centerZ += hull.vertices[index * 3 + 2];
	}
	const scale = 1 / System.Math.max(1, hull.vertexCount);
	shape.localCenterX = centerX * scale;
	shape.localCenterY = centerY * scale;
	shape.localCenterZ = centerZ * scale;
}

//==============================================================================
// 월드 모양을 자리와 회전 행렬로 옮기기.
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } positionX
 * @param { number } positionY
 * @param { number } positionZ
 * @param { Float64Array } matrix 회전 행렬. (줄 먼저 아홉 값)
 */
export function moveWorldShape(shape, positionX, positionY, positionZ, matrix) {
	const m00 = matrix[0];
	const m01 = matrix[1];
	const m02 = matrix[2];
	const m10 = matrix[3];
	const m11 = matrix[4];
	const m12 = matrix[5];
	const m20 = matrix[6];
	const m21 = matrix[7];
	const m22 = matrix[8];
	const hull = shape.hull;
	const localVertices = hull.vertices;
	const vertices = shape.vertices;
	for (let index = 0; index < hull.vertexCount; ++index) {
		const x = localVertices[index * 3];
		const y = localVertices[index * 3 + 1];
		const z = localVertices[index * 3 + 2];
		vertices[index * 3] = m00 * x + m01 * y + m02 * z + positionX;
		vertices[index * 3 + 1] = m10 * x + m11 * y + m12 * z + positionY;
		vertices[index * 3 + 2] = m20 * x + m21 * y + m22 * z + positionZ;
	}
	const localNormals = hull.faceNormals;
	const normals = shape.normals;
	for (let index = 0; index < hull.faceCount; ++index) {
		const x = localNormals[index * 3];
		const y = localNormals[index * 3 + 1];
		const z = localNormals[index * 3 + 2];
		const normalX = m00 * x + m01 * y + m02 * z;
		const normalY = m10 * x + m11 * y + m12 * z;
		const normalZ = m20 * x + m21 * y + m22 * z;
		normals[index * 3] = normalX;
		normals[index * 3 + 1] = normalY;
		normals[index * 3 + 2] = normalZ;
		shape.offsets[index] = hull.faceOffsets[index] + normalX * positionX + normalY * positionY + normalZ * positionZ;
	}
	shape.centerX = m00 * shape.localCenterX + m01 * shape.localCenterY + m02 * shape.localCenterZ + positionX;
	shape.centerY = m10 * shape.localCenterX + m11 * shape.localCenterY + m12 * shape.localCenterZ + positionY;
	shape.centerZ = m20 * shape.localCenterX + m21 * shape.localCenterY + m22 * shape.localCenterZ + positionZ;
}


//==============================================================================
// 좁은 단계의 자리와 답.
//==============================================================================
export class CollisionWork3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.distance = new DistanceWork3D();
		// 답. (법선 하나와 접점들)
		this.normalX = 0;
		this.normalY = 0;
		this.normalZ = 0;
		this.pointCount = 0;
		this.points = new System.Float64Array(MAXIMUM_CLIP_POINTS * CONTACT_POINT_STRIDE);
		// 다각형 자르기 자리. (점마다 x, y, z, 번호)
		this.polygonCount = 0;
		this.polygon = new System.Float64Array(MAXIMUM_CLIP_POINTS * 4);
		this.clipped = new System.Float64Array(MAXIMUM_CLIP_POINTS * 4);
		// 분리축 찾기의 답.
		this.faceIndex = 0;
		this.edgeIndexA = -1;
		this.edgeIndexB = -1;
		this.axisX = 0;
		this.axisY = 0;
		this.axisZ = 0;
		// 지난번에 두 다면체를 갈라 놓은 축. (A 에서 B 로, 닿음이 걸음 사이에 들고 있다가 넣어 준다)
		this.hasSeparatingAxis = false;
		this.separatingX = 0;
		this.separatingY = 0;
		this.separatingZ = 0;
		// 지난번에 고른 기준 면. (0 없음, 1 A 의 면, 2 B 의 면, 두 몸이 거의 움직이지 않았을 때만 넣어 준다)
		this.cachedFeature = 0;
		this.cachedFace = 0;
		this.isFeatureFresh = false; // 이번에 분리축을 모두 다시 보았는지.
		this.faceSides = new System.Float64Array(MAXIMUM_CLIP_POINTS); // 면마다 법선과 모서리 방향의 내적.
		// 상자 모서리 짝의 가운데 점과 방향. (A 여섯 값, B 여섯 값)
		this.edgeLines = new System.Float64Array(12);
		// 줄이기에서 고른 점 번호.
		this.selected = new System.Int32Array(MAXIMUM_MANIFOLD_POINTS);
	}
}

//==============================================================================
// 접점 하나 더하기. (한도를 넘으면 버린다)
//==============================================================================
/**
 * @param { CollisionWork3D } work
 * @param { number } x
 * @param { number } y
 * @param { number } z
 * @param { number } separation
 * @param { number } identifier
 */
export function pushContactPoint(work, x, y, z, separation, identifier) {
	if (work.pointCount >= MAXIMUM_CLIP_POINTS) {
		return;
	}
	const base = work.pointCount * CONTACT_POINT_STRIDE;
	work.points[base] = x;
	work.points[base + 1] = y;
	work.points[base + 2] = z;
	work.points[base + 3] = separation;
	work.points[base + 4] = identifier;
	work.pointCount += 1;
}

//==============================================================================
// 두 볼록 모양의 접점 짓기. (A 의 종류 번호가 B 보다 작지 않아야 한다)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance 이보다 멀면 접점을 내지 않는다.
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
export function collideConvexShapes(shapeA, shapeB, speculativeDistance, linearSlop, work) {
	work.pointCount = 0;
	if (shapeB.type === ShapeType3D.sphere) {
		if (shapeA.type === ShapeType3D.box) {
			collideBoxAndSphere(shapeA, shapeB, speculativeDistance, work);
			return;
		}
		collideRoundShapes(shapeA, shapeB, speculativeDistance, work);
		return;
	}
	if (shapeB.type === ShapeType3D.capsule) {
		if (shapeA.type === ShapeType3D.capsule) {
			collideCapsules(shapeA, shapeB, speculativeDistance, work);
			return;
		}
		collideHullAndCapsule(shapeA, shapeB, speculativeDistance, linearSlop, work);
		return;
	}
	collideHulls(shapeA, shapeB, speculativeDistance, linearSlop, work);
}

//==============================================================================
// 거리로 푸는 모양 짝. (B 가 공, A 는 공, 캡슐, 다면체)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 */
function collideRoundShapes(shapeA, shapeB, speculativeDistance, work) {
	const radius = shapeA.radius + shapeB.radius;
	computeDistance(shapeA.vertices, shapeA.vertexCount, shapeB.vertices, shapeB.vertexCount, 0, 0, 0, work.distance);
	const result = work.distance;
	if (result.distance > radius + speculativeDistance) {
		return;
	}
	if (result.distance > 1e-9) {
		work.normalX = result.normalX;
		work.normalY = result.normalY;
		work.normalZ = result.normalZ;
		const separation = result.distance - radius;
		const offset = shapeA.radius + 0.5 * separation;
		pushContactPoint(work, result.pointAX + offset * result.normalX, result.pointAY + offset * result.normalY, result.pointAZ + offset * result.normalZ, separation, 0);
		return;
	}
	// 중심이 A 속에 들었다. (다면체면 가장 가까운 면으로, 아니면 위로 민다)
	const centerX = shapeB.vertices[0];
	const centerY = shapeB.vertices[1];
	const centerZ = shapeB.vertices[2];
	work.normalX = 0;
	work.normalY = 1;
	work.normalZ = 0;
	let deepest = 0;
	if (shapeA.hull.faceCount > 0) {
		deepest = -System.Number.MAX_VALUE;
		for (let face = 0; face < shapeA.hull.faceCount; ++face) {
			const distance = shapeA.normals[face * 3] * centerX + shapeA.normals[face * 3 + 1] * centerY + shapeA.normals[face * 3 + 2] * centerZ - shapeA.offsets[face];
			if (distance > deepest) {
				deepest = distance;
				work.normalX = shapeA.normals[face * 3];
				work.normalY = shapeA.normals[face * 3 + 1];
				work.normalZ = shapeA.normals[face * 3 + 2];
			}
		}
	}
	const separation = deepest - radius;
	const offset = 0.5 * separation - deepest + shapeA.radius;
	pushContactPoint(work, centerX + offset * work.normalX, centerY + offset * work.normalY, centerZ + offset * work.normalZ, separation, 0);
}

//==============================================================================
// 상자와 공. (상자 축으로 옮겨 가장 가까운 점을 바로 셈한다)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 */
function collideBoxAndSphere(shapeA, shapeB, speculativeDistance, work) {
	const normals = shapeA.normals;
	const sphereX = shapeB.vertices[0];
	const sphereY = shapeB.vertices[1];
	const sphereZ = shapeB.vertices[2];
	const offsetX = sphereX - shapeA.centerX;
	const offsetY = sphereY - shapeA.centerY;
	const offsetZ = sphereZ - shapeA.centerZ;
	const localX = normals[0] * offsetX + normals[1] * offsetY + normals[2] * offsetZ;
	const localY = normals[6] * offsetX + normals[7] * offsetY + normals[8] * offsetZ;
	const localZ = normals[12] * offsetX + normals[13] * offsetY + normals[14] * offsetZ;
	const clampedX = System.Math.max(-shapeA.halfWidth, System.Math.min(shapeA.halfWidth, localX));
	const clampedY = System.Math.max(-shapeA.halfHeight, System.Math.min(shapeA.halfHeight, localY));
	const clampedZ = System.Math.max(-shapeA.halfDepth, System.Math.min(shapeA.halfDepth, localZ));
	let directionX = localX - clampedX;
	let directionY = localY - clampedY;
	let directionZ = localZ - clampedZ;
	const distanceSquared = directionX * directionX + directionY * directionY + directionZ * directionZ;
	const radius = shapeB.radius;
	const maximumDistance = radius + speculativeDistance;
	if (distanceSquared > maximumDistance * maximumDistance) {
		return;
	}
	let distance = System.Math.sqrt(distanceSquared);
	if (distanceSquared > 1e-18) {
		directionX = directionX / distance;
		directionY = directionY / distance;
		directionZ = directionZ / distance;
	}
	else {
		// 중심이 상자 속이면 가장 가까운 면으로.
		const depthX = shapeA.halfWidth - System.Math.abs(localX);
		const depthY = shapeA.halfHeight - System.Math.abs(localY);
		const depthZ = shapeA.halfDepth - System.Math.abs(localZ);
		directionX = 0;
		directionY = 0;
		directionZ = 0;
		if (depthY <= depthX && depthY <= depthZ) {
			distance = -depthY;
			directionY = localY < 0 ? -1 : 1;
		}
		else if (depthX <= depthZ) {
			distance = -depthX;
			directionX = localX < 0 ? -1 : 1;
		}
		else {
			distance = -depthZ;
			directionZ = localZ < 0 ? -1 : 1;
		}
	}
	const normalX = normals[0] * directionX + normals[6] * directionY + normals[12] * directionZ;
	const normalY = normals[1] * directionX + normals[7] * directionY + normals[13] * directionZ;
	const normalZ = normals[2] * directionX + normals[8] * directionY + normals[14] * directionZ;
	work.normalX = normalX;
	work.normalY = normalY;
	work.normalZ = normalZ;
	const separation = distance - radius;
	const shift = 0.5 * separation - distance;
	pushContactPoint(work, sphereX + shift * normalX, sphereY + shift * normalY, sphereZ + shift * normalZ, separation, 0);
}

//==============================================================================
// 캡슐끼리. (가까운 두 점, 나란하면 두 점)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 */
function collideCapsules(shapeA, shapeB, speculativeDistance, work) {
	const verticesA = shapeA.vertices;
	const verticesB = shapeB.vertices;
	const radius = shapeA.radius + shapeB.radius;
	computeDistance(verticesA, 2, verticesB, 2, 0, 0, 0, work.distance);
	const result = work.distance;
	if (result.distance > radius + speculativeDistance) {
		return;
	}
	const directionAX = verticesA[3] - verticesA[0];
	const directionAY = verticesA[4] - verticesA[1];
	const directionAZ = verticesA[5] - verticesA[2];
	const directionBX = verticesB[3] - verticesB[0];
	const directionBY = verticesB[4] - verticesB[1];
	const directionBZ = verticesB[5] - verticesB[2];
	const crossX = directionAY * directionBZ - directionAZ * directionBY;
	const crossY = directionAZ * directionBX - directionAX * directionBZ;
	const crossZ = directionAX * directionBY - directionAY * directionBX;
	const crossSquared = crossX * crossX + crossY * crossY + crossZ * crossZ;
	const lengthSquaredA = directionAX * directionAX + directionAY * directionAY + directionAZ * directionAZ;
	const lengthSquaredB = directionBX * directionBX + directionBY * directionBY + directionBZ * directionBZ;
	let normalX = result.normalX;
	let normalY = result.normalY;
	let normalZ = result.normalZ;
	if (!(result.distance > 1e-9)) {
		// 두 선분이 엇갈려 만났다. (두 방향에 수직인 쪽, 나란하면 A 에 수직인 아무 쪽)
		const crossLength = System.Math.sqrt(crossSquared);
		if (crossLength > 1e-9 * System.Math.sqrt(lengthSquaredA * lengthSquaredB)) {
			normalX = crossX / crossLength;
			normalY = crossY / crossLength;
			normalZ = crossZ / crossLength;
			if (normalX * (shapeB.centerX - shapeA.centerX) + normalY * (shapeB.centerY - shapeA.centerY) + normalZ * (shapeB.centerZ - shapeA.centerZ) < 0) {
				normalX = -normalX;
				normalY = -normalY;
				normalZ = -normalZ;
			}
		}
		else {
			const isSteep = directionAY * directionAY > 0.5 * lengthSquaredA;
			const sideX = isSteep ? 0 : -directionAZ;
			const sideY = isSteep ? directionAZ : 0;
			const sideZ = isSteep ? -directionAY : directionAX;
			const sideLength = System.Math.sqrt(sideX * sideX + sideY * sideY + sideZ * sideZ);
			normalX = sideX / sideLength;
			normalY = sideY / sideLength;
			normalZ = sideZ / sideLength;
		}
	}
	work.normalX = normalX;
	work.normalY = normalY;
	work.normalZ = normalZ;

	// 거의 나란하면 겹친 구간의 두 끝. (약 3 도)
	if (crossSquared < 0.0025 * lengthSquaredA * lengthSquaredB) {
		const start = (directionAX * (verticesB[0] - verticesA[0]) + directionAY * (verticesB[1] - verticesA[1]) + directionAZ * (verticesB[2] - verticesA[2])) / lengthSquaredA;
		const end = (directionAX * (verticesB[3] - verticesA[0]) + directionAY * (verticesB[4] - verticesA[1]) + directionAZ * (verticesB[5] - verticesA[2])) / lengthSquaredA;
		const low = System.Math.max(0, System.Math.min(start, end));
		const high = System.Math.min(1, System.Math.max(start, end));
		if (high - low > 0.01) {
			for (let index = 0; index < 2; ++index) {
				const ratioA = index === 0 ? low : high;
				const ratioB = System.Math.max(0, System.Math.min(1, (ratioA - start) / (end - start)));
				const pointAX = verticesA[0] + ratioA * directionAX;
				const pointAY = verticesA[1] + ratioA * directionAY;
				const pointAZ = verticesA[2] + ratioA * directionAZ;
				const pointBX = verticesB[0] + ratioB * directionBX;
				const pointBY = verticesB[1] + ratioB * directionBY;
				const pointBZ = verticesB[2] + ratioB * directionBZ;
				const separation = normalX * (pointBX - pointAX) + normalY * (pointBY - pointAY) + normalZ * (pointBZ - pointAZ) - radius;
				if (separation <= speculativeDistance) {
					const offset = shapeA.radius + 0.5 * separation;
					pushContactPoint(work, pointAX + offset * normalX, pointAY + offset * normalY, pointAZ + offset * normalZ, separation, 1 + index);
				}
			}
			if (work.pointCount > 0) {
				return;
			}
		}
	}
	const separation = result.distance - radius;
	const offset = shapeA.radius + 0.5 * separation;
	pushContactPoint(work, result.pointAX + offset * normalX, result.pointAY + offset * normalY, result.pointAZ + offset * normalZ, separation, 0);
}

//==============================================================================
// 캡슐의 선분을 면의 옆면으로 잘라 두 접점 내기. (면 위에 놓인 구간이 없으면 거짓)
// - outward 는 옆면마다 바깥 방향, base 는 옆면 위의 점이다. (면 고리의 변마다)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { number } face
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 * @returns { boolean }
 */
function clipCapsuleToFace(shapeA, face, shapeB, speculativeDistance, work) {
	const hull = shapeA.hull;
	const vertices = shapeA.vertices;
	const normalX = shapeA.normals[face * 3];
	const normalY = shapeA.normals[face * 3 + 1];
	const normalZ = shapeA.normals[face * 3 + 2];
	const point1X = shapeB.vertices[0];
	const point1Y = shapeB.vertices[1];
	const point1Z = shapeB.vertices[2];
	const directionX = shapeB.vertices[3] - point1X;
	const directionY = shapeB.vertices[4] - point1Y;
	const directionZ = shapeB.vertices[5] - point1Z;
	const start = hull.faceStarts[face];
	const end = hull.faceStarts[face + 1];
	let low = 0;
	let high = 1;
	for (let index = start; index < end; ++index) {
		const vertex1 = hull.faceVertices[index] * 3;
		const vertex2 = hull.faceVertices[index + 1 < end ? index + 1 : start] * 3;
		const edgeX = vertices[vertex2] - vertices[vertex1];
		const edgeY = vertices[vertex2 + 1] - vertices[vertex1 + 1];
		const edgeZ = vertices[vertex2 + 2] - vertices[vertex1 + 2];
		const outwardX = edgeY * normalZ - edgeZ * normalY;
		const outwardY = edgeZ * normalX - edgeX * normalZ;
		const outwardZ = edgeX * normalY - edgeY * normalX;
		const distance = outwardX * (point1X - vertices[vertex1]) + outwardY * (point1Y - vertices[vertex1 + 1]) + outwardZ * (point1Z - vertices[vertex1 + 2]);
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
	work.normalX = normalX;
	work.normalY = normalY;
	work.normalZ = normalZ;
	const planeOffset = shapeA.offsets[face];
	const count = high - low > 0.000001 ? 2 : 1;
	for (let index = 0; index < count; ++index) {
		const ratio = index === 0 ? low : high;
		const pointX = point1X + ratio * directionX;
		const pointY = point1Y + ratio * directionY;
		const pointZ = point1Z + ratio * directionZ;
		const distance = normalX * pointX + normalY * pointY + normalZ * pointZ - planeOffset;
		const separation = distance - shapeB.radius;
		if (separation <= speculativeDistance) {
			const shift = 0.5 * separation - distance;
			pushContactPoint(work, pointX + shift * normalX, pointY + shift * normalY, pointZ + shift * normalZ, separation, 1 + index);
		}
	}
	return work.pointCount > 0;
}

//==============================================================================
// 다면체와 캡슐. (떨어져 있으면 거리로, 선분이 파고들었으면 분리축으로)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
function collideHullAndCapsule(shapeA, shapeB, speculativeDistance, linearSlop, work) {
	const radius = shapeB.radius;
	const normals = shapeA.normals;
	const hull = shapeA.hull;
	computeDistance(shapeA.vertices, shapeA.vertexCount, shapeB.vertices, 2, 0, 0, 0, work.distance);
	const result = work.distance;
	if (result.distance > radius + speculativeDistance) {
		return;
	}
	if (result.distance > 0.01 * linearSlop) {
		const normalX = result.normalX;
		const normalY = result.normalY;
		const normalZ = result.normalZ;
		let bestFace = 0;
		let bestAlignment = -2;
		for (let face = 0; face < hull.faceCount; ++face) {
			const alignment = normals[face * 3] * normalX + normals[face * 3 + 1] * normalY + normals[face * 3 + 2] * normalZ;
			if (alignment > bestAlignment) {
				bestAlignment = alignment;
				bestFace = face;
			}
		}
		if (bestAlignment > FACE_ALIGNMENT) {
			const isClipped = clipCapsuleToFace(shapeA, bestFace, shapeB, speculativeDistance, work);
			if (isClipped) {
				return;
			}
		}
		work.normalX = normalX;
		work.normalY = normalY;
		work.normalZ = normalZ;
		const separation = result.distance - radius;
		const offset = 0.5 * separation;
		pushContactPoint(work, result.pointAX + offset * normalX, result.pointAY + offset * normalY, result.pointAZ + offset * normalZ, separation, 0);
		return;
	}

	// 선분이 다면체에 닿거나 파고들었다.
	const vertices = shapeA.vertices;
	const point1X = shapeB.vertices[0];
	const point1Y = shapeB.vertices[1];
	const point1Z = shapeB.vertices[2];
	const point2X = shapeB.vertices[3];
	const point2Y = shapeB.vertices[4];
	const point2Z = shapeB.vertices[5];
	let bestFace = 0;
	let faceSeparation = -System.Number.MAX_VALUE;
	for (let face = 0; face < hull.faceCount; ++face) {
		const distance1 = normals[face * 3] * point1X + normals[face * 3 + 1] * point1Y + normals[face * 3 + 2] * point1Z;
		const distance2 = normals[face * 3] * point2X + normals[face * 3 + 1] * point2Y + normals[face * 3 + 2] * point2Z;
		const separation = System.Math.min(distance1, distance2) - shapeA.offsets[face];
		if (separation > faceSeparation) {
			faceSeparation = separation;
			bestFace = face;
		}
	}
	const directionX = point2X - point1X;
	const directionY = point2Y - point1Y;
	const directionZ = point2Z - point1Z;
	let bestEdge = -1;
	let edgeSeparation = -System.Number.MAX_VALUE;
	let edgeNormalX = 0;
	let edgeNormalY = 0;
	let edgeNormalZ = 0;
	for (let edge = 0; edge < hull.edgeCount; ++edge) {
		const face1 = hull.edgeFaces[edge * 2] * 3;
		const face2 = hull.edgeFaces[edge * 2 + 1] * 3;
		const side1 = normals[face1] * directionX + normals[face1 + 1] * directionY + normals[face1 + 2] * directionZ;
		const side2 = normals[face2] * directionX + normals[face2 + 1] * directionY + normals[face2 + 2] * directionZ;
		if (side1 * side2 >= 0) {
			continue;
		}
		// 두 면 법선 사이에서 선분에 수직인 방향.
		const weight1 = System.Math.abs(side2);
		const weight2 = System.Math.abs(side1);
		const axisX = weight1 * normals[face1] + weight2 * normals[face2];
		const axisY = weight1 * normals[face1 + 1] + weight2 * normals[face2 + 1];
		const axisZ = weight1 * normals[face1 + 2] + weight2 * normals[face2 + 2];
		const length = System.Math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ);
		if (!(length > 0)) {
			continue;
		}
		const vertex = hull.edgeVertices[edge * 2] * 3;
		const separation = (axisX * (point1X - vertices[vertex]) + axisY * (point1Y - vertices[vertex + 1]) + axisZ * (point1Z - vertices[vertex + 2])) / length;
		if (separation > edgeSeparation) {
			edgeSeparation = separation;
			bestEdge = edge;
			edgeNormalX = axisX / length;
			edgeNormalY = axisY / length;
			edgeNormalZ = axisZ / length;
		}
	}
	if (bestEdge >= 0 && edgeSeparation > faceSeparation + 0.1 * linearSlop) {
		const vertex1 = hull.edgeVertices[bestEdge * 2] * 3;
		const vertex2 = hull.edgeVertices[bestEdge * 2 + 1] * 3;
		work.normalX = edgeNormalX;
		work.normalY = edgeNormalY;
		work.normalZ = edgeNormalZ;
		pushEdgeContact(
			vertices[vertex1], vertices[vertex1 + 1], vertices[vertex1 + 2], vertices[vertex2] - vertices[vertex1], vertices[vertex2 + 1] - vertices[vertex1 + 1], vertices[vertex2 + 2] - vertices[vertex1 + 2],
			point1X, point1Y, point1Z, directionX, directionY, directionZ, edgeSeparation - radius, radius, work
		);
		return;
	}
	const isClipped = clipCapsuleToFace(shapeA, bestFace, shapeB, speculativeDistance, work);
	if (isClipped) {
		return;
	}
	// 옆면 밖이면 깊은 끝점 하나로.
	const normalX = normals[bestFace * 3];
	const normalY = normals[bestFace * 3 + 1];
	const normalZ = normals[bestFace * 3 + 2];
	const isFirst = normalX * directionX + normalY * directionY + normalZ * directionZ >= 0;
	const deepX = isFirst ? point1X : point2X;
	const deepY = isFirst ? point1Y : point2Y;
	const deepZ = isFirst ? point1Z : point2Z;
	const separation = faceSeparation - radius;
	const shift = 0.5 * separation - faceSeparation;
	work.normalX = normalX;
	work.normalY = normalY;
	work.normalZ = normalZ;
	pushContactPoint(work, deepX + shift * normalX, deepY + shift * normalY, deepZ + shift * normalZ, separation, 0);
}

//==============================================================================
// 모서리끼리의 접점 하나. (두 선분의 가까운 점 가운데, B 쪽은 radius 만큼 두껍다)
//==============================================================================
/**
 * @param { number } point1X
 * @param { number } point1Y
 * @param { number } point1Z
 * @param { number } direction1X
 * @param { number } direction1Y
 * @param { number } direction1Z
 * @param { number } point2X
 * @param { number } point2Y
 * @param { number } point2Z
 * @param { number } direction2X
 * @param { number } direction2Y
 * @param { number } direction2Z
 * @param { number } separation
 * @param { number } radius
 * @param { CollisionWork3D } work
 */
export function pushEdgeContact(point1X, point1Y, point1Z, direction1X, direction1Y, direction1Z, point2X, point2Y, point2Z, direction2X, direction2Y, direction2Z, separation, radius, work) {
	const offsetX = point1X - point2X;
	const offsetY = point1Y - point2Y;
	const offsetZ = point1Z - point2Z;
	const length1 = direction1X * direction1X + direction1Y * direction1Y + direction1Z * direction1Z;
	const length2 = direction2X * direction2X + direction2Y * direction2Y + direction2Z * direction2Z;
	const alignment = direction1X * direction2X + direction1Y * direction2Y + direction1Z * direction2Z;
	const project1 = direction1X * offsetX + direction1Y * offsetY + direction1Z * offsetZ;
	const project2 = direction2X * offsetX + direction2Y * offsetY + direction2Z * offsetZ;
	const denominator = length1 * length2 - alignment * alignment;
	let ratio1 = 0.5;
	if (denominator > 0) {
		ratio1 = (alignment * project2 - project1 * length2) / denominator;
	}
	ratio1 = System.Math.max(0, System.Math.min(1, ratio1));
	let ratio2 = (alignment * ratio1 + project2) / length2;
	ratio2 = System.Math.max(0, System.Math.min(1, ratio2));
	const closest1X = point1X + ratio1 * direction1X;
	const closest1Y = point1Y + ratio1 * direction1Y;
	const closest1Z = point1Z + ratio1 * direction1Z;
	const closest2X = point2X + ratio2 * direction2X - radius * work.normalX;
	const closest2Y = point2Y + ratio2 * direction2Y - radius * work.normalY;
	const closest2Z = point2Z + ratio2 * direction2Z - radius * work.normalZ;
	pushContactPoint(work, 0.5 * (closest1X + closest2X), 0.5 * (closest1Y + closest2Y), 0.5 * (closest1Z + closest2Z), separation, EDGE_IDENTIFIER);
}

//==============================================================================
// 방향으로 본 다면체의 가장 작은 값.
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } directionX
 * @param { number } directionY
 * @param { number } directionZ
 * @returns { number }
 */
export function projectMinimum(shape, directionX, directionY, directionZ) {
	if (shape.type === ShapeType3D.box) {
		const normals = shape.normals;
		const center = directionX * shape.centerX + directionY * shape.centerY + directionZ * shape.centerZ;
		const extentX = System.Math.abs(directionX * normals[0] + directionY * normals[1] + directionZ * normals[2]) * shape.halfWidth;
		const extentY = System.Math.abs(directionX * normals[6] + directionY * normals[7] + directionZ * normals[8]) * shape.halfHeight;
		const extentZ = System.Math.abs(directionX * normals[12] + directionY * normals[13] + directionZ * normals[14]) * shape.halfDepth;
		return center - (extentX + extentY + extentZ);
	}
	const vertices = shape.vertices;
	let minimum = vertices[0] * directionX + vertices[1] * directionY + vertices[2] * directionZ;
	for (let index = 1; index < shape.vertexCount; ++index) {
		const value = vertices[index * 3] * directionX + vertices[index * 3 + 1] * directionY + vertices[index * 3 + 2] * directionZ;
		if (value < minimum) {
			minimum = value;
		}
	}
	return minimum;
}

//==============================================================================
// 기준 다면체의 면 가운데 상대와 가장 많이 떨어진 면 찾기. (떨어진 거리를 돌려주고 번호는 work.faceIndex)
//==============================================================================
/**
 * @param { WorldShape3D } reference
 * @param { WorldShape3D } other
 * @param { number } speculativeDistance 이보다 멀리 떨어진 면을 만나면 바로 멈춘다.
 * @param { CollisionWork3D } work
 * @returns { number }
 */
function findFaceSeparation(reference, other, speculativeDistance, work) {
	const normals = reference.normals;
	let bestSeparation = -System.Number.MAX_VALUE;
	for (let face = 0; face < reference.hull.faceCount; ++face) {
		const minimum = projectMinimum(other, normals[face * 3], normals[face * 3 + 1], normals[face * 3 + 2]);
		const separation = minimum - reference.offsets[face];
		if (separation > bestSeparation) {
			bestSeparation = separation;
			work.faceIndex = face;
			if (separation > speculativeDistance) {
				return separation;
			}
		}
	}
	return bestSeparation;
}

//==============================================================================
// 상자끼리 모서리 외적 아홉 축에서 가장 많이 떨어진 축 찾기. (축은 work.axis, 두 모서리는 work.edgeLines)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 * @returns { number }
 */
function findBoxEdgeSeparation(shapeA, shapeB, speculativeDistance, work) {
	const normalsA = shapeA.normals;
	const normalsB = shapeB.normals;
	const offsetX = shapeB.centerX - shapeA.centerX;
	const offsetY = shapeB.centerY - shapeA.centerY;
	const offsetZ = shapeB.centerZ - shapeA.centerZ;
	let bestSeparation = -System.Number.MAX_VALUE;
	let bestEdgeA = -1;
	let bestEdgeB = -1;
	for (let edgeA = 0; edgeA < 3; ++edgeA) {
		const directionAX = normalsA[edgeA * 6];
		const directionAY = normalsA[edgeA * 6 + 1];
		const directionAZ = normalsA[edgeA * 6 + 2];
		for (let edgeB = 0; edgeB < 3; ++edgeB) {
			const directionBX = normalsB[edgeB * 6];
			const directionBY = normalsB[edgeB * 6 + 1];
			const directionBZ = normalsB[edgeB * 6 + 2];
			let axisX = directionAY * directionBZ - directionAZ * directionBY;
			let axisY = directionAZ * directionBX - directionAX * directionBZ;
			let axisZ = directionAX * directionBY - directionAY * directionBX;
			const lengthSquared = axisX * axisX + axisY * axisY + axisZ * axisZ;
			if (lengthSquared < 0.000001) {
				continue;
			}
			const inverseLength = 1 / System.Math.sqrt(lengthSquared);
			axisX = axisX * inverseLength;
			axisY = axisY * inverseLength;
			axisZ = axisZ * inverseLength;
			let distance = axisX * offsetX + axisY * offsetY + axisZ * offsetZ;
			if (distance < 0) {
				distance = -distance;
				axisX = -axisX;
				axisY = -axisY;
				axisZ = -axisZ;
			}
			const extentA = System.Math.abs(axisX * normalsA[0] + axisY * normalsA[1] + axisZ * normalsA[2]) * shapeA.halfWidth
				+ System.Math.abs(axisX * normalsA[6] + axisY * normalsA[7] + axisZ * normalsA[8]) * shapeA.halfHeight
				+ System.Math.abs(axisX * normalsA[12] + axisY * normalsA[13] + axisZ * normalsA[14]) * shapeA.halfDepth;
			const extentB = System.Math.abs(axisX * normalsB[0] + axisY * normalsB[1] + axisZ * normalsB[2]) * shapeB.halfWidth
				+ System.Math.abs(axisX * normalsB[6] + axisY * normalsB[7] + axisZ * normalsB[8]) * shapeB.halfHeight
				+ System.Math.abs(axisX * normalsB[12] + axisY * normalsB[13] + axisZ * normalsB[14]) * shapeB.halfDepth;
			const separation = distance - (extentA + extentB);
			if (separation > bestSeparation) {
				bestSeparation = separation;
				bestEdgeA = edgeA;
				bestEdgeB = edgeB;
				work.axisX = axisX;
				work.axisY = axisY;
				work.axisZ = axisZ;
				if (separation > speculativeDistance) {
					return separation;
				}
			}
		}
	}
	if (bestEdgeA < 0) {
		return bestSeparation;
	}
	writeBoxEdge(shapeA, bestEdgeA, work.axisX, work.axisY, work.axisZ, work.edgeLines, 0);
	writeBoxEdge(shapeB, bestEdgeB, -work.axisX, -work.axisY, -work.axisZ, work.edgeLines, 6);
	return bestSeparation;
}

//==============================================================================
// 상자에서 그 방향으로 가장 먼 모서리의 시작점과 방향 쓰기. (모서리는 axisIndex 축과 나란하다)
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } axisIndex
 * @param { number } directionX
 * @param { number } directionY
 * @param { number } directionZ
 * @param { Float64Array } target
 * @param { number } offset
 */
function writeBoxEdge(shape, axisIndex, directionX, directionY, directionZ, target, offset) {
	const normals = shape.normals;
	const extents = [shape.halfWidth, shape.halfHeight, shape.halfDepth];
	let pointX = shape.centerX;
	let pointY = shape.centerY;
	let pointZ = shape.centerZ;
	for (let axis = 0; axis < 3; ++axis) {
		const extent = extents[axis];
		const normalX = normals[axis * 6];
		const normalY = normals[axis * 6 + 1];
		const normalZ = normals[axis * 6 + 2];
		let amount = -extent;
		if (axis !== axisIndex && normalX * directionX + normalY * directionY + normalZ * directionZ >= 0) {
			amount = extent;
		}
		pointX += amount * normalX;
		pointY += amount * normalY;
		pointZ += amount * normalZ;
		if (axis === axisIndex) {
			target[offset + 3] = 2 * extent * normalX;
			target[offset + 4] = 2 * extent * normalY;
			target[offset + 5] = 2 * extent * normalZ;
		}
	}
	target[offset] = pointX;
	target[offset + 1] = pointY;
	target[offset + 2] = pointZ;
}

//==============================================================================
// 다면체끼리 모서리 짝에서 가장 많이 떨어진 축 찾기. (가우스 지도에서 두 호가 만나는 짝만 본다)
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 * @returns { number }
 */
function findHullEdgeSeparation(shapeA, shapeB, speculativeDistance, work) {
	const hullA = shapeA.hull;
	const hullB = shapeB.hull;
	const verticesA = shapeA.vertices;
	const verticesB = shapeB.vertices;
	const normalsA = shapeA.normals;
	const normalsB = shapeB.normals;
	const sides = work.faceSides;
	let bestSeparation = -System.Number.MAX_VALUE;
	work.edgeIndexA = -1;
	work.edgeIndexB = -1;
	for (let edgeA = 0; edgeA < hullA.edgeCount; ++edgeA) {
		const startA = hullA.edgeVertices[edgeA * 2] * 3;
		const endA = hullA.edgeVertices[edgeA * 2 + 1] * 3;
		const pointAX = verticesA[startA];
		const pointAY = verticesA[startA + 1];
		const pointAZ = verticesA[startA + 2];
		const directionAX = verticesA[endA] - pointAX;
		const directionAY = verticesA[endA + 1] - pointAY;
		const directionAZ = verticesA[endA + 2] - pointAZ;
		const faceA1 = hullA.edgeFaces[edgeA * 2] * 3;
		const faceA2 = hullA.edgeFaces[edgeA * 2 + 1] * 3;
		const normalA1X = normalsA[faceA1];
		const normalA1Y = normalsA[faceA1 + 1];
		const normalA1Z = normalsA[faceA1 + 2];
		const normalA2X = normalsA[faceA2];
		const normalA2Y = normalsA[faceA2 + 1];
		const normalA2Z = normalsA[faceA2 + 2];
		for (let faceB = 0; faceB < hullB.faceCount; ++faceB) {
			sides[faceB] = normalsB[faceB * 3] * directionAX + normalsB[faceB * 3 + 1] * directionAY + normalsB[faceB * 3 + 2] * directionAZ;
		}
		for (let edgeB = 0; edgeB < hullB.edgeCount; ++edgeB) {
			const sideB1 = sides[hullB.edgeFaces[edgeB * 2]];
			const sideB2 = sides[hullB.edgeFaces[edgeB * 2 + 1]];
			if (sideB1 * sideB2 >= 0) {
				continue;
			}
			const startB = hullB.edgeVertices[edgeB * 2] * 3;
			const endB = hullB.edgeVertices[edgeB * 2 + 1] * 3;
			const directionBX = verticesB[endB] - verticesB[startB];
			const directionBY = verticesB[endB + 1] - verticesB[startB + 1];
			const directionBZ = verticesB[endB + 2] - verticesB[startB + 2];
			const sideA1 = normalA1X * directionBX + normalA1Y * directionBY + normalA1Z * directionBZ;
			const sideA2 = normalA2X * directionBX + normalA2Y * directionBY + normalA2Z * directionBZ;
			if (sideA1 * sideA2 >= 0 || sideB1 * sideA2 >= 0) {
				continue;
			}
			// A 의 두 면 법선 사이에서 B 모서리에 수직인 방향. (A 의 바깥쪽)
			const weight1 = System.Math.abs(sideA2);
			const weight2 = System.Math.abs(sideA1);
			const axisX = weight1 * normalA1X + weight2 * normalA2X;
			const axisY = weight1 * normalA1Y + weight2 * normalA2Y;
			const axisZ = weight1 * normalA1Z + weight2 * normalA2Z;
			const length = System.Math.sqrt(axisX * axisX + axisY * axisY + axisZ * axisZ);
			if (!(length > 0)) {
				continue;
			}
			const separation = (axisX * (verticesB[startB] - pointAX) + axisY * (verticesB[startB + 1] - pointAY) + axisZ * (verticesB[startB + 2] - pointAZ)) / length;
			if (separation > bestSeparation) {
				bestSeparation = separation;
				work.edgeIndexA = edgeA;
				work.edgeIndexB = edgeB;
				work.axisX = axisX / length;
				work.axisY = axisY / length;
				work.axisZ = axisZ / length;
				if (separation > speculativeDistance) {
					return separation;
				}
			}
		}
	}
	if (work.edgeIndexA >= 0) {
		writeHullEdge(shapeA, work.edgeIndexA, work.edgeLines, 0);
		writeHullEdge(shapeB, work.edgeIndexB, work.edgeLines, 6);
	}
	return bestSeparation;
}

//==============================================================================
// 다면체 모서리의 시작점과 방향 쓰기.
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } edge
 * @param { Float64Array } target
 * @param { number } offset
 */
export function writeHullEdge(shape, edge, target, offset) {
	const start = shape.hull.edgeVertices[edge * 2] * 3;
	const end = shape.hull.edgeVertices[edge * 2 + 1] * 3;
	for (let axis = 0; axis < 3; ++axis) {
		target[offset + axis] = shape.vertices[start + axis];
		target[offset + 3 + axis] = shape.vertices[end + axis] - shape.vertices[start + axis];
	}
}

//==============================================================================
// 두 다면체를 갈라 놓은 축 적어 두기.
//==============================================================================
/**
 * @param { CollisionWork3D } work
 * @param { number } axisX
 * @param { number } axisY
 * @param { number } axisZ
 */
function saveSeparatingAxis(work, axisX, axisY, axisZ) {
	work.hasSeparatingAxis = true;
	work.separatingX = axisX;
	work.separatingY = axisY;
	work.separatingZ = axisZ;
}

//==============================================================================
// 상자와 다면체끼리.
//==============================================================================
/**
 * @param { WorldShape3D } shapeA
 * @param { WorldShape3D } shapeB
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { CollisionWork3D } work
 */
function collideHulls(shapeA, shapeB, speculativeDistance, linearSlop, work) {
	if (work.hasSeparatingAxis) {
		// 지난번에 갈라 놓은 축이 아직도 갈라 놓으면 더 볼 것이 없다.
		const lowB = projectMinimum(shapeB, work.separatingX, work.separatingY, work.separatingZ);
		const highA = -projectMinimum(shapeA, -work.separatingX, -work.separatingY, -work.separatingZ);
		if (lowB - highA > speculativeDistance) {
			return;
		}
		work.hasSeparatingAxis = false;
	}
	if (work.cachedFeature !== 0) {
		// 거의 움직이지 않았으면 지난번에 고른 면으로 바로 자른다.
		if (work.cachedFeature === 1) {
			clipHullFaces(shapeA, work.cachedFace, shapeB, false, speculativeDistance, work);
		}
		else {
			clipHullFaces(shapeB, work.cachedFace, shapeA, true, speculativeDistance, work);
		}
		if (work.pointCount > 0) {
			return;
		}
	}
	work.isFeatureFresh = true;
	work.cachedFeature = 0;
	const separationA = findFaceSeparation(shapeA, shapeB, speculativeDistance, work);
	if (separationA > speculativeDistance) {
		const normal = work.faceIndex * 3;
		saveSeparatingAxis(work, shapeA.normals[normal], shapeA.normals[normal + 1], shapeA.normals[normal + 2]);
		return;
	}
	const faceA = work.faceIndex;
	const separationB = findFaceSeparation(shapeB, shapeA, speculativeDistance, work);
	if (separationB > speculativeDistance) {
		const normal = work.faceIndex * 3;
		saveSeparatingAxis(work, -shapeB.normals[normal], -shapeB.normals[normal + 1], -shapeB.normals[normal + 2]);
		return;
	}
	const faceB = work.faceIndex;
	const isBoxPair = shapeA.type === ShapeType3D.box && shapeB.type === ShapeType3D.box;
	const edgeSeparation = isBoxPair ? findBoxEdgeSeparation(shapeA, shapeB, speculativeDistance, work) : findHullEdgeSeparation(shapeA, shapeB, speculativeDistance, work);
	if (edgeSeparation > speculativeDistance) {
		saveSeparatingAxis(work, work.axisX, work.axisY, work.axisZ);
		return;
	}

	// 면을 모서리보다, A 를 B 보다 조금 먼저 고른다. (걸음마다 뒤바뀌지 않게)
	const tolerance = 0.1 * linearSlop;
	if (edgeSeparation > System.Math.max(separationA, separationB) + tolerance) {
		const lines = work.edgeLines;
		work.normalX = work.axisX;
		work.normalY = work.axisY;
		work.normalZ = work.axisZ;
		pushEdgeContact(lines[0], lines[1], lines[2], lines[3], lines[4], lines[5], lines[6], lines[7], lines[8], lines[9], lines[10], lines[11], edgeSeparation, 0, work);
		return;
	}
	if (separationB > separationA + tolerance) {
		work.cachedFeature = 2;
		work.cachedFace = faceB;
		clipHullFaces(shapeB, faceB, shapeA, true, speculativeDistance, work);
	}
	else {
		work.cachedFeature = 1;
		work.cachedFace = faceA;
		clipHullFaces(shapeA, faceA, shapeB, false, speculativeDistance, work);
	}
}

//==============================================================================
// 법선과 가장 마주 보는 면 찾기.
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @returns { number }
 */
export function findIncidentFace(shape, normalX, normalY, normalZ) {
	const normals = shape.normals;
	let bestFace = 0;
	let bestAlignment = 2;
	for (let face = 0; face < shape.hull.faceCount; ++face) {
		const alignment = normals[face * 3] * normalX + normals[face * 3 + 1] * normalY + normals[face * 3 + 2] * normalZ;
		if (alignment < bestAlignment) {
			bestAlignment = alignment;
			bestFace = face;
		}
	}
	return bestFace;
}

//==============================================================================
// 다면체의 면을 자를 다각형으로 옮겨 적기. (번호는 꼭짓점 번호)
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } face
 * @param { CollisionWork3D } work
 */
export function loadFacePolygon(shape, face, work) {
	const hull = shape.hull;
	const start = hull.faceStarts[face];
	const end = hull.faceStarts[face + 1];
	let count = 0;
	for (let index = start; index < end; ++index) {
		const vertex = hull.faceVertices[index];
		work.polygon[count * 4] = shape.vertices[vertex * 3];
		work.polygon[count * 4 + 1] = shape.vertices[vertex * 3 + 1];
		work.polygon[count * 4 + 2] = shape.vertices[vertex * 3 + 2];
		work.polygon[count * 4 + 3] = vertex;
		count += 1;
	}
	work.polygonCount = count;
}

//==============================================================================
// 다각형을 평면 하나로 자르기. (outward 쪽을 버린다, 새 점의 번호는 옆면 번호로 짓는다)
//==============================================================================
/**
 * @param { CollisionWork3D } work
 * @param { number } pointX 평면 위의 점.
 * @param { number } pointY
 * @param { number } pointZ
 * @param { number } outwardX
 * @param { number } outwardY
 * @param { number } outwardZ
 * @param { number } side 옆면 번호.
 */
export function clipPolygon(work, pointX, pointY, pointZ, outwardX, outwardY, outwardZ, side) {
	const count = work.polygonCount;
	if (count === 0) {
		return;
	}
	const source = work.polygon;
	const target = work.clipped;
	let targetCount = 0;
	let previous = (count - 1) * 4;
	let previousDistance = outwardX * (source[previous] - pointX) + outwardY * (source[previous + 1] - pointY) + outwardZ * (source[previous + 2] - pointZ);
	for (let index = 0; index < count; ++index) {
		const current = index * 4;
		const currentDistance = outwardX * (source[current] - pointX) + outwardY * (source[current + 1] - pointY) + outwardZ * (source[current + 2] - pointZ);
		if ((previousDistance > 0 && currentDistance < 0) || (previousDistance < 0 && currentDistance > 0)) {
			const ratio = previousDistance / (previousDistance - currentDistance);
			const base = targetCount * 4;
			target[base] = source[previous] + ratio * (source[current] - source[previous]);
			target[base + 1] = source[previous + 1] + ratio * (source[current + 1] - source[previous + 1]);
			target[base + 2] = source[previous + 2] + ratio * (source[current + 2] - source[previous + 2]);
			target[base + 3] = CLIP_IDENTIFIER + side * 2 + (previousDistance > 0 ? 1 : 0);
			targetCount += 1;
		}
		if (currentDistance <= 0) {
			const base = targetCount * 4;
			target[base] = source[current];
			target[base + 1] = source[current + 1];
			target[base + 2] = source[current + 2];
			target[base + 3] = source[current + 3];
			targetCount += 1;
		}
		previous = current;
		previousDistance = currentDistance;
	}
	work.clipped = source;
	work.polygon = target;
	work.polygonCount = targetCount;
}

//==============================================================================
// 기준 면의 옆면으로 맞은편 면을 잘라 접점 내기. (isFlipped 면 기준이 B)
//==============================================================================
/**
 * @param { WorldShape3D } reference
 * @param { number } face
 * @param { WorldShape3D } incident
 * @param { boolean } isFlipped
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 */
export function clipHullFaces(reference, face, incident, isFlipped, speculativeDistance, work) {
	const normalX = reference.normals[face * 3];
	const normalY = reference.normals[face * 3 + 1];
	const normalZ = reference.normals[face * 3 + 2];
	const incidentFace = findIncidentFace(incident, normalX, normalY, normalZ);
	loadFacePolygon(incident, incidentFace, work);
	clipPolygonToFace(reference, face, isFlipped, speculativeDistance, work);
}

//==============================================================================
// 담아 둔 다각형을 기준 면의 옆면으로 잘라 접점 내기. (isFlipped 면 기준이 B)
//==============================================================================
/**
 * @param { WorldShape3D } reference
 * @param { number } face
 * @param { boolean } isFlipped
 * @param { number } speculativeDistance
 * @param { CollisionWork3D } work
 */
export function clipPolygonToFace(reference, face, isFlipped, speculativeDistance, work) {
	const hull = reference.hull;
	const vertices = reference.vertices;
	const normalX = reference.normals[face * 3];
	const normalY = reference.normals[face * 3 + 1];
	const normalZ = reference.normals[face * 3 + 2];
	const start = hull.faceStarts[face];
	const end = hull.faceStarts[face + 1];
	for (let index = start; index < end; ++index) {
		const vertex1 = hull.faceVertices[index] * 3;
		const vertex2 = hull.faceVertices[index + 1 < end ? index + 1 : start] * 3;
		const edgeX = vertices[vertex2] - vertices[vertex1];
		const edgeY = vertices[vertex2 + 1] - vertices[vertex1 + 1];
		const edgeZ = vertices[vertex2 + 2] - vertices[vertex1 + 2];
		clipPolygon(work, vertices[vertex1], vertices[vertex1 + 1], vertices[vertex1 + 2], edgeY * normalZ - edgeZ * normalY, edgeZ * normalX - edgeX * normalZ, edgeX * normalY - edgeY * normalX, index - start);
	}
	work.normalX = isFlipped ? -normalX : normalX;
	work.normalY = isFlipped ? -normalY : normalY;
	work.normalZ = isFlipped ? -normalZ : normalZ;
	pushPolygonContacts(work, normalX, normalY, normalZ, reference.offsets[face], isFlipped, speculativeDistance);
}

//==============================================================================
// 다각형의 점 가운데 평면에 가까운 것을 접점으로. (점은 두 겉면의 가운데에 둔다)
//==============================================================================
/**
 * @param { CollisionWork3D } work
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @param { number } planeOffset
 * @param { boolean } isFlipped
 * @param { number } speculativeDistance
 */
export function pushPolygonContacts(work, normalX, normalY, normalZ, planeOffset, isFlipped, speculativeDistance) {
	for (let index = 0; index < work.polygonCount; ++index) {
		const pointX = work.polygon[index * 4];
		const pointY = work.polygon[index * 4 + 1];
		const pointZ = work.polygon[index * 4 + 2];
		const separation = normalX * pointX + normalY * pointY + normalZ * pointZ - planeOffset;
		if (separation > speculativeDistance) {
			continue;
		}
		const shift = -0.5 * separation;
		pushContactPoint(work, pointX + shift * normalX, pointY + shift * normalY, pointZ + shift * normalZ, separation, work.polygon[index * 4 + 3] + (isFlipped ? FLIP_IDENTIFIER : 0));
	}
}

//==============================================================================
// 접점을 넷까지로 줄이기. (고른 번호를 selected 에 작은 것부터 쓰고 수를 돌려준다)
// - 가장 깊은 점, 거기서 가장 먼 점, 셋이 이루는 넓이가 가장 큰 점, 그 삼각형 밖으로 넓이를 가장 많이 더하는 점 차례로 고른다.
//   깊이가 비슷하면 늘 같은 쪽 끝을 골라 걸음마다 점이 뒤바뀌지 않게 한다. 겹친 점은 하나만 남는다.
//==============================================================================
/**
 * @param { Float64Array } points
 * @param { number } offset 첫 점의 칸.
 * @param { number } count
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @param { number } linearSlop
 * @param { Int32Array } selected
 * @returns { number }
 */
export function reduceContactPoints(points, offset, count, normalX, normalY, normalZ, linearSlop, selected) {
	if (count === 0) {
		return 0;
	}
	// 법선에 수직인 고정 방향.
	const isUpright = System.Math.abs(normalY) > 0.7;
	const sideX = isUpright ? 0 : normalZ;
	const sideY = isUpright ? -normalZ : 0;
	const sideZ = isUpright ? normalY : -normalX;
	const minimumDistance = 0.1 * linearSlop;

	let first = 0;
	let bestValue = System.Number.MAX_VALUE;
	for (let index = 0; index < count; ++index) {
		const base = offset + index * CONTACT_POINT_STRIDE;
		const value = points[base + 3] - 0.01 * (sideX * (points[base] - points[offset]) + sideY * (points[base + 1] - points[offset + 1]) + sideZ * (points[base + 2] - points[offset + 2]));
		if (value < bestValue) {
			bestValue = value;
			first = index;
		}
	}
	selected[0] = first;
	const firstBase = offset + first * CONTACT_POINT_STRIDE;
	const firstX = points[firstBase];
	const firstY = points[firstBase + 1];
	const firstZ = points[firstBase + 2];

	let second = -1;
	let bestDistance = minimumDistance * minimumDistance;
	for (let index = 0; index < count; ++index) {
		const base = offset + index * CONTACT_POINT_STRIDE;
		const deltaX = points[base] - firstX;
		const deltaY = points[base + 1] - firstY;
		const deltaZ = points[base + 2] - firstZ;
		const distanceSquared = deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ;
		if (distanceSquared > bestDistance) {
			bestDistance = distanceSquared;
			second = index;
		}
	}
	if (second < 0) {
		return 1;
	}
	selected[1] = second;
	const secondBase = offset + second * CONTACT_POINT_STRIDE;
	const secondX = points[secondBase];
	const secondY = points[secondBase + 1];
	const secondZ = points[secondBase + 2];

	const minimumArea = minimumDistance * System.Math.sqrt(bestDistance);
	let third = -1;
	let bestArea = minimumArea;
	let isReversed = false;
	for (let index = 0; index < count; ++index) {
		const base = offset + index * CONTACT_POINT_STRIDE;
		const area = computeSignedArea(firstX, firstY, firstZ, secondX, secondY, secondZ, points[base], points[base + 1], points[base + 2], normalX, normalY, normalZ);
		if (System.Math.abs(area) > bestArea) {
			bestArea = System.Math.abs(area);
			third = index;
			isReversed = area < 0;
		}
	}
	if (third < 0) {
		sortSelected(selected, 2);
		return 2;
	}
	selected[2] = third;
	const thirdBase = offset + third * CONTACT_POINT_STRIDE;
	const thirdX = points[thirdBase];
	const thirdY = points[thirdBase + 1];
	const thirdZ = points[thirdBase + 2];

	// 삼각형의 세 변 가운데 가장 많이 밖으로 나간 점.
	const sign = isReversed ? -1 : 1;
	let fourth = -1;
	let bestOutside = minimumArea;
	for (let index = 0; index < count; ++index) {
		const base = offset + index * CONTACT_POINT_STRIDE;
		const pointX = points[base];
		const pointY = points[base + 1];
		const pointZ = points[base + 2];
		const outside1 = -sign * computeSignedArea(firstX, firstY, firstZ, secondX, secondY, secondZ, pointX, pointY, pointZ, normalX, normalY, normalZ);
		const outside2 = -sign * computeSignedArea(secondX, secondY, secondZ, thirdX, thirdY, thirdZ, pointX, pointY, pointZ, normalX, normalY, normalZ);
		const outside3 = -sign * computeSignedArea(thirdX, thirdY, thirdZ, firstX, firstY, firstZ, pointX, pointY, pointZ, normalX, normalY, normalZ);
		const outside = System.Math.max(outside1, System.Math.max(outside2, outside3));
		if (outside > bestOutside) {
			bestOutside = outside;
			fourth = index;
		}
	}
	if (fourth < 0) {
		sortSelected(selected, 3);
		return 3;
	}
	selected[3] = fourth;
	sortSelected(selected, 4);
	return 4;
}

//==============================================================================
// 법선에서 본 삼각형 넓이의 두 배. (반시계면 양수)
//==============================================================================
/**
 * @param { number } aX
 * @param { number } aY
 * @param { number } aZ
 * @param { number } bX
 * @param { number } bY
 * @param { number } bZ
 * @param { number } cX
 * @param { number } cY
 * @param { number } cZ
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 * @returns { number }
 */
function computeSignedArea(aX, aY, aZ, bX, bY, bZ, cX, cY, cZ, normalX, normalY, normalZ) {
	const edge1X = bX - aX;
	const edge1Y = bY - aY;
	const edge1Z = bZ - aZ;
	const edge2X = cX - aX;
	const edge2Y = cY - aY;
	const edge2Z = cZ - aZ;
	return normalX * (edge1Y * edge2Z - edge1Z * edge2Y) + normalY * (edge1Z * edge2X - edge1X * edge2Z) + normalZ * (edge1X * edge2Y - edge1Y * edge2X);
}

//==============================================================================
// 고른 번호를 작은 것부터 세우기. (끼워 넣기)
//==============================================================================
/**
 * @param { Int32Array } selected
 * @param { number } count
 */
function sortSelected(selected, count) {
	for (let index = 1; index < count; ++index) {
		const value = selected[index];
		let slot = index;
		while (slot > 0 && selected[slot - 1] > value) {
			selected[slot] = selected[slot - 1];
			slot -= 1;
		}
		selected[slot] = value;
	}
}
