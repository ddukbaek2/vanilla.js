//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";


//==============================================================================
// 볼록 점 무리 사이의 거리와 쓸기. (안에서 쓴다, 공개 API 아님)
// - 거리는 GJK 다. (Gilbert, Johnson, Keerthi 1988, 심플렉스마다 원점에 가장 가까운 부분만 남긴다)
//   원은 점 하나, 캡슐과 선분은 점 둘, 다각형은 꼭짓점이고 반지름은 쓰는 쪽이 뺀다.
// - 쓸기는 보수적 전진이다. 옮기는 동안의 거리는 시간에 대해 볼록해서, 거리를 다가가는 속력으로 나눈 만큼 나아가기를 되풀이하면 지나치지 않고 맞닿는 때에 모인다.
// - 점 무리는 vertexX, vertexY, pointCount 를 가진 것(WorldShape2D)이다.
// - 러스트 vanilla-engine 의 physics2d::distance2d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// GJK 가 도는 최대 수.
const MAXIMUM_DISTANCE_ITERATIONS = 32;
// 쓸기가 도는 최대 수.
const MAXIMUM_CAST_ITERATIONS = 48;
// 쓸기가 맞닿았다고 보는 남은 거리의 비율. (목표 거리에 대한)
const CAST_TOLERANCE = 0.0000001;
// 삼각형이 납작하다고 보는 높이의 제곱. (가장 먼 점까지의 거리의 제곱에 대한 비율, 반올림 오차의 백 배쯤)
const FLAT_TRIANGLE_TOLERANCE = 1e-28;
// 이미 닿은 채 옮길 때, 다가가는 속력이 옮기는 빠르기의 이 비율을 넘어야 막는다.
export const MOVER_APPROACH = 0.000001;


//==============================================================================
// 거리 셈의 자리와 답.
//==============================================================================
export class DistanceWork2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.count = 0;
		this.pointsA = new System.Float64Array(6);
		this.pointsB = new System.Float64Array(6);
		this.points = new System.Float64Array(6);
		this.weights = new System.Float64Array(3);
		this.indexA = new System.Int32Array(3);
		this.indexB = new System.Int32Array(3);
		// 답.
		this.distance = 0;
		this.normalX = 0;
		this.normalY = 0;
		this.pointAX = 0;
		this.pointAY = 0;
		this.pointBX = 0;
		this.pointBY = 0;
		// 쓸기 답.
		this.fraction = 0;
	}
}

//==============================================================================
// 원점에 가장 가까운 선분 위의 몫. (0 이면 첫 점, 1 이면 둘째 점)
//==============================================================================
/**
 * @param { number } aX
 * @param { number } aY
 * @param { number } bX
 * @param { number } bY
 * @returns { number }
 */
function computeOriginFraction(aX, aY, bX, bY) {
	const edgeX = bX - aX;
	const edgeY = bY - aY;
	const lengthSquared = edgeX * edgeX + edgeY * edgeY;
	const projection = -(edgeX * aX + edgeY * aY);
	if (projection <= 0 || !(lengthSquared > 0)) {
		return 0;
	}
	if (projection >= lengthSquared) {
		return 1;
	}
	return projection / lengthSquared;
}

//==============================================================================
// 심플렉스에서 고른 두 점만 앞으로 모으기. (무게가 0 인 점은 뺀다, first 가 second 보다 작다)
//==============================================================================
/**
 * @param { DistanceWork2D } work
 * @param { number } first
 * @param { number } second
 * @param { number } fraction
 */
function keepSimplexEdge(work, first, second, fraction) {
	let count = 0;
	for (let slot = first; slot <= second; slot += second - first) {
		const weight = slot === first ? 1 - fraction : fraction;
		if (!(weight > 0)) {
			continue;
		}
		if (count !== slot) {
			for (let axis = 0; axis < 2; ++axis) {
				work.pointsA[count * 2 + axis] = work.pointsA[slot * 2 + axis];
				work.pointsB[count * 2 + axis] = work.pointsB[slot * 2 + axis];
				work.points[count * 2 + axis] = work.points[slot * 2 + axis];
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
// 심플렉스에서 원점에 가장 가까운 부분만 남기기. (셋이 원점을 감싸면 셋 그대로)
// - 세 점이 한 줄이면(면끼리 마주 본 때) 안팎을 가를 수 없어 세 변을 모두 견준다. 반올림 오차의 부호를 믿으면 가까운 변을 건너뛴다.
//==============================================================================
/**
 * @param { DistanceWork2D } work
 * @param { number } largestSquared
 */
function reduceSimplex(work, largestSquared) {
	const points = work.points;
	if (work.count === 1) {
		work.weights[0] = 1;
		return;
	}
	if (work.count === 2) {
		const fraction = computeOriginFraction(points[0], points[1], points[2], points[3]);
		keepSimplexEdge(work, 0, 1, fraction);
		return;
	}
	let bestDistance = System.Number.MAX_VALUE;
	let bestFirst = -1;
	let bestSecond = -1;
	let bestFraction = 0;
	for (let edge = 0; edge < 3; ++edge) {
		const first = edge === 2 ? 1 : 0;
		const second = edge === 0 ? 1 : 2;
		const opposite = 3 - first - second;
		const aX = points[first * 2];
		const aY = points[first * 2 + 1];
		const bX = points[second * 2];
		const bY = points[second * 2 + 1];
		const edgeX = bX - aX;
		const edgeY = bY - aY;
		const originSide = edgeY * aX - edgeX * aY;
		const oppositeSide = edgeX * (points[opposite * 2 + 1] - aY) - edgeY * (points[opposite * 2] - aX);
		const isFlat = oppositeSide * oppositeSide <= FLAT_TRIANGLE_TOLERANCE * largestSquared * (edgeX * edgeX + edgeY * edgeY);
		if (!isFlat && originSide * oppositeSide > 0) {
			continue;
		}
		const fraction = computeOriginFraction(aX, aY, bX, bY);
		const closestX = (1 - fraction) * aX + fraction * bX;
		const closestY = (1 - fraction) * aY + fraction * bY;
		const distanceSquared = closestX * closestX + closestY * closestY;
		if (distanceSquared < bestDistance) {
			bestDistance = distanceSquared;
			bestFirst = first;
			bestSecond = second;
			bestFraction = fraction;
		}
	}
	if (bestFirst < 0) {
		return;
	}
	keepSimplexEdge(work, bestFirst, bestSecond, bestFraction);
}

//==============================================================================
// 방향으로 가장 먼 점의 번호.
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } directionX
 * @param { number } directionY
 * @returns { number }
 */
function findSupport(shape, directionX, directionY) {
	let bestIndex = 0;
	let bestValue = shape.vertexX[0] * directionX + shape.vertexY[0] * directionY;
	for (let index = 1; index < shape.pointCount; ++index) {
		const value = shape.vertexX[index] * directionX + shape.vertexY[index] * directionY;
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
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } offsetX
 * @param { number } offsetY
 * @param { DistanceWork2D } work
 */
export function computeDistance(shapeA, shapeB, offsetX, offsetY, work) {
	work.count = 0;
	let supportA = 0;
	let supportB = 0;
	let largestSquared = 0;
	let closestX = 0;
	let closestY = 0;
	let closestSquared = 0;
	let isOverlapped = false;
	for (let iteration = 0; iteration < MAXIMUM_DISTANCE_ITERATIONS; ++iteration) {
		const slot = work.count;
		const base = slot * 2;
		work.indexA[slot] = supportA;
		work.indexB[slot] = supportB;
		work.pointsA[base] = shapeA.vertexX[supportA];
		work.pointsA[base + 1] = shapeA.vertexY[supportA];
		work.pointsB[base] = shapeB.vertexX[supportB] + offsetX;
		work.pointsB[base + 1] = shapeB.vertexY[supportB] + offsetY;
		const newX = work.pointsA[base] - work.pointsB[base];
		const newY = work.pointsA[base + 1] - work.pointsB[base + 1];
		work.points[base] = newX;
		work.points[base + 1] = newY;
		work.count = slot + 1;
		largestSquared = System.Math.max(largestSquared, newX * newX + newY * newY);

		reduceSimplex(work, largestSquared);
		if (work.count === 3) {
			isOverlapped = true;
			break;
		}
		closestX = 0;
		closestY = 0;
		for (let index = 0; index < work.count; ++index) {
			closestX += work.weights[index] * work.points[index * 2];
			closestY += work.weights[index] * work.points[index * 2 + 1];
		}
		const previousSquared = closestSquared;
		closestSquared = closestX * closestX + closestY * closestY;
		if (closestSquared <= 1e-22 * largestSquared) {
			isOverlapped = true;
			break;
		}
		if (iteration > 0 && closestSquared >= previousSquared) {
			// 더 가까워지지 않으면 남은 것은 반올림 오차다.
			break;
		}

		// 원점 쪽으로 더 나아갈 점. (A - B 에서 -closest 방향의 끝)
		supportA = findSupport(shapeA, -closestX, -closestY);
		supportB = findSupport(shapeB, closestX, closestY);
		let isDuplicate = false;
		for (let index = 0; index < work.count; ++index) {
			if (work.indexA[index] === supportA && work.indexB[index] === supportB) {
				isDuplicate = true;
			}
		}
		if (isDuplicate) {
			break;
		}
		const nextX = shapeA.vertexX[supportA] - (shapeB.vertexX[supportB] + offsetX);
		const nextY = shapeA.vertexY[supportA] - (shapeB.vertexY[supportB] + offsetY);
		const progress = closestSquared - (closestX * nextX + closestY * nextY);
		if (progress <= 1e-13 * closestSquared) {
			break;
		}
	}

	let pointAX = 0;
	let pointAY = 0;
	let pointBX = 0;
	let pointBY = 0;
	const pointCount = work.count;
	for (let index = 0; index < pointCount; ++index) {
		const weight = pointCount === 3 ? 1 / 3 : work.weights[index];
		pointAX += weight * work.pointsA[index * 2];
		pointAY += weight * work.pointsA[index * 2 + 1];
		pointBX += weight * work.pointsB[index * 2];
		pointBY += weight * work.pointsB[index * 2 + 1];
	}
	work.pointAX = pointAX;
	work.pointAY = pointAY;
	work.pointBX = pointBX;
	work.pointBY = pointBY;
	if (isOverlapped) {
		work.distance = 0;
		work.normalX = 0;
		work.normalY = 0;
		return;
	}
	const distance = System.Math.sqrt(closestSquared);
	work.distance = distance;
	work.normalX = -closestX / distance;
	work.normalY = -closestY / distance;
}

//==============================================================================
// B 를 옮기며 A 에 맞닿는 때 찾기. (맞으면 참, 돌지 않는 쓸기)
// - radius 는 두 모양의 반지름 합이다. 답은 work 의 fraction, normal(A 의 바깥쪽), pointA(A 점 무리 위의 점)다.
// - 처음부터 겹쳤으면 fraction 0, normal 은 옮기는 방향의 반대다. 닿기만 했으면 다가갈 때만 맞은 것으로 친다.
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } radius
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } maximumFraction
 * @param { number } skin
 * @param { boolean } isMover
 * @param { DistanceWork2D } work
 * @returns { boolean }
 */
export function castPoints(shapeA, shapeB, radius, translationX, translationY, maximumFraction, skin, isMover, work) {
	const target = System.Math.max(radius, skin);
	const tolerance = CAST_TOLERANCE * target;
	const length = System.Math.sqrt(translationX * translationX + translationY * translationY);
	let fraction = 0;
	for (let iteration = 0; iteration < MAXIMUM_CAST_ITERATIONS; ++iteration) {
		computeDistance(shapeA, shapeB, fraction * translationX, fraction * translationY, work);
		const distance = work.distance;
		const approach = -(work.normalX * translationX + work.normalY * translationY);
		if (iteration === 0 && isMover && distance <= target + tolerance) {
			work.fraction = 0;
			return approach > MOVER_APPROACH * length;
		}
		if (iteration === 0 && !isMover) {
			const contactDistance = radius > 0 ? radius - 0.0001 * radius : 0;
			if (distance <= contactDistance) {
				work.fraction = 0;
				work.normalX = length > 0 ? -translationX / length : 0;
				work.normalY = length > 0 ? -translationY / length : 0;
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
