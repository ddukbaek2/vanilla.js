//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";


//==============================================================================
// 볼록 점 무리 사이의 거리와 쓸기. (안에서 쓴다, 공개 API 아님)
// - 거리는 GJK 다. (Gilbert, Johnson, Keerthi 1988, 심플렉스마다 원점에 가장 가까운 부분을 보로노이 영역으로 고른다)
//   공은 점 하나, 캡슐은 점 둘, 상자와 다면체는 꼭짓점, 메시는 삼각형의 세 점이고 반지름은 쓰는 쪽이 뺀다.
// - 쓸기는 보수적 전진이다. 옮기는 동안의 거리는 시간에 대해 볼록해서, 거리를 다가가는 속력으로 나눈 만큼 나아가기를 되풀이하면 지나치지 않고 맞닿는 때에 모인다.
// - 러스트 vanilla-engine 의 physics3d::distance3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// GJK 가 도는 최대 수.
const MAXIMUM_DISTANCE_ITERATIONS = 48;
// 쓸기가 도는 최대 수.
const MAXIMUM_CAST_ITERATIONS = 48;
// 쓸기가 맞닿았다고 보는 남은 거리의 비율. (목표 거리에 대한)
const CAST_TOLERANCE = 0.0000001;
// 사면체가 납작하다고 보는 높이의 제곱. (가장 먼 점까지의 거리의 제곱에 대한 비율, 반올림 오차의 백 배쯤)
const FLAT_TETRAHEDRON_TOLERANCE = 1e-28;
// 이미 닿은 채 옮길 때, 다가가는 속력이 옮기는 빠르기의 이 비율을 넘어야 막는다.
export const MOVER_APPROACH = 0.000001;
// 사면체의 네 면. (면마다 세 점과 맞은편 점)
const TETRAHEDRON_FACES = [0, 1, 2, 3, 0, 2, 3, 1, 0, 3, 1, 2, 1, 3, 2, 0];


//==============================================================================
// 거리 셈의 자리와 답.
//==============================================================================
export class DistanceWork3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.count = 0;
		this.pointsA = new System.Float64Array(12);
		this.pointsB = new System.Float64Array(12);
		this.points = new System.Float64Array(12);
		this.weights = new System.Float64Array(4);
		this.indexA = new System.Int32Array(4);
		this.indexB = new System.Int32Array(4);
		this.barycentric = new System.Float64Array(3);
		this.bestBarycentric = new System.Float64Array(3);
		// 답.
		this.distance = 0;
		this.normalX = 0;
		this.normalY = 0;
		this.normalZ = 0;
		this.pointAX = 0;
		this.pointAY = 0;
		this.pointAZ = 0;
		this.pointBX = 0;
		this.pointBY = 0;
		this.pointBZ = 0;
		// 쓸기 답.
		this.fraction = 0;
	}
}

//==============================================================================
// 삼각형에서 원점에 가장 가까운 점의 무게중심 좌표. (target 세 값에 쓴다)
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
 * @param { Float64Array } target
 */
export function computeTriangleBarycentric(aX, aY, aZ, bX, bY, bZ, cX, cY, cZ, target) {
	const abX = bX - aX;
	const abY = bY - aY;
	const abZ = bZ - aZ;
	const acX = cX - aX;
	const acY = cY - aY;
	const acZ = cZ - aZ;
	const d1 = -(abX * aX + abY * aY + abZ * aZ);
	const d2 = -(acX * aX + acY * aY + acZ * aZ);
	if (d1 <= 0 && d2 <= 0) {
		target[0] = 1;
		target[1] = 0;
		target[2] = 0;
		return;
	}
	const d3 = -(abX * bX + abY * bY + abZ * bZ);
	const d4 = -(acX * bX + acY * bY + acZ * bZ);
	if (d3 >= 0 && d4 <= d3) {
		target[0] = 0;
		target[1] = 1;
		target[2] = 0;
		return;
	}
	const areaC = d1 * d4 - d3 * d2;
	if (areaC <= 0 && d1 >= 0 && d3 <= 0) {
		const ratio = d1 / (d1 - d3);
		target[0] = 1 - ratio;
		target[1] = ratio;
		target[2] = 0;
		return;
	}
	const d5 = -(abX * cX + abY * cY + abZ * cZ);
	const d6 = -(acX * cX + acY * cY + acZ * cZ);
	if (d6 >= 0 && d5 <= d6) {
		target[0] = 0;
		target[1] = 0;
		target[2] = 1;
		return;
	}
	const areaB = d5 * d2 - d1 * d6;
	if (areaB <= 0 && d2 >= 0 && d6 <= 0) {
		const ratio = d2 / (d2 - d6);
		target[0] = 1 - ratio;
		target[1] = 0;
		target[2] = ratio;
		return;
	}
	const areaA = d3 * d6 - d5 * d4;
	if (areaA <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
		const ratio = (d4 - d3) / ((d4 - d3) + (d5 - d6));
		target[0] = 0;
		target[1] = 1 - ratio;
		target[2] = ratio;
		return;
	}
	const inverseArea = 1 / (areaA + areaB + areaC);
	target[1] = areaB * inverseArea;
	target[2] = areaC * inverseArea;
	target[0] = 1 - target[1] - target[2];
}

//==============================================================================
// 심플렉스에서 원점에 가장 가까운 부분만 남기기. (넷이 원점을 감싸면 넷 그대로)
// - 네 점이 한 평면이면(상자의 면끼리 마주 본 때) 안팎을 가를 수 없어 네 면을 모두 견준다. 반올림 오차의 부호를 믿으면 가까운 면을 건너뛴다.
//==============================================================================
/**
 * @param { DistanceWork3D } work
 * @param { number } largestSquared 지금까지 본 가장 먼 점까지의 거리의 제곱.
 */
function reduceSimplex(work, largestSquared) {
	const points = work.points;
	if (work.count === 1) {
		work.weights[0] = 1;
		return;
	}
	if (work.count === 2) {
		const edgeX = points[3] - points[0];
		const edgeY = points[4] - points[1];
		const edgeZ = points[5] - points[2];
		const lengthSquared = edgeX * edgeX + edgeY * edgeY + edgeZ * edgeZ;
		const projection = -(edgeX * points[0] + edgeY * points[1] + edgeZ * points[2]);
		if (projection <= 0 || !(lengthSquared > 0)) {
			keepSimplexPoints(work, 0, -1, -1, 1, 0, 0);
			return;
		}
		if (projection >= lengthSquared) {
			keepSimplexPoints(work, 1, -1, -1, 1, 0, 0);
			return;
		}
		const ratio = projection / lengthSquared;
		work.weights[0] = 1 - ratio;
		work.weights[1] = ratio;
		return;
	}
	if (work.count === 3) {
		computeTriangleBarycentric(points[0], points[1], points[2], points[3], points[4], points[5], points[6], points[7], points[8], work.barycentric);
		const weight0 = work.barycentric[0];
		const weight1 = work.barycentric[1];
		const weight2 = work.barycentric[2];
		keepSimplexPoints(work, 0, 1, 2, weight0, weight1, weight2);
		return;
	}

	// 사면체. (원점이 바깥인 면마다 가장 가까운 점을 견준다)
	let bestDistance = System.Number.MAX_VALUE;
	let bestFace = -1;
	for (let face = 0; face < 4; ++face) {
		const first = TETRAHEDRON_FACES[face * 4];
		const second = TETRAHEDRON_FACES[face * 4 + 1];
		const third = TETRAHEDRON_FACES[face * 4 + 2];
		const opposite = TETRAHEDRON_FACES[face * 4 + 3];
		const aX = points[first * 3];
		const aY = points[first * 3 + 1];
		const aZ = points[first * 3 + 2];
		const bX = points[second * 3];
		const bY = points[second * 3 + 1];
		const bZ = points[second * 3 + 2];
		const cX = points[third * 3];
		const cY = points[third * 3 + 1];
		const cZ = points[third * 3 + 2];
		const normalX = (bY - aY) * (cZ - aZ) - (bZ - aZ) * (cY - aY);
		const normalY = (bZ - aZ) * (cX - aX) - (bX - aX) * (cZ - aZ);
		const normalZ = (bX - aX) * (cY - aY) - (bY - aY) * (cX - aX);
		const originSide = -(normalX * aX + normalY * aY + normalZ * aZ);
		const oppositeSide = normalX * (points[opposite * 3] - aX) + normalY * (points[opposite * 3 + 1] - aY) + normalZ * (points[opposite * 3 + 2] - aZ);
		const isFlat = oppositeSide * oppositeSide <= FLAT_TETRAHEDRON_TOLERANCE * largestSquared * (normalX * normalX + normalY * normalY + normalZ * normalZ);
		if (!isFlat && originSide * oppositeSide > 0) {
			continue;
		}
		computeTriangleBarycentric(aX, aY, aZ, bX, bY, bZ, cX, cY, cZ, work.barycentric);
		const closestX = work.barycentric[0] * aX + work.barycentric[1] * bX + work.barycentric[2] * cX;
		const closestY = work.barycentric[0] * aY + work.barycentric[1] * bY + work.barycentric[2] * cY;
		const closestZ = work.barycentric[0] * aZ + work.barycentric[1] * bZ + work.barycentric[2] * cZ;
		const distanceSquared = closestX * closestX + closestY * closestY + closestZ * closestZ;
		if (distanceSquared < bestDistance) {
			bestDistance = distanceSquared;
			bestFace = face;
			work.bestBarycentric[0] = work.barycentric[0];
			work.bestBarycentric[1] = work.barycentric[1];
			work.bestBarycentric[2] = work.barycentric[2];
		}
	}
	if (bestFace < 0) {
		return;
	}
	const weight0 = work.bestBarycentric[0];
	const weight1 = work.bestBarycentric[1];
	const weight2 = work.bestBarycentric[2];
	keepSimplexPoints(work, TETRAHEDRON_FACES[bestFace * 4], TETRAHEDRON_FACES[bestFace * 4 + 1], TETRAHEDRON_FACES[bestFace * 4 + 2], weight0, weight1, weight2);
}

//==============================================================================
// 심플렉스에서 고른 점만 앞으로 모으기. (무게가 0 인 점과 -1 은 뺀다)
//==============================================================================
/**
 * @param { DistanceWork3D } work
 * @param { number } first
 * @param { number } second
 * @param { number } third
 * @param { number } weight0
 * @param { number } weight1
 * @param { number } weight2
 */
function keepSimplexPoints(work, first, second, third, weight0, weight1, weight2) {
	// 원래 차례(번호가 작은 것부터)로 모아야 덮어쓰지 않는다.
	let count = 0;
	for (let slot = 0; slot < 4; ++slot) {
		let weight = 0;
		if (slot === first) {
			weight = weight0;
		}
		else if (slot === second) {
			weight = weight1;
		}
		else if (slot === third) {
			weight = weight2;
		}
		if (!(weight > 0)) {
			continue;
		}
		if (count !== slot) {
			for (let axis = 0; axis < 3; ++axis) {
				work.pointsA[count * 3 + axis] = work.pointsA[slot * 3 + axis];
				work.pointsB[count * 3 + axis] = work.pointsB[slot * 3 + axis];
				work.points[count * 3 + axis] = work.points[slot * 3 + axis];
			}
			work.indexA[count] = work.indexA[slot];
			work.indexB[count] = work.indexB[slot];
		}
		work.weights[count] = weight;
		count += 1;
	}
	work.count = count;
}

//==============================================================================
// 방향으로 가장 먼 점의 번호.
//==============================================================================
/**
 * @param { Float64Array } vertices
 * @param { number } vertexCount
 * @param { number } directionX
 * @param { number } directionY
 * @param { number } directionZ
 * @returns { number }
 */
export function findSupport(vertices, vertexCount, directionX, directionY, directionZ) {
	let bestIndex = 0;
	let bestValue = vertices[0] * directionX + vertices[1] * directionY + vertices[2] * directionZ;
	for (let index = 1; index < vertexCount; ++index) {
		const value = vertices[index * 3] * directionX + vertices[index * 3 + 1] * directionY + vertices[index * 3 + 2] * directionZ;
		if (value > bestValue) {
			bestValue = value;
			bestIndex = index;
		}
	}
	return bestIndex;
}

//==============================================================================
// 두 점 무리의 거리. (겹치면 distance 가 0, B 는 offset 만큼 옮겨 본다)
// - 답은 work 의 distance, normal(A 에서 B 로), pointA, pointB 다. 겹쳤을 때 normal 은 0 이다.
//==============================================================================
/**
 * @param { Float64Array } verticesA
 * @param { number } vertexCountA
 * @param { Float64Array } verticesB
 * @param { number } vertexCountB
 * @param { number } offsetX
 * @param { number } offsetY
 * @param { number } offsetZ
 * @param { DistanceWork3D } work
 */
export function computeDistance(verticesA, vertexCountA, verticesB, vertexCountB, offsetX, offsetY, offsetZ, work) {
	work.count = 0;
	let supportA = 0;
	let supportB = 0;
	let largestSquared = 0;
	let closestX = 0;
	let closestY = 0;
	let closestZ = 0;
	let closestSquared = 0;
	let isOverlapped = false;
	for (let iteration = 0; iteration < MAXIMUM_DISTANCE_ITERATIONS; ++iteration) {
		const slot = work.count;
		const base = slot * 3;
		work.indexA[slot] = supportA;
		work.indexB[slot] = supportB;
		for (let axis = 0; axis < 3; ++axis) {
			work.pointsA[base + axis] = verticesA[supportA * 3 + axis];
			work.pointsB[base + axis] = verticesB[supportB * 3 + axis];
		}
		work.pointsB[base] += offsetX;
		work.pointsB[base + 1] += offsetY;
		work.pointsB[base + 2] += offsetZ;
		const newX = work.pointsA[base] - work.pointsB[base];
		const newY = work.pointsA[base + 1] - work.pointsB[base + 1];
		const newZ = work.pointsA[base + 2] - work.pointsB[base + 2];
		work.points[base] = newX;
		work.points[base + 1] = newY;
		work.points[base + 2] = newZ;
		work.count = slot + 1;
		largestSquared = System.Math.max(largestSquared, newX * newX + newY * newY + newZ * newZ);

		reduceSimplex(work, largestSquared);
		if (work.count === 4) {
			isOverlapped = true;
			break;
		}
		closestX = 0;
		closestY = 0;
		closestZ = 0;
		for (let index = 0; index < work.count; ++index) {
			closestX += work.weights[index] * work.points[index * 3];
			closestY += work.weights[index] * work.points[index * 3 + 1];
			closestZ += work.weights[index] * work.points[index * 3 + 2];
		}
		const previousSquared = closestSquared;
		closestSquared = closestX * closestX + closestY * closestY + closestZ * closestZ;
		if (closestSquared <= 1e-22 * largestSquared) {
			isOverlapped = true;
			break;
		}
		if (iteration > 0 && closestSquared >= previousSquared) {
			// 더 가까워지지 않으면 남은 것은 반올림 오차다.
			break;
		}

		// 원점 쪽으로 더 나아갈 점. (A - B 에서 -closest 방향의 끝)
		supportA = findSupport(verticesA, vertexCountA, -closestX, -closestY, -closestZ);
		supportB = findSupport(verticesB, vertexCountB, closestX, closestY, closestZ);
		let isDuplicate = false;
		for (let index = 0; index < work.count; ++index) {
			if (work.indexA[index] === supportA && work.indexB[index] === supportB) {
				isDuplicate = true;
			}
		}
		if (isDuplicate) {
			break;
		}
		const nextX = verticesA[supportA * 3] - (verticesB[supportB * 3] + offsetX);
		const nextY = verticesA[supportA * 3 + 1] - (verticesB[supportB * 3 + 1] + offsetY);
		const nextZ = verticesA[supportA * 3 + 2] - (verticesB[supportB * 3 + 2] + offsetZ);
		const progress = closestSquared - (closestX * nextX + closestY * nextY + closestZ * nextZ);
		if (progress <= 1e-13 * closestSquared) {
			break;
		}
	}

	let pointAX = 0;
	let pointAY = 0;
	let pointAZ = 0;
	let pointBX = 0;
	let pointBY = 0;
	let pointBZ = 0;
	const pointCount = work.count;
	for (let index = 0; index < pointCount; ++index) {
		const weight = pointCount === 4 ? 0.25 : work.weights[index];
		pointAX += weight * work.pointsA[index * 3];
		pointAY += weight * work.pointsA[index * 3 + 1];
		pointAZ += weight * work.pointsA[index * 3 + 2];
		pointBX += weight * work.pointsB[index * 3];
		pointBY += weight * work.pointsB[index * 3 + 1];
		pointBZ += weight * work.pointsB[index * 3 + 2];
	}
	work.pointAX = pointAX;
	work.pointAY = pointAY;
	work.pointAZ = pointAZ;
	work.pointBX = pointBX;
	work.pointBY = pointBY;
	work.pointBZ = pointBZ;
	if (isOverlapped) {
		work.distance = 0;
		work.normalX = 0;
		work.normalY = 0;
		work.normalZ = 0;
		return;
	}
	const distance = System.Math.sqrt(closestSquared);
	work.distance = distance;
	work.normalX = -closestX / distance;
	work.normalY = -closestY / distance;
	work.normalZ = -closestZ / distance;
}

//==============================================================================
// B 를 옮기며 A 에 맞닿는 때 찾기. (맞으면 참, 돌지 않는 쓸기)
// - radius 는 두 모양의 반지름 합이다. 답은 work 의 fraction, normal(A 의 바깥쪽), pointA(A 점 무리 위의 점)다.
// - 처음부터 겹쳤으면 fraction 0, normal 은 옮기는 방향의 반대다. 닿기만 했으면 다가갈 때만 맞은 것으로 친다.
//==============================================================================
/**
 * @param { Float64Array } verticesA
 * @param { number } vertexCountA
 * @param { Float64Array } verticesB
 * @param { number } vertexCountB
 * @param { number } radius
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } translationZ
 * @param { number } maximumFraction
 * @param { number } skin 반지름이 없는 두 모양이 다가가 멈추는 얇은 거리.
 * @param { boolean } isMover 참이면 이미 닿았거나 겹친 것은 더 파고들 때만 막고, 법선은 진짜 법선이다. (걸어 다니는 모양)
 * @param { DistanceWork3D } work
 * @returns { boolean }
 */
export function castPoints(verticesA, vertexCountA, verticesB, vertexCountB, radius, translationX, translationY, translationZ, maximumFraction, skin, isMover, work) {
	const target = System.Math.max(radius, skin);
	const tolerance = CAST_TOLERANCE * target;
	let fraction = 0;
	for (let iteration = 0; iteration < MAXIMUM_CAST_ITERATIONS; ++iteration) {
		computeDistance(verticesA, vertexCountA, verticesB, vertexCountB, fraction * translationX, fraction * translationY, fraction * translationZ, work);
		const distance = work.distance;
		const approach = -(work.normalX * translationX + work.normalY * translationY + work.normalZ * translationZ);
		if (iteration === 0 && isMover && distance <= target + tolerance) {
			const length = System.Math.sqrt(translationX * translationX + translationY * translationY + translationZ * translationZ);
			work.fraction = 0;
			return approach > MOVER_APPROACH * length;
		}
		if (iteration === 0 && !isMover) {
			const contactDistance = radius > 0 ? radius - 0.0001 * radius : 0;
			if (distance <= contactDistance) {
				const length = System.Math.sqrt(translationX * translationX + translationY * translationY + translationZ * translationZ);
				work.fraction = 0;
				work.normalX = length > 0 ? -translationX / length : 0;
				work.normalY = length > 0 ? -translationY / length : 0;
				work.normalZ = length > 0 ? -translationZ / length : 0;
				return true;
			}
		}
		if (!(approach > 0)) {
			return false;
		}
		const remaining = distance - target;
		if (remaining <= tolerance || iteration === MAXIMUM_CAST_ITERATIONS - 1) {
			if (radius <= 0) {
				fraction = fraction + distance / approach;
			}
			else {
				fraction = fraction + System.Math.max(0, remaining) / approach;
			}
			if (fraction > maximumFraction) {
				return false;
			}
			work.fraction = System.Math.max(0, fraction);
			return true;
		}
		fraction = fraction + remaining / approach;
		if (fraction > maximumFraction + (radius <= 0 ? 0 : tolerance)) {
			return false;
		}
	}
	return false;
}
