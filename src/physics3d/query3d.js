//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { ShapeType3D } from "./geometry3d.js";
import { ShapeData3D, queryShapeTriangles, loadShapeTriangle } from "./shape3d.js";
import { WorldShape3D, projectMinimum } from "./narrowphase3d.js";
import { MOVER_APPROACH, DistanceWork3D, castPoints, computeDistance } from "./distance3d.js";
import { TriangleWork3D, isTriangleNormalAllowed } from "./trianglecollision3d.js";


//==============================================================================
// 모양에 대한 질의. (광선, 모양 쓸기, 겹침, 맞닿는 때, 안에서 쓴다, 공개 API 아님)
// - 러스트 vanilla-engine 의 physics3d::query3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 삼각형 안인지 볼 때 봐주는 거리. (이웃한 두 삼각형 사이로 광선이 새지 않게)
const TRIANGLE_EDGE_TOLERANCE = 0.000000001;
// 맞닿는 때 찾기가 도는 최대 수.
const MAXIMUM_IMPACT_ITERATIONS = 32;


//==============================================================================
// 질의의 자리와 답.
//==============================================================================
export class QueryWork3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.distance = new DistanceWork3D();
		this.triangle = new TriangleWork3D();
		this.moved = new System.Float64Array(0); // 옮긴 꼭짓점 자리.
		// 답.
		this.fraction = 0;
		this.pointX = 0;
		this.pointY = 0;
		this.pointZ = 0;
		this.normalX = 0;
		this.normalY = 0;
		this.normalZ = 0;
	}
}

//==============================================================================
// 광선의 답 쓰기.
//==============================================================================
/**
 * @param { QueryWork3D } work
 * @param { number } fraction
 * @param { number } pointX
 * @param { number } pointY
 * @param { number } pointZ
 * @param { number } normalX
 * @param { number } normalY
 * @param { number } normalZ
 */
function writeHit(work, fraction, pointX, pointY, pointZ, normalX, normalY, normalZ) {
	work.fraction = fraction;
	work.pointX = pointX;
	work.pointY = pointY;
	work.pointZ = pointZ;
	work.normalX = normalX;
	work.normalY = normalY;
	work.normalZ = normalZ;
}

//==============================================================================
// 광선과 모양. (모양 속에서 시작하면 맞지 않는다, 겉면에서 안으로 쏘면 몫 0 으로 맞는다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } originX
 * @param { number } originY
 * @param { number } originZ
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } maximumFraction
 * @param { QueryWork3D } work
 * @returns { boolean }
 */
export function rayCastShape(data, originX, originY, originZ, translationX, translationY, translationZ, maximumFraction, work) {
	const shape = data.worldShape;
	const vertices = shape.vertices;
	if (data.type === ShapeType3D.sphere) {
		return rayCastSphere(vertices[0], vertices[1], vertices[2], shape.radius, originX, originY, originZ, translationX, translationY, translationZ, maximumFraction, work);
	}
	if (data.type === ShapeType3D.capsule) {
		return rayCastCapsule(shape, originX, originY, originZ, translationX, translationY, translationZ, maximumFraction, work);
	}
	if (data.type === ShapeType3D.triangleMesh || data.type === ShapeType3D.heightField) {
		return rayCastTriangles(data, originX, originY, originZ, translationX, translationY, translationZ, maximumFraction, work);
	}

	// 다면체. (평면마다 들어가고 나오는 몫을 좁힌다, Cyrus-Beck)
	let lower = 0;
	let upper = maximumFraction;
	let hitFace = -1;
	for (let face = 0; face < shape.hull.faceCount; ++face) {
		const normalX = shape.normals[face * 3];
		const normalY = shape.normals[face * 3 + 1];
		const normalZ = shape.normals[face * 3 + 2];
		const numerator = shape.offsets[face] - (normalX * originX + normalY * originY + normalZ * originZ);
		const denominator = normalX * translationX + normalY * translationY + normalZ * translationZ;
		if (denominator === 0) {
			if (numerator < 0) {
				return false;
			}
		}
		else if (denominator < 0 && (numerator < lower * denominator || (numerator === 0 && hitFace < 0))) {
			lower = numerator / denominator;
			hitFace = face;
		}
		else if (denominator > 0 && numerator < upper * denominator) {
			upper = numerator / denominator;
		}
		if (upper < lower) {
			return false;
		}
	}
	if (hitFace < 0) {
		return false;
	}
	lower = System.Math.max(0, lower);
	writeHit(work, lower, originX + lower * translationX, originY + lower * translationY, originZ + lower * translationZ, shape.normals[hitFace * 3], shape.normals[hitFace * 3 + 1], shape.normals[hitFace * 3 + 2]);
	return true;
}

//==============================================================================
// 광선과 공.
//==============================================================================
/**
 * @param { number } centerX
 * @param { number } centerY
 * @param { number } centerZ
 * @param { number } radius
 * @param { number } originX
 * @param { number } originY
 * @param { number } originZ
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } maximumFraction
 * @param { QueryWork3D } work
 * @returns { boolean }
 */
function rayCastSphere(centerX, centerY, centerZ, radius, originX, originY, originZ, translationX, translationY, translationZ, maximumFraction, work) {
	const offsetX = originX - centerX;
	const offsetY = originY - centerY;
	const offsetZ = originZ - centerZ;
	const excess = offsetX * offsetX + offsetY * offsetY + offsetZ * offsetZ - radius * radius;
	const approach = offsetX * translationX + offsetY * translationY + offsetZ * translationZ;
	const lengthSquared = translationX * translationX + translationY * translationY + translationZ * translationZ;
	if (excess < 0 || approach >= 0 || !(lengthSquared > 0)) {
		return false;
	}
	// 중심에서 광선까지의 가장 가까운 점으로 셈해 멀리서 쏴도 끝자리를 지킨다.
	const nearest = -approach / lengthSquared;
	const nearX = offsetX + nearest * translationX;
	const nearY = offsetY + nearest * translationY;
	const nearZ = offsetZ + nearest * translationZ;
	const remainder = radius * radius - (nearX * nearX + nearY * nearY + nearZ * nearZ);
	if (remainder < 0) {
		return false;
	}
	const fraction = System.Math.max(0, nearest - System.Math.sqrt(remainder / lengthSquared));
	if (fraction > maximumFraction) {
		return false;
	}
	const pointX = originX + fraction * translationX;
	const pointY = originY + fraction * translationY;
	const pointZ = originZ + fraction * translationZ;
	const inverseRadius = 1 / radius;
	writeHit(work, fraction, pointX, pointY, pointZ, (pointX - centerX) * inverseRadius, (pointY - centerY) * inverseRadius, (pointZ - centerZ) * inverseRadius);
	return true;
}

//==============================================================================
// 광선과 캡슐. (두 반구와 옆면 가운데 가장 먼저 맞는 것)
//==============================================================================
/**
 * @param { WorldShape3D } shape
 * @param { number } originX
 * @param { number } originY
 * @param { number } originZ
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } maximumFraction
 * @param { QueryWork3D } work
 * @returns { boolean }
 */
function rayCastCapsule(shape, originX, originY, originZ, translationX, translationY, translationZ, maximumFraction, work) {
	const vertices = shape.vertices;
	const radius = shape.radius;
	const axisX = vertices[3] - vertices[0];
	const axisY = vertices[4] - vertices[1];
	const axisZ = vertices[5] - vertices[2];
	const axisSquared = axisX * axisX + axisY * axisY + axisZ * axisZ;
	const offsetX = originX - vertices[0];
	const offsetY = originY - vertices[1];
	const offsetZ = originZ - vertices[2];
	const offsetAlong = (offsetX * axisX + offsetY * axisY + offsetZ * axisZ) / axisSquared;
	const clamped = System.Math.max(0, System.Math.min(1, offsetAlong));
	const insideX = offsetX - clamped * axisX;
	const insideY = offsetY - clamped * axisY;
	const insideZ = offsetZ - clamped * axisZ;
	if (insideX * insideX + insideY * insideY + insideZ * insideZ < radius * radius) {
		return false;
	}
	let bestFraction = maximumFraction;
	let isHit = false;
	for (let end = 0; end < 2; ++end) {
		const isEndHit = rayCastSphere(vertices[end * 3], vertices[end * 3 + 1], vertices[end * 3 + 2], radius, originX, originY, originZ, translationX, translationY, translationZ, bestFraction, work);
		if (isEndHit) {
			isHit = true;
			bestFraction = work.fraction;
		}
	}

	// 옆면. (축에 수직인 몫만 남겨 원과 맞춘다)
	const translationAlong = (translationX * axisX + translationY * axisY + translationZ * axisZ) / axisSquared;
	const sideX = translationX - translationAlong * axisX;
	const sideY = translationY - translationAlong * axisY;
	const sideZ = translationZ - translationAlong * axisZ;
	const startX = offsetX - offsetAlong * axisX;
	const startY = offsetY - offsetAlong * axisY;
	const startZ = offsetZ - offsetAlong * axisZ;
	const sideSquared = sideX * sideX + sideY * sideY + sideZ * sideZ;
	const approach = startX * sideX + startY * sideY + startZ * sideZ;
	if (!(sideSquared > 0) || approach >= 0) {
		return isHit;
	}
	const nearest = -approach / sideSquared;
	const nearX = startX + nearest * sideX;
	const nearY = startY + nearest * sideY;
	const nearZ = startZ + nearest * sideZ;
	const remainder = radius * radius - (nearX * nearX + nearY * nearY + nearZ * nearZ);
	if (remainder < 0) {
		return isHit;
	}
	const fraction = nearest - System.Math.sqrt(remainder / sideSquared);
	const along = offsetAlong + fraction * translationAlong;
	if (fraction < 0 || fraction > bestFraction || along < 0 || along > 1) {
		return isHit;
	}
	const inverseRadius = 1 / radius;
	writeHit(work, fraction, originX + fraction * translationX, originY + fraction * translationY, originZ + fraction * translationZ, (startX + fraction * sideX) * inverseRadius, (startY + fraction * sideY) * inverseRadius, (startZ + fraction * sideZ) * inverseRadius);
	return true;
}

//==============================================================================
// 옮겨 가는 상자가 스치는 삼각형 찾기. (긴 쓸기는 토막으로 나눠 상자로 찾는다, 번호는 triangleList 에 겹칠 수 있다)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } centerX 쓸 상자의 처음 중심.
 * @param { number } centerY
 * @param { number } centerZ
 * @param { number } extentX
 * @param { number } extentY
 * @param { number } extentZ
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } start 토막의 시작 몫.
 * @param { number } end 토막의 끝 몫.
 * @param { TriangleWork3D } triangle
 */
function querySweptTriangles(data, centerX, centerY, centerZ, extentX, extentY, extentZ, translationX, translationY, translationZ, start, end, triangle) {
	const startX = centerX + start * translationX;
	const startY = centerY + start * translationY;
	const startZ = centerZ + start * translationZ;
	const endX = centerX + end * translationX;
	const endY = centerY + end * translationY;
	const endZ = centerZ + end * translationZ;
	queryShapeTriangles(
		data,
		System.Math.min(startX, endX) - extentX, System.Math.min(startY, endY) - extentY, System.Math.min(startZ, endZ) - extentZ,
		System.Math.max(startX, endX) + extentX, System.Math.max(startY, endY) + extentY, System.Math.max(startZ, endZ) + extentZ,
		triangle
	);
}

//==============================================================================
// 쓸기를 나눌 토막 수와 모양 상자에 드는 구간. (barycentric 자리에 [시작, 끝, 토막 수], 스치지 않으면 거짓)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } centerX
 * @param { number } centerY
 * @param { number } centerZ
 * @param { number } extentX
 * @param { number } extentY
 * @param { number } extentZ
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } maximumFraction
 * @param { Float64Array } target
 * @returns { boolean }
 */
function computeSweepRange(data, centerX, centerY, centerZ, extentX, extentY, extentZ, translationX, translationY, translationZ, maximumFraction, target) {
	const bounds = data.aabb;
	const centers = [centerX, centerY, centerZ];
	const extents = [extentX, extentY, extentZ];
	const translations = [translationX, translationY, translationZ];
	const minimums = [bounds.minX, bounds.minY, bounds.minZ];
	const maximums = [bounds.maxX, bounds.maxY, bounds.maxZ];
	let lower = 0;
	let upper = maximumFraction;
	for (let axis = 0; axis < 3; ++axis) {
		const center = centers[axis];
		const translation = translations[axis];
		const minimum = minimums[axis] - extents[axis];
		const maximum = maximums[axis] + extents[axis];
		if (translation === 0) {
			if (center < minimum || center > maximum) {
				return false;
			}
			continue;
		}
		const first = (minimum - center) / translation;
		const second = (maximum - center) / translation;
		lower = System.Math.max(lower, System.Math.min(first, second));
		upper = System.Math.min(upper, System.Math.max(first, second));
	}
	if (lower > upper) {
		return false;
	}
	// 모양 상자의 긴 변을 여덟로 나눈 길이쯤마다 한 토막.
	const span = upper - lower;
	const length = span * System.Math.sqrt(translationX * translationX + translationY * translationY + translationZ * translationZ);
	const size = System.Math.max(bounds.maxX - bounds.minX, System.Math.max(bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ));
	const count = size > 0 ? System.Math.floor(8 * length / size) + 1 : 1;
	target[0] = lower;
	target[1] = upper;
	target[2] = System.Math.min(16, count);
	return true;
}

//==============================================================================
// 광선과 메시, 높이판. (앞면만, 두 쪽 다 막는 메시는 뒷면도)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { number } originX
 * @param { number } originY
 * @param { number } originZ
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } maximumFraction
 * @param { QueryWork3D } work
 * @returns { boolean }
 */
function rayCastTriangles(data, originX, originY, originZ, translationX, translationY, translationZ, maximumFraction, work) {
	const triangle = work.triangle;
	const isSwept = computeSweepRange(data, originX, originY, originZ, 0, 0, 0, translationX, translationY, translationZ, maximumFraction, triangle.barycentric);
	if (!isSwept) {
		return false;
	}
	const isDoubleSided = data.type === ShapeType3D.triangleMesh && data.mesh.isDoubleSided;
	const rangeStart = triangle.barycentric[0];
	const rangeEnd = triangle.barycentric[1];
	const partCount = triangle.barycentric[2];
	let bestFraction = maximumFraction;
	let isHit = false;
	for (let part = 0; part < partCount; ++part) {
		const partStart = rangeStart + (rangeEnd - rangeStart) * (part / partCount);
		const partEnd = rangeStart + (rangeEnd - rangeStart) * ((part + 1) / partCount);
		querySweptTriangles(data, originX, originY, originZ, TRIANGLE_EDGE_TOLERANCE, TRIANGLE_EDGE_TOLERANCE, TRIANGLE_EDGE_TOLERANCE, translationX, translationY, translationZ, partStart, partEnd, triangle);
		const triangleCount = triangle.triangleList.length;
		for (let listIndex = 0; listIndex < triangleCount; ++listIndex) {
			loadShapeTriangle(data, triangle.triangleList[listIndex], triangle);
			const speed = triangle.normalX * translationX + triangle.normalY * translationY + triangle.normalZ * translationZ;
			if (speed === 0 || (speed > 0 && !isDoubleSided)) {
				continue;
			}
			const height = triangle.normalX * originX + triangle.normalY * originY + triangle.normalZ * originZ - triangle.planeOffset;
			const fraction = -height / speed;
			if (!(fraction >= 0) || fraction > bestFraction || (isHit && fraction === bestFraction)) {
				continue;
			}
			const pointX = originX + fraction * translationX;
			const pointY = originY + fraction * translationY;
			const pointZ = originZ + fraction * translationZ;
			let isInside = true;
			for (let side = 0; side < 3; ++side) {
				const distance = triangle.outwards[side * 3] * (pointX - triangle.vertices[side * 3]) + triangle.outwards[side * 3 + 1] * (pointY - triangle.vertices[side * 3 + 1]) + triangle.outwards[side * 3 + 2] * (pointZ - triangle.vertices[side * 3 + 2]);
				if (distance > TRIANGLE_EDGE_TOLERANCE) {
					isInside = false;
				}
			}
			if (!isInside) {
				continue;
			}
			const sign = speed > 0 ? -1 : 1;
			isHit = true;
			bestFraction = fraction;
			writeHit(work, fraction, pointX, pointY, pointZ, sign * triangle.normalX, sign * triangle.normalY, sign * triangle.normalZ);
		}
		if (isHit && bestFraction <= partEnd) {
			break;
		}
	}
	return isHit;
}

//==============================================================================
// 볼록 모양을 옮기며 모양에 맞닿는 때 찾기. (돌지 않는 쓸기, 처음부터 겹쳤으면 몫 0, isMover 면 더 파고들 때만)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { WorldShape3D } moving
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } maximumFraction
 * @param { number } skin
 * @param { boolean } isMover
 * @param { QueryWork3D } work
 * @returns { boolean }
 */
export function castShapeOnShape(data, moving, translationX, translationY, translationZ, maximumFraction, skin, isMover, work) {
	const result = work.distance;
	if (data.type !== ShapeType3D.triangleMesh && data.type !== ShapeType3D.heightField) {
		const shape = data.worldShape;
		const isHit = castPoints(shape.vertices, shape.vertexCount, moving.vertices, moving.vertexCount, shape.radius + moving.radius, translationX, translationY, translationZ, maximumFraction, skin, isMover, result);
		if (!isHit) {
			return false;
		}
		writeHit(work, result.fraction, result.pointAX + shape.radius * result.normalX, result.pointAY + shape.radius * result.normalY, result.pointAZ + shape.radius * result.normalZ, result.normalX, result.normalY, result.normalZ);
		return true;
	}

	const triangle = work.triangle;
	const isDoubleSided = data.type === ShapeType3D.triangleMesh && data.mesh.isDoubleSided;
	// 모양의 상자.
	let minX = moving.vertices[0];
	let minY = moving.vertices[1];
	let minZ = moving.vertices[2];
	let maxX = minX;
	let maxY = minY;
	let maxZ = minZ;
	for (let index = 1; index < moving.vertexCount; ++index) {
		minX = System.Math.min(minX, moving.vertices[index * 3]);
		minY = System.Math.min(minY, moving.vertices[index * 3 + 1]);
		minZ = System.Math.min(minZ, moving.vertices[index * 3 + 2]);
		maxX = System.Math.max(maxX, moving.vertices[index * 3]);
		maxY = System.Math.max(maxY, moving.vertices[index * 3 + 1]);
		maxZ = System.Math.max(maxZ, moving.vertices[index * 3 + 2]);
	}
	const reach = moving.radius + skin;
	const length = System.Math.sqrt(translationX * translationX + translationY * translationY + translationZ * translationZ);
	const centerX = 0.5 * (minX + maxX);
	const centerY = 0.5 * (minY + maxY);
	const centerZ = 0.5 * (minZ + maxZ);
	const extentX = 0.5 * (maxX - minX) + reach;
	const extentY = 0.5 * (maxY - minY) + reach;
	const extentZ = 0.5 * (maxZ - minZ) + reach;
	const isSwept = computeSweepRange(data, centerX, centerY, centerZ, extentX, extentY, extentZ, translationX, translationY, translationZ, maximumFraction, triangle.barycentric);
	if (!isSwept) {
		return false;
	}
	const rangeStart = triangle.barycentric[0];
	const rangeEnd = triangle.barycentric[1];
	const partCount = triangle.barycentric[2];
	let bestFraction = maximumFraction;
	let isHit = false;
	for (let part = 0; part < partCount; ++part) {
		const partStart = rangeStart + (rangeEnd - rangeStart) * (part / partCount);
		const partEnd = rangeStart + (rangeEnd - rangeStart) * ((part + 1) / partCount);
		querySweptTriangles(data, centerX, centerY, centerZ, extentX, extentY, extentZ, translationX, translationY, translationZ, partStart, partEnd, triangle);
		const triangleCount = triangle.triangleList.length;
		for (let listIndex = 0; listIndex < triangleCount; ++listIndex) {
			loadShapeTriangle(data, triangle.triangleList[listIndex], triangle);
			const speed = triangle.normalX * translationX + triangle.normalY * translationY + triangle.normalZ * translationZ;
			const height = triangle.normalX * moving.centerX + triangle.normalY * moving.centerY + triangle.normalZ * moving.centerZ - triangle.planeOffset;
			if (!isDoubleSided && (height < 0 || speed > 0)) {
				continue;
			}
			const isTriangleHit = castPoints(triangle.vertices, 3, moving.vertices, moving.vertexCount, moving.radius, translationX, translationY, translationZ, bestFraction, skin, isMover, result);
			if (!isTriangleHit || (isHit && result.fraction >= bestFraction)) {
				continue;
			}
			let normalX = result.normalX;
			let normalY = result.normalY;
			let normalZ = result.normalZ;
			// 안쪽 모서리에 맞은 기운 법선은 면 법선으로.
			if (height >= 0 && (isMover || result.fraction > 0)) {
				const isAllowed = isTriangleNormalAllowed(triangle, normalX, normalY, normalZ);
				if (!isAllowed) {
					normalX = triangle.normalX;
					normalY = triangle.normalY;
					normalZ = triangle.normalZ;
					// 면을 따라 옮기는 중이면 안쪽 모서리는 막지 않는다.
					if (isMover && !(-speed > MOVER_APPROACH * length)) {
						continue;
					}
				}
			}
			isHit = true;
			bestFraction = result.fraction;
			writeHit(work, result.fraction, result.pointAX, result.pointAY, result.pointAZ, normalX, normalY, normalZ);
		}
		if (isHit && bestFraction <= partEnd) {
			break;
		}
	}
	return isHit;
}

//==============================================================================
// 볼록 모양이 모양과 겹치는지. (닿기만 한 것은 겹친 것이 아니다, 메시와 높이판은 겉면을 가로지를 때)
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { WorldShape3D } shape
 * @param { number } minX 겹쳐 볼 모양의 월드 상자.
 * @param { number } minY
 * @param { number } minZ
 * @param { number } maxX
 * @param { number } maxY
 * @param { number } maxZ
 * @param { QueryWork3D } work
 * @returns { boolean }
 */
export function isShapeOverlapped(data, shape, minX, minY, minZ, maxX, maxY, maxZ, work) {
	const result = work.distance;
	if (data.type !== ShapeType3D.triangleMesh && data.type !== ShapeType3D.heightField) {
		const other = data.worldShape;
		computeDistance(other.vertices, other.vertexCount, shape.vertices, shape.vertexCount, 0, 0, 0, result);
		const radius = other.radius + shape.radius;
		return radius > 0 ? result.distance < radius : result.distance === 0;
	}
	const triangle = work.triangle;
	queryShapeTriangles(data, minX, minY, minZ, maxX, maxY, maxZ, triangle);
	const triangleCount = triangle.triangleList.length;
	for (let listIndex = 0; listIndex < triangleCount; ++listIndex) {
		loadShapeTriangle(data, triangle.triangleList[listIndex], triangle);
		computeDistance(triangle.vertices, 3, shape.vertices, shape.vertexCount, 0, 0, 0, result);
		const isInside = shape.radius > 0 ? result.distance < shape.radius : result.distance === 0;
		if (isInside) {
			return true;
		}
	}
	return false;
}


//==============================================================================
// 볼록 모양이 모양에 겹친 깊이와 밀어낼 방향. (겹쳤으면 참, work 의 fraction 에 깊이, normal 에 모양의 바깥 방향, point 에 모양 위의 점)
// - 메시와 높이판은 가장 깊은 삼각형 하나다. 중심이 뒤로 넘어간 삼각형은 두 쪽 다 막는 메시가 아니면 보지 않는다.
//==============================================================================
/**
 * @param { ShapeData3D } data
 * @param { WorldShape3D } shape
 * @param { number } minX 겹쳐 볼 모양의 월드 상자.
 * @param { number } minY
 * @param { number } minZ
 * @param { number } maxX
 * @param { number } maxY
 * @param { number } maxZ
 * @param { QueryWork3D } work
 * @returns { boolean }
 */
export function computeShapePenetration(data, shape, minX, minY, minZ, maxX, maxY, maxZ, work) {
	const result = work.distance;
	if (data.type !== ShapeType3D.triangleMesh && data.type !== ShapeType3D.heightField) {
		const other = data.worldShape;
		computeDistance(other.vertices, other.vertexCount, shape.vertices, shape.vertexCount, 0, 0, 0, result);
		const radius = other.radius + shape.radius;
		if (result.distance >= radius) {
			return false;
		}
		if (result.distance > 0) {
			writeHit(work, radius - result.distance, result.pointAX + other.radius * result.normalX, result.pointAY + other.radius * result.normalY, result.pointAZ + other.radius * result.normalZ, result.normalX, result.normalY, result.normalZ);
			return true;
		}
		// 뼈대까지 겹쳤으면 가장 얕은 면으로, 면이 없는 모양이면 중심에서 멀어지는 쪽으로.
		let bestSeparation = -System.Number.MAX_VALUE;
		let normalX = shape.centerX - other.centerX;
		let normalY = shape.centerY - other.centerY;
		let normalZ = shape.centerZ - other.centerZ;
		for (let face = 0; face < other.hull.faceCount; ++face) {
			const separation = projectMinimum(shape, other.normals[face * 3], other.normals[face * 3 + 1], other.normals[face * 3 + 2]) - other.offsets[face];
			if (separation > bestSeparation) {
				bestSeparation = separation;
				normalX = other.normals[face * 3];
				normalY = other.normals[face * 3 + 1];
				normalZ = other.normals[face * 3 + 2];
			}
		}
		if (other.hull.faceCount === 0) {
			bestSeparation = 0;
			const length = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
			if (length > 0) {
				normalX = normalX / length;
				normalY = normalY / length;
				normalZ = normalZ / length;
			}
			else {
				normalY = 1;
			}
		}
		writeHit(work, radius - bestSeparation, result.pointAX, result.pointAY, result.pointAZ, normalX, normalY, normalZ);
		return true;
	}

	const triangle = work.triangle;
	const isDoubleSided = data.type === ShapeType3D.triangleMesh && data.mesh.isDoubleSided;
	queryShapeTriangles(data, minX, minY, minZ, maxX, maxY, maxZ, triangle);
	const triangleCount = triangle.triangleList.length;
	let bestDepth = 0;
	for (let listIndex = 0; listIndex < triangleCount; ++listIndex) {
		loadShapeTriangle(data, triangle.triangleList[listIndex], triangle);
		const height = triangle.normalX * shape.centerX + triangle.normalY * shape.centerY + triangle.normalZ * shape.centerZ - triangle.planeOffset;
		if (height < 0 && !isDoubleSided) {
			continue;
		}
		computeDistance(triangle.vertices, 3, shape.vertices, shape.vertexCount, 0, 0, 0, result);
		if (result.distance >= shape.radius) {
			continue;
		}
		const sign = height < 0 ? -1 : 1;
		let normalX = result.normalX;
		let normalY = result.normalY;
		let normalZ = result.normalZ;
		let depth = shape.radius - result.distance;
		if (result.distance === 0) {
			// 뼈대가 면을 가로지르면 면 법선으로 다 빠져나올 만큼.
			normalX = sign * triangle.normalX;
			normalY = sign * triangle.normalY;
			normalZ = sign * triangle.normalZ;
			depth = shape.radius - (projectMinimum(shape, normalX, normalY, normalZ) - sign * triangle.planeOffset);
		}
		else if (height >= 0) {
			const isAllowed = isTriangleNormalAllowed(triangle, normalX, normalY, normalZ);
			if (!isAllowed) {
				normalX = triangle.normalX;
				normalY = triangle.normalY;
				normalZ = triangle.normalZ;
			}
		}
		if (depth > bestDepth) {
			bestDepth = depth;
			writeHit(work, depth, result.pointAX, result.pointAY, result.pointAZ, normalX, normalY, normalZ);
		}
	}
	return bestDepth > 0;
}

//==============================================================================
// 몸 하나가 걸음 동안 움직인 길. (질량 중심과 돌림의 처음과 끝)
//==============================================================================
export class BodySweep3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.localCenterX = 0;
		this.localCenterY = 0;
		this.localCenterZ = 0;
		this.startX = 0;
		this.startY = 0;
		this.startZ = 0;
		this.endX = 0;
		this.endY = 0;
		this.endZ = 0;
		this.startRotation = new System.Float64Array(4);
		this.endRotation = new System.Float64Array(4);
		this.angle = 0; // 걸음 동안 돈 각도의 넉넉한 어림.
	}
}

//==============================================================================
// 그 몫에서 모양의 꼭짓점을 셈하기. (자리는 곧게, 돌림은 섞어 길이를 맞춘다)
//==============================================================================
/**
 * @param { BodySweep3D } sweep
 * @param { number } fraction
 * @param { Float64Array } localVertices
 * @param { number } vertexCount
 * @param { Float64Array } target
 */
function moveSweptVertices(sweep, fraction, localVertices, vertexCount, target) {
	const start = sweep.startRotation;
	const end = sweep.endRotation;
	const rest = 1 - fraction;
	let x = rest * start[0] + fraction * end[0];
	let y = rest * start[1] + fraction * end[1];
	let z = rest * start[2] + fraction * end[2];
	let w = rest * start[3] + fraction * end[3];
	const scale = 1 / System.Math.sqrt(x * x + y * y + z * z + w * w);
	x = x * scale;
	y = y * scale;
	z = z * scale;
	w = w * scale;
	const centerX = rest * sweep.startX + fraction * sweep.endX;
	const centerY = rest * sweep.startY + fraction * sweep.endY;
	const centerZ = rest * sweep.startZ + fraction * sweep.endZ;
	for (let index = 0; index < vertexCount; ++index) {
		const localX = localVertices[index * 3] - sweep.localCenterX;
		const localY = localVertices[index * 3 + 1] - sweep.localCenterY;
		const localZ = localVertices[index * 3 + 2] - sweep.localCenterZ;
		const crossX = 2 * (y * localZ - z * localY);
		const crossY = 2 * (z * localX - x * localZ);
		const crossZ = 2 * (x * localY - y * localX);
		target[index * 3] = localX + w * crossX + (y * crossZ - z * crossY) + centerX;
		target[index * 3 + 1] = localY + w * crossY + (z * crossX - x * crossZ) + centerY;
		target[index * 3 + 2] = localZ + w * crossZ + (x * crossY - y * crossX) + centerZ;
	}
}

//==============================================================================
// 움직이는 볼록 모양이 멈춘 점 무리에 맞닿는 때. (보수적 전진, 닿지 않으면 maximumFraction)
// - 처음부터 닿아 있으면 모양 속의 작은 공(중심, coreRadius 의 반)만 뚫지 않게 본다.
//==============================================================================
/**
 * @param { Float64Array } vertices 멈춘 쪽의 점.
 * @param { number } vertexCount
 * @param { number } radius 멈춘 쪽의 반지름.
 * @param { WorldShape3D } moving
 * @param { BodySweep3D } sweep
 * @param { number } extent 질량 중심에서 움직이는 모양의 가장 먼 곳까지.
 * @param { number } coreRadius 움직이는 모양 속에 드는 공의 반지름.
 * @param { number } target 이만큼 떨어진 데서 멈춘다.
 * @param { number } maximumFraction
 * @param { QueryWork3D } work
 * @returns { number }
 */
function computeTimeOfImpact(vertices, vertexCount, radius, moving, sweep, extent, coreRadius, target, maximumFraction, work) {
	const localVertices = moving.hull.vertices;
	const movingCount = moving.vertexCount;
	if (work.moved.length < movingCount * 3) {
		work.moved = new System.Float64Array(movingCount * 3);
	}
	const result = work.distance;
	const pathX = sweep.endX - sweep.startX;
	const pathY = sweep.endY - sweep.startY;
	const pathZ = sweep.endZ - sweep.startZ;
	const totalRadius = radius + moving.radius;
	const turnDistance = sweep.angle * extent;
	let fraction = 0;
	for (let iteration = 0; iteration < MAXIMUM_IMPACT_ITERATIONS; ++iteration) {
		moveSweptVertices(sweep, fraction, localVertices, movingCount, work.moved);
		computeDistance(vertices, vertexCount, work.moved, movingCount, 0, 0, 0, result);
		const separation = result.distance - totalRadius;
		if (separation <= 1.5 * target) {
			if (iteration > 0) {
				return fraction;
			}
			// 처음부터 닿아 있다. (구르거나 미끄러지는 중이면 막지 않는다)
			work.moved[0] = moving.localCenterX;
			work.moved[1] = moving.localCenterY;
			work.moved[2] = moving.localCenterZ;
			const center = work.triangle.scratchNormal;
			const centerEnd = work.triangle.scratchNeighbor;
			moveSweptVertices(sweep, 0, work.moved, 1, center);
			moveSweptVertices(sweep, 1, work.moved, 1, centerEnd);
			const coreX = centerEnd[0] - center[0];
			const coreY = centerEnd[1] - center[1];
			const coreZ = centerEnd[2] - center[2];
			const coreDistance = radius + 0.5 * coreRadius;
			computeDistance(vertices, vertexCount, center, 1, 0, 0, 0, result);
			if (result.distance <= coreDistance) {
				// 작은 공까지 파고든 채 더 들어가려 하면 그 자리에 세운다. (중심이 넘어갔으면 막지 않는다)
				const isEntering = result.distance > 0 && result.normalX * coreX + result.normalY * coreY + result.normalZ * coreZ < 0;
				return isEntering ? 0 : maximumFraction;
			}
			const isHit = castPoints(vertices, vertexCount, center, 1, coreDistance, coreX, coreY, coreZ, maximumFraction, target, false, result);
			return isHit ? result.fraction : maximumFraction;
		}
		const speed = -(result.normalX * pathX + result.normalY * pathY + result.normalZ * pathZ) + turnDistance;
		if (!(speed > 0)) {
			return maximumFraction;
		}
		fraction = fraction + (separation - target) / speed;
		if (fraction >= maximumFraction) {
			return maximumFraction;
		}
	}
	return fraction;
}

//==============================================================================
// 움직이는 볼록 모양이 모양에 맞닿는 때. (닿지 않으면 maximumFraction)
//==============================================================================
/**
 * @param { ShapeData3D } data 멈춘 쪽.
 * @param { WorldShape3D } moving
 * @param { BodySweep3D } sweep
 * @param { number } extent
 * @param { number } coreRadius
 * @param { number } target
 * @param { number } maximumFraction
 * @param { number } minX 움직이는 모양이 지나는 월드 상자.
 * @param { number } minY
 * @param { number } minZ
 * @param { number } maxX
 * @param { number } maxY
 * @param { number } maxZ
 * @param { QueryWork3D } work
 * @returns { number }
 */
export function computeShapeImpact(data, moving, sweep, extent, coreRadius, target, maximumFraction, minX, minY, minZ, maxX, maxY, maxZ, work) {
	if (data.type !== ShapeType3D.triangleMesh && data.type !== ShapeType3D.heightField) {
		const shape = data.worldShape;
		return computeTimeOfImpact(shape.vertices, shape.vertexCount, shape.radius, moving, sweep, extent, coreRadius, target, maximumFraction, work);
	}
	const triangle = work.triangle;
	const isDoubleSided = data.type === ShapeType3D.triangleMesh && data.mesh.isDoubleSided;
	queryShapeTriangles(data, minX, minY, minZ, maxX, maxY, maxZ, triangle);
	const triangleCount = triangle.triangleList.length;
	const triangleVertices = new System.Float64Array(9);
	let bestFraction = maximumFraction;
	for (let listIndex = 0; listIndex < triangleCount; ++listIndex) {
		loadShapeTriangle(data, triangle.triangleList[listIndex], triangle);
		// 중심이 걸음 뒤에도 앞면에서 충분히 떨어져 있으면 뚫을 수 없다.
		const startHeight = triangle.normalX * sweep.startX + triangle.normalY * sweep.startY + triangle.normalZ * sweep.startZ - triangle.planeOffset;
		const endHeight = triangle.normalX * sweep.endX + triangle.normalY * sweep.endY + triangle.normalZ * sweep.endZ - triangle.planeOffset;
		if (!isDoubleSided && startHeight < 0) {
			continue;
		}
		if ((startHeight >= 0 && endHeight >= 0.75 * coreRadius) || (startHeight < 0 && endHeight <= -0.75 * coreRadius)) {
			continue;
		}
		for (let index = 0; index < 9; ++index) {
			triangleVertices[index] = triangle.vertices[index];
		}
		bestFraction = computeTimeOfImpact(triangleVertices, 3, 0, moving, sweep, extent, coreRadius, target, bestFraction, work);
	}
	return bestFraction;
}
