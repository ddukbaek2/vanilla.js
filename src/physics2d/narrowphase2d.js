//==============================================================================
// 포함 모듈 목록.
//==============================================================================
// 옮긴 원문: Box2D 3 의 셈에서 옮김, MIT, THIRD_PARTY_LICENSES.md
const System = globalThis;
import { Object } from "../base/object.js";
import { ShapeType2D } from "./geometry2d.js";


//==============================================================================
// 2D 물리의 좁은 단계. (안에서 쓴다, 공개 API 아님)
// - 모양 짝의 닿음점(매니폴드), 광선, 점 판정을 월드 좌표에서 셈한다.
// - 캡슐과 선분은 꼭짓점 2 개짜리 둥근 다각형으로 보고, 다각형끼리는 분리축(SAT)으로 기준 변을 고른 뒤 맞은편 변을 잘라 닿음점을 낸다.
//   떨어진 채 꼭짓점끼리 가장 가까우면 선분 거리로 꼭짓점과 꼭짓점 사이 법선을 쓴다. (Erin Catto, GDC 2007 Contact Manifolds 와 Box2D 3 의 방식)
// - 러스트 vanilla-engine 의 physics2d::narrowphase2d 와 같은 셈, 같은 차례다.
//==============================================================================

// 길이를 나눌 때 0 으로 보는 아주 작은 값.
const NORMALIZE_EPSILON = 1e-12;
// 법선이 면과 나란하다고 보는 코사인.
const FACE_ALIGNMENT = 0.9999;
// 사슬의 이웃 선분이 평평하다고 보는 사인.
const CHAIN_TOLERANCE = 0.01;


//==============================================================================
// 사슬 선분이 법선을 다루는 길. (classifyChainNormal 의 답)
//==============================================================================
/** @enum { number } */
export const ChainNormal2D = System.Object.freeze({
	accept: 0, // 그대로 받는다.
	front: 1, // 앞면의 법선으로 바꾼다.
	back: 2, // 뒷면의 법선으로 바꾼다.
	skip: 3, // 받지 않는다. (이웃 선분이 맡는다)
});


//==============================================================================
// 월드 좌표의 모양. (매 걸음 몸의 자리로 채운다)
//==============================================================================
export class WorldShape2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.type = ShapeType2D.circle;
		this.count = 0;
		this.pointCount = 1; // 거리 셈이 보는 점의 수. (원은 1)
		this.vertexX = [0, 0, 0, 0, 0, 0, 0, 0];
		this.vertexY = [0, 0, 0, 0, 0, 0, 0, 0];
		this.normalX = [0, 0, 0, 0, 0, 0, 0, 0];
		this.normalY = [0, 0, 0, 0, 0, 0, 0, 0];
		this.radius = 0;
		this.centerX = 0;
		this.centerY = 0;
		// 사슬의 선분. (이웃한 점은 이음매에서 걸리지 않게 할 때 본다)
		this.isChain = false;
		this.isOneSided = false;
		this.hasPrevious = false;
		this.previousX = 0;
		this.previousY = 0;
		this.hasNext = false;
		this.nextX = 0;
		this.nextY = 0;
	}
}

//==============================================================================
// 모양 자료를 몸의 자리와 회전으로 월드 모양에 채우기.
//==============================================================================
/**
 * @param { object } shapeData ShapeData2D.
 * @param { number } positionX
 * @param { number } positionY
 * @param { number } cosine
 * @param { number } sine
 * @param { WorldShape2D } worldShape
 */
export function fillWorldShape(shapeData, positionX, positionY, cosine, sine, worldShape) {
	worldShape.type = shapeData.type;
	worldShape.count = shapeData.count;
	worldShape.pointCount = System.Math.max(1, shapeData.count);
	worldShape.radius = shapeData.radius;
	worldShape.centerX = cosine * shapeData.centerX - sine * shapeData.centerY + positionX;
	worldShape.centerY = sine * shapeData.centerX + cosine * shapeData.centerY + positionY;
	for (let index = 0; index < shapeData.count; ++index) {
		worldShape.vertexX[index] = cosine * shapeData.vertexX[index] - sine * shapeData.vertexY[index] + positionX;
		worldShape.vertexY[index] = sine * shapeData.vertexX[index] + cosine * shapeData.vertexY[index] + positionY;
		worldShape.normalX[index] = cosine * shapeData.normalX[index] - sine * shapeData.normalY[index];
		worldShape.normalY[index] = sine * shapeData.normalX[index] + cosine * shapeData.normalY[index];
	}
	if (shapeData.count === 0) {
		// 원은 거리와 쓸기에서 점 하나로 본다.
		worldShape.vertexX[0] = worldShape.centerX;
		worldShape.vertexY[0] = worldShape.centerY;
	}
	worldShape.isChain = shapeData.isChain;
	if (shapeData.isChain) {
		worldShape.isOneSided = shapeData.isOneSided;
		worldShape.hasPrevious = shapeData.hasPrevious;
		worldShape.previousX = cosine * shapeData.previousX - sine * shapeData.previousY + positionX;
		worldShape.previousY = sine * shapeData.previousX + cosine * shapeData.previousY + positionY;
		worldShape.hasNext = shapeData.hasNext;
		worldShape.nextX = cosine * shapeData.nextX - sine * shapeData.nextY + positionX;
		worldShape.nextY = sine * shapeData.nextX + cosine * shapeData.nextY + positionY;
	}
}


//==============================================================================
// 닿음점 하나.
//==============================================================================
export class ManifoldPoint2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.pointX = 0; // 두 겉면 사이 가운데의 월드 점.
		this.pointY = 0;
		this.separation = 0; // 겉면 사이 거리. (음수면 파고듦)
		this.id = 0; // 모양 특징 번호. (걸음 사이 웜 스타트 짝짓기)
		this.normalImpulse = 0;
		this.tangentImpulse = 0;
		this.maximumNormalImpulse = 0;
		// 풀이 준비 값.
		this.anchorAX = 0;
		this.anchorAY = 0;
		this.anchorBX = 0;
		this.anchorBY = 0;
		this.baseSeparation = 0;
		this.normalMass = 0;
		this.tangentMass = 0;
		this.relativeVelocity = 0;
	}
}


//==============================================================================
// 매니폴드. (모양 짝의 법선과 닿음점 0 ~ 2 개, 법선은 A 에서 B 쪽)
//==============================================================================
export class Manifold2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.normalX = 0;
		this.normalY = 0;
		this.pointCount = 0;
		this.points = [new ManifoldPoint2D(), new ManifoldPoint2D()];
	}
}

//==============================================================================
// 매니폴드 점 하나 적기.
//==============================================================================
/**
 * @param { Manifold2D } manifold
 * @param { number } pointX
 * @param { number } pointY
 * @param { number } separation
 * @param { number } id
 */
function pushManifoldPoint(manifold, pointX, pointY, separation, id) {
	const manifoldPoint = manifold.points[manifold.pointCount];
	manifoldPoint.pointX = pointX;
	manifoldPoint.pointY = pointY;
	manifoldPoint.separation = separation;
	manifoldPoint.id = id;
	manifold.pointCount += 1;
}

//==============================================================================
// 두 월드 모양의 매니폴드. (A 가 원이면 B 도 원이어야 한다. 원은 늘 B 쪽, 사슬의 선분은 이웃에 맞게 고친다)
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { Manifold2D } manifold
 */
export function collideShapes(shapeA, shapeB, speculativeDistance, linearSlop, manifold) {
	manifold.pointCount = 0;
	collideShapePair(shapeA, shapeB, speculativeDistance, linearSlop, manifold);
	if (shapeA.isChain) {
		filterChainManifold(shapeA, shapeB, false, speculativeDistance, manifold);
	}
	else if (shapeB.isChain) {
		filterChainManifold(shapeB, shapeA, true, speculativeDistance, manifold);
	}
}

//==============================================================================
// 종류에 맞는 매니폴드 고르기. (A 가 원이면 B 도 원이어야 한다. 원은 늘 B 쪽)
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { Manifold2D } manifold
 */
function collideShapePair(shapeA, shapeB, speculativeDistance, linearSlop, manifold) {
	if (shapeA.type === ShapeType2D.circle) {
		collideCircles(shapeA, shapeB, speculativeDistance, manifold);
		return;
	}
	if (shapeB.type === ShapeType2D.circle) {
		if (shapeA.count === 2) {
			collideSegmentAndCircle(shapeA, shapeB, speculativeDistance, manifold);
		}
		else {
			collidePolygonAndCircle(shapeA, shapeB, speculativeDistance, manifold);
		}
		return;
	}
	if (shapeA.count === 2 && shapeB.count === 2) {
		collideSegments(shapeA, shapeB, speculativeDistance, linearSlop, manifold);
		return;
	}
	collidePolygons(shapeA, shapeB, speculativeDistance, linearSlop, manifold);
}

//==============================================================================
// 원과 원.
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } speculativeDistance
 * @param { Manifold2D } manifold
 */
function collideCircles(shapeA, shapeB, speculativeDistance, manifold) {
	const differenceX = shapeB.centerX - shapeA.centerX;
	const differenceY = shapeB.centerY - shapeA.centerY;
	const distance = System.Math.sqrt(differenceX * differenceX + differenceY * differenceY);
	const separation = distance - shapeA.radius - shapeB.radius;
	if (separation > speculativeDistance) {
		return;
	}
	let normalX = 1;
	let normalY = 0;
	if (distance > NORMALIZE_EPSILON) {
		normalX = differenceX / distance;
		normalY = differenceY / distance;
	}
	const surfaceAX = shapeA.centerX + shapeA.radius * normalX;
	const surfaceAY = shapeA.centerY + shapeA.radius * normalY;
	const surfaceBX = shapeB.centerX - shapeB.radius * normalX;
	const surfaceBY = shapeB.centerY - shapeB.radius * normalY;
	manifold.normalX = normalX;
	manifold.normalY = normalY;
	pushManifoldPoint(manifold, 0.5 * (surfaceAX + surfaceBX), 0.5 * (surfaceAY + surfaceBY), separation, 0);
}

//==============================================================================
// 둥근 선분(캡슐, 선분)과 원. (선분 위의 가장 가까운 점에서 원 쪽이 법선)
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } speculativeDistance
 * @param { Manifold2D } manifold
 */
function collideSegmentAndCircle(shapeA, shapeB, speculativeDistance, manifold) {
	const edgeX = shapeA.vertexX[1] - shapeA.vertexX[0];
	const edgeY = shapeA.vertexY[1] - shapeA.vertexY[0];
	const offsetX = shapeB.centerX - shapeA.vertexX[0];
	const offsetY = shapeB.centerY - shapeA.vertexY[0];
	const fraction = clamp((offsetX * edgeX + offsetY * edgeY) / (edgeX * edgeX + edgeY * edgeY), 0, 1);
	const closestX = shapeA.vertexX[0] + fraction * edgeX;
	const closestY = shapeA.vertexY[0] + fraction * edgeY;
	const differenceX = shapeB.centerX - closestX;
	const differenceY = shapeB.centerY - closestY;
	const distance = System.Math.sqrt(differenceX * differenceX + differenceY * differenceY);
	const separation = distance - shapeA.radius - shapeB.radius;
	if (separation > speculativeDistance) {
		return;
	}
	let normalX = shapeA.normalX[0];
	let normalY = shapeA.normalY[0];
	if (distance > NORMALIZE_EPSILON) {
		normalX = differenceX / distance;
		normalY = differenceY / distance;
	}
	manifold.normalX = normalX;
	manifold.normalY = normalY;
	const middle = 0.5 * (shapeA.radius + distance - shapeB.radius);
	pushManifoldPoint(manifold, closestX + middle * normalX, closestY + middle * normalY, separation, 0);
}

//==============================================================================
// 둥근 다각형과 원.
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } speculativeDistance
 * @param { Manifold2D } manifold
 */
function collidePolygonAndCircle(shapeA, shapeB, speculativeDistance, manifold) {
	const centerX = shapeB.centerX;
	const centerY = shapeB.centerY;
	const radius = shapeA.radius + shapeB.radius;
	let separation = System.Number.NEGATIVE_INFINITY;
	let normalIndex = 0;
	for (let index = 0; index < shapeA.count; ++index) {
		const edgeSeparation = shapeA.normalX[index] * (centerX - shapeA.vertexX[index]) + shapeA.normalY[index] * (centerY - shapeA.vertexY[index]);
		if (edgeSeparation > separation) {
			separation = edgeSeparation;
			normalIndex = index;
		}
	}
	if (separation > radius + speculativeDistance) {
		return;
	}
	const nextIndex = (normalIndex + 1) % shapeA.count;
	const vertex1X = shapeA.vertexX[normalIndex];
	const vertex1Y = shapeA.vertexY[normalIndex];
	const vertex2X = shapeA.vertexX[nextIndex];
	const vertex2Y = shapeA.vertexY[nextIndex];
	const fraction1 = (centerX - vertex1X) * (vertex2X - vertex1X) + (centerY - vertex1Y) * (vertex2Y - vertex1Y);
	const fraction2 = (centerX - vertex2X) * (vertex1X - vertex2X) + (centerY - vertex2Y) * (vertex1Y - vertex2Y);

	let normalX = 0;
	let normalY = 0;
	let surfaceAX = 0;
	let surfaceAY = 0;
	if ((fraction1 < 0 || fraction2 < 0) && separation > NORMALIZE_EPSILON) {
		// 꼭짓점 쪽.
		const vertexX = fraction1 < 0 ? vertex1X : vertex2X;
		const vertexY = fraction1 < 0 ? vertex1Y : vertex2Y;
		const differenceX = centerX - vertexX;
		const differenceY = centerY - vertexY;
		const distance = System.Math.sqrt(differenceX * differenceX + differenceY * differenceY);
		if (distance > radius + speculativeDistance) {
			return;
		}
		normalX = differenceX / distance;
		normalY = differenceY / distance;
		surfaceAX = vertexX + shapeA.radius * normalX;
		surfaceAY = vertexY + shapeA.radius * normalY;
	}
	else {
		// 변 쪽.
		normalX = shapeA.normalX[normalIndex];
		normalY = shapeA.normalY[normalIndex];
		const centerDistance = (centerX - vertex1X) * normalX + (centerY - vertex1Y) * normalY;
		surfaceAX = centerX + (shapeA.radius - centerDistance) * normalX;
		surfaceAY = centerY + (shapeA.radius - centerDistance) * normalY;
	}
	const surfaceBX = centerX - shapeB.radius * normalX;
	const surfaceBY = centerY - shapeB.radius * normalY;
	manifold.normalX = normalX;
	manifold.normalY = normalY;
	const pointSeparation = (surfaceBX - surfaceAX) * normalX + (surfaceBY - surfaceAY) * normalY;
	pushManifoldPoint(manifold, 0.5 * (surfaceAX + surfaceBX), 0.5 * (surfaceAY + surfaceBY), pointSeparation, 0);
}

//==============================================================================
// shape1 의 변 가운데 shape2 의 꼭짓점이 가장 멀리 떨어진 변. ([변 번호, 떨어진 거리])
//==============================================================================
/**
 * @param { WorldShape2D } shape1
 * @param { WorldShape2D } shape2
 * @returns { number[] }
 */
function findMaximumSeparation(shape1, shape2) {
	let bestIndex = 0;
	let maximumSeparation = System.Number.NEGATIVE_INFINITY;
	for (let index = 0; index < shape1.count; ++index) {
		const normalX = shape1.normalX[index];
		const normalY = shape1.normalY[index];
		const vertexX = shape1.vertexX[index];
		const vertexY = shape1.vertexY[index];
		let minimumSeparation = System.Number.POSITIVE_INFINITY;
		for (let otherIndex = 0; otherIndex < shape2.count; ++otherIndex) {
			const separation = normalX * (shape2.vertexX[otherIndex] - vertexX) + normalY * (shape2.vertexY[otherIndex] - vertexY);
			if (separation < minimumSeparation) {
				minimumSeparation = separation;
			}
		}
		if (minimumSeparation > maximumSeparation) {
			maximumSeparation = minimumSeparation;
			bestIndex = index;
		}
	}
	return [bestIndex, maximumSeparation];
}

//==============================================================================
// 두 선분의 가장 가까운 점. (Ericson, Real-Time Collision Detection 5.1.9, [몫1, 몫2, 거리 제곱])
//==============================================================================
/**
 * @param { number } point1X
 * @param { number } point1Y
 * @param { number } end1X
 * @param { number } end1Y
 * @param { number } point2X
 * @param { number } point2Y
 * @param { number } end2X
 * @param { number } end2Y
 * @returns { number[] }
 */
export function computeSegmentDistance(point1X, point1Y, end1X, end1Y, point2X, point2Y, end2X, end2Y) {
	const direction1X = end1X - point1X;
	const direction1Y = end1Y - point1Y;
	const direction2X = end2X - point2X;
	const direction2Y = end2Y - point2Y;
	const offsetX = point1X - point2X;
	const offsetY = point1Y - point2Y;
	const lengthSquared1 = direction1X * direction1X + direction1Y * direction1Y;
	const lengthSquared2 = direction2X * direction2X + direction2Y * direction2Y;
	const offsetDot2 = direction2X * offsetX + direction2Y * offsetY;
	let fraction1 = 0;
	let fraction2 = 0;
	if (lengthSquared1 <= NORMALIZE_EPSILON && lengthSquared2 <= NORMALIZE_EPSILON) {
		fraction1 = 0;
		fraction2 = 0;
	}
	else if (lengthSquared1 <= NORMALIZE_EPSILON) {
		fraction1 = 0;
		fraction2 = clamp(offsetDot2 / lengthSquared2, 0, 1);
	}
	else {
		const offsetDot1 = direction1X * offsetX + direction1Y * offsetY;
		if (lengthSquared2 <= NORMALIZE_EPSILON) {
			fraction2 = 0;
			fraction1 = clamp(-offsetDot1 / lengthSquared1, 0, 1);
		}
		else {
			const directionDot = direction1X * direction2X + direction1Y * direction2Y;
			const denominator = lengthSquared1 * lengthSquared2 - directionDot * directionDot;
			if (denominator !== 0) {
				fraction1 = clamp((directionDot * offsetDot2 - offsetDot1 * lengthSquared2) / denominator, 0, 1);
			}
			else {
				fraction1 = 0;
			}
			fraction2 = (directionDot * fraction1 + offsetDot2) / lengthSquared2;
			if (fraction2 < 0) {
				fraction2 = 0;
				fraction1 = clamp(-offsetDot1 / lengthSquared1, 0, 1);
			}
			else if (fraction2 > 1) {
				fraction2 = 1;
				fraction1 = clamp((directionDot - offsetDot1) / lengthSquared1, 0, 1);
			}
		}
	}
	const closest1X = point1X + direction1X * fraction1;
	const closest1Y = point1Y + direction1Y * fraction1;
	const closest2X = point2X + direction2X * fraction2;
	const closest2Y = point2Y + direction2Y * fraction2;
	const differenceX = closest2X - closest1X;
	const differenceY = closest2Y - closest1Y;
	return [fraction1, fraction2, differenceX * differenceX + differenceY * differenceY];
}

//==============================================================================
// 값을 범위로 자르기.
//==============================================================================
/**
 * @param { number } value
 * @param { number } minimum
 * @param { number } maximum
 * @returns { number }
 */
function clamp(value, minimum, maximum) {
	if (value < minimum) {
		return minimum;
	}
	if (value > maximum) {
		return maximum;
	}
	return value;
}

//==============================================================================
// 둥근 선분끼리. (캡슐과 캡슐, 캡슐과 선분)
// - 두 선분은 법선이 옆쪽뿐이라 한 줄로 나란하면 분리축이 끝 방향을 놓친다. 그래서 가장 가까운 두 점의 방향을 법선으로 쓴다.
//   그 방향이 어느 한쪽의 옆면과 나란하면 그 면으로 맞은편을 잘라 점 두 개까지 내고, 두 선분이 가로질렀을 때만 분리축으로 본다.
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { Manifold2D } manifold
 */
function collideSegments(shapeA, shapeB, speculativeDistance, linearSlop, manifold) {
	const distanceResult = computeSegmentDistance(shapeA.vertexX[0], shapeA.vertexY[0], shapeA.vertexX[1], shapeA.vertexY[1], shapeB.vertexX[0], shapeB.vertexY[0], shapeB.vertexX[1], shapeB.vertexY[1]);
	const fractionA = distanceResult[0];
	const fractionB = distanceResult[1];
	const distance = System.Math.sqrt(distanceResult[2]);
	const radius = shapeA.radius + shapeB.radius;
	if (distance > radius + speculativeDistance) {
		return;
	}
	if (!(distance > 0.000001 * linearSlop)) {
		collidePolygons(shapeA, shapeB, speculativeDistance, linearSlop, manifold);
		return;
	}
	const closestAX = shapeA.vertexX[0] + fractionA * (shapeA.vertexX[1] - shapeA.vertexX[0]);
	const closestAY = shapeA.vertexY[0] + fractionA * (shapeA.vertexY[1] - shapeA.vertexY[0]);
	const closestBX = shapeB.vertexX[0] + fractionB * (shapeB.vertexX[1] - shapeB.vertexX[0]);
	const closestBY = shapeB.vertexY[0] + fractionB * (shapeB.vertexY[1] - shapeB.vertexY[0]);
	const normalX = (closestBX - closestAX) / distance;
	const normalY = (closestBY - closestAY) / distance;
	const alignmentA = shapeA.normalX[0] * normalX + shapeA.normalY[0] * normalY;
	if (alignmentA >= FACE_ALIGNMENT || alignmentA <= -FACE_ALIGNMENT) {
		clipPolygons(shapeA, shapeB, alignmentA > 0 ? 0 : 1, findOpposingEdge(shapeB, normalX, normalY), false, speculativeDistance, false, manifold);
		return;
	}
	const alignmentB = -(shapeB.normalX[0] * normalX + shapeB.normalY[0] * normalY);
	if (alignmentB >= FACE_ALIGNMENT || alignmentB <= -FACE_ALIGNMENT) {
		clipPolygons(shapeB, shapeA, alignmentB > 0 ? 0 : 1, findOpposingEdge(shapeA, -normalX, -normalY), true, speculativeDistance, false, manifold);
		return;
	}
	manifold.normalX = normalX;
	manifold.normalY = normalY;
	const middle = 0.5 * (shapeA.radius + distance - shapeB.radius);
	const vertexA = fractionA < 0.5 ? 0 : 1;
	const vertexB = fractionB < 0.5 ? 0 : 1;
	pushManifoldPoint(manifold, closestAX + middle * normalX, closestAY + middle * normalY, distance - radius, vertexA * 256 + vertexB);
}

//==============================================================================
// 방향과 가장 반대로 향한 변의 번호.
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } directionX
 * @param { number } directionY
 * @returns { number }
 */
function findOpposingEdge(shape, directionX, directionY) {
	let edge = 0;
	let minimumDot = System.Number.POSITIVE_INFINITY;
	for (let index = 0; index < shape.count; ++index) {
		const dot = directionX * shape.normalX[index] + directionY * shape.normalY[index];
		if (dot < minimumDot) {
			minimumDot = dot;
			edge = index;
		}
	}
	return edge;
}

//==============================================================================
// 둥근 다각형과 둥근 다각형. (캡슐과 선분 포함)
//==============================================================================
/**
 * @param { WorldShape2D } shapeA
 * @param { WorldShape2D } shapeB
 * @param { number } speculativeDistance
 * @param { number } linearSlop
 * @param { Manifold2D } manifold
 */
function collidePolygons(shapeA, shapeB, speculativeDistance, linearSlop, manifold) {
	const resultA = findMaximumSeparation(shapeA, shapeB);
	const resultB = findMaximumSeparation(shapeB, shapeA);
	const edgeA = resultA[0];
	const separationA = resultA[1];
	const edgeB = resultB[0];
	const separationB = resultB[1];
	const radius = shapeA.radius + shapeB.radius;
	if (separationA > speculativeDistance + radius || separationB > speculativeDistance + radius) {
		return;
	}

	// 기준 변. (B 쪽이 확실히 더 떨어졌을 때만 B 를 기준으로 삼아 걸음마다 바뀌어 떨지 않게)
	let isFlipped = false;
	let shape1 = shapeA;
	let shape2 = shapeB;
	let edge1 = edgeA;
	let separation = separationA;
	if (separationB > separationA + 0.1 * linearSlop) {
		isFlipped = true;
		shape1 = shapeB;
		shape2 = shapeA;
		edge1 = edgeB;
		separation = separationB;
	}

	// 맞은편 변. (기준 법선과 가장 반대로 향한 변)
	const referenceNormalX = shape1.normalX[edge1];
	const referenceNormalY = shape1.normalY[edge1];
	const edge2 = findOpposingEdge(shape2, referenceNormalX, referenceNormalY);

	if (separation > 0.1 * linearSlop) {
		// 떨어져 있으면 두 변의 가장 가까운 점을 보고, 꼭짓점끼리면 그 사이 방향을 법선으로 쓴다.
		const index11 = edge1;
		const index12 = (edge1 + 1) % shape1.count;
		const index21 = edge2;
		const index22 = (edge2 + 1) % shape2.count;
		const distanceResult = computeSegmentDistance(shape1.vertexX[index11], shape1.vertexY[index11], shape1.vertexX[index12], shape1.vertexY[index12], shape2.vertexX[index21], shape2.vertexY[index21], shape2.vertexX[index22], shape2.vertexY[index22]);
		const fraction1 = distanceResult[0];
		const fraction2 = distanceResult[1];
		const distanceSquared = distanceResult[2];
		const isVertex1 = fraction1 === 0 || fraction1 === 1;
		const isVertex2 = fraction2 === 0 || fraction2 === 1;
		if (isVertex1 && isVertex2) {
			const vertexIndex1 = fraction1 === 0 ? index11 : index12;
			const vertexIndex2 = fraction2 === 0 ? index21 : index22;
			const vertex1X = shape1.vertexX[vertexIndex1];
			const vertex1Y = shape1.vertexY[vertexIndex1];
			const vertex2X = shape2.vertexX[vertexIndex2];
			const vertex2Y = shape2.vertexY[vertexIndex2];
			const distance = System.Math.sqrt(distanceSquared);
			if (distance > speculativeDistance + radius) {
				return;
			}
			let normalX = distance > NORMALIZE_EPSILON ? (vertex2X - vertex1X) / distance : referenceNormalX;
			let normalY = distance > NORMALIZE_EPSILON ? (vertex2Y - vertex1Y) / distance : referenceNormalY;
			// 너비가 같은 상자가 곧게 마주 보면 꼭짓점끼리여도 면끼리 닿는 것이라 아래에서 점 두 개를 낸다.
			if (normalX * referenceNormalX + normalY * referenceNormalY < FACE_ALIGNMENT) {
				const surface1X = vertex1X + shape1.radius * normalX;
				const surface1Y = vertex1Y + shape1.radius * normalY;
				const surface2X = vertex2X - shape2.radius * normalX;
				const surface2Y = vertex2Y - shape2.radius * normalY;
				let id = vertexIndex1 * 256 + vertexIndex2;
				if (isFlipped) {
					normalX = -normalX;
					normalY = -normalY;
					id = vertexIndex2 * 256 + vertexIndex1;
				}
				manifold.normalX = normalX;
				manifold.normalY = normalY;
				pushManifoldPoint(manifold, 0.5 * (surface1X + surface2X), 0.5 * (surface1Y + surface2Y), distance - radius, id);
				return;
			}
		}
	}
	clipPolygons(shape1, shape2, edge1, edge2, isFlipped, speculativeDistance, false, manifold);
}

//==============================================================================
// 기준 변의 옆면으로 맞은편 변을 잘라 닿음점 두 개를 내기.
//==============================================================================
/**
 * @param { WorldShape2D } shape1 기준 모양.
 * @param { WorldShape2D } shape2 맞은편 모양.
 * @param { number } edge1
 * @param { number } edge2
 * @param { boolean } isFlipped shape1 이 B 면 참.
 * @param { number } speculativeDistance
 * @param { boolean } isSpanChecked 맞은편 변이 기준 변의 옆으로 벗어났으면 점을 내지 않을지.
 * @param { Manifold2D } manifold
 */
function clipPolygons(shape1, shape2, edge1, edge2, isFlipped, speculativeDistance, isSpanChecked, manifold) {
	const index11 = edge1;
	const index12 = (edge1 + 1) % shape1.count;
	const index21 = edge2;
	const index22 = (edge2 + 1) % shape2.count;
	const vertex11X = shape1.vertexX[index11];
	const vertex11Y = shape1.vertexY[index11];
	const vertex12X = shape1.vertexX[index12];
	const vertex12Y = shape1.vertexY[index12];
	const vertex21X = shape2.vertexX[index21];
	const vertex21Y = shape2.vertexY[index21];
	const vertex22X = shape2.vertexX[index22];
	const vertex22Y = shape2.vertexY[index22];
	const normalX = shape1.normalX[index11];
	const normalY = shape1.normalY[index11];
	const tangentX = -normalY;
	const tangentY = normalX;

	const lower1 = 0;
	const upper1 = (vertex12X - vertex11X) * tangentX + (vertex12Y - vertex11Y) * tangentY;
	const upper2 = (vertex21X - vertex11X) * tangentX + (vertex21Y - vertex11Y) * tangentY;
	const lower2 = (vertex22X - vertex11X) * tangentX + (vertex22Y - vertex11Y) * tangentY;
	const span = upper2 - lower2;
	if (isSpanChecked && (upper2 < lower1 || lower2 > upper1)) {
		return;
	}

	let lowerX = vertex22X;
	let lowerY = vertex22Y;
	if (lower2 < lower1 && span > NORMALIZE_EPSILON) {
		const fraction = clamp((lower1 - lower2) / span, 0, 1);
		lowerX = vertex22X + fraction * (vertex21X - vertex22X);
		lowerY = vertex22Y + fraction * (vertex21Y - vertex22Y);
	}
	let upperX = vertex21X;
	let upperY = vertex21Y;
	if (upper2 > upper1 && span > NORMALIZE_EPSILON) {
		const fraction = clamp((upper1 - lower2) / span, 0, 1);
		upperX = vertex22X + fraction * (vertex21X - vertex22X);
		upperY = vertex22Y + fraction * (vertex21Y - vertex22Y);
	}
	const separationLower = (lowerX - vertex11X) * normalX + (lowerY - vertex11Y) * normalY;
	const separationUpper = (upperX - vertex11X) * normalX + (upperY - vertex11Y) * normalY;
	// 두 겉면의 가운데로 옮긴다.
	const shiftLower = 0.5 * (shape1.radius - shape2.radius - separationLower);
	const shiftUpper = 0.5 * (shape1.radius - shape2.radius - separationUpper);
	lowerX += shiftLower * normalX;
	lowerY += shiftLower * normalY;
	upperX += shiftUpper * normalX;
	upperY += shiftUpper * normalY;
	const radius = shape1.radius + shape2.radius;

	if (!isFlipped) {
		manifold.normalX = normalX;
		manifold.normalY = normalY;
		if (separationLower - radius <= speculativeDistance) {
			pushManifoldPoint(manifold, lowerX, lowerY, separationLower - radius, index11 * 256 + index22);
		}
		if (separationUpper - radius <= speculativeDistance) {
			pushManifoldPoint(manifold, upperX, upperY, separationUpper - radius, index12 * 256 + index21);
		}
	}
	else {
		manifold.normalX = -normalX;
		manifold.normalY = -normalY;
		if (separationUpper - radius <= speculativeDistance) {
			pushManifoldPoint(manifold, upperX, upperY, separationUpper - radius, index21 * 256 + index12);
		}
		if (separationLower - radius <= speculativeDistance) {
			pushManifoldPoint(manifold, lowerX, lowerY, separationLower - radius, index22 * 256 + index11);
		}
	}
}

//==============================================================================
// 사슬 선분에서 바깥으로 향한 법선을 어떻게 다룰지. (ChainNormal2D 값)
// - 이웃 선분이 이어진 끝에서는 그 이웃이 맡을 방향의 법선을 받지 않는다. 받으면 평평한 땅의 이음매에 걸려 튄다. (Box2D 의 유령 꼭짓점과 같은 뜻)
//   볼록한 끝이면 두 면의 법선 사이만 받고 넘으면 이웃에 맡긴다. 평평하거나 오목한 끝이면 이 선분의 면 법선으로 바꾼다.
//==============================================================================
/**
 * @param { WorldShape2D } chain
 * @param { number } outwardX
 * @param { number } outwardY
 * @param { number } centerX
 * @param { number } centerY
 * @returns { number }
 */
export function classifyChainNormal(chain, outwardX, outwardY, centerX, centerY) {
	const frontX = chain.normalX[0];
	const frontY = chain.normalY[0];
	const centerSide = (centerX - chain.vertexX[0]) * frontX + (centerY - chain.vertexY[0]) * frontY;
	if (chain.isOneSided && centerSide < 0) {
		return ChainNormal2D.skip;
	}
	const facing = outwardX * frontX + outwardY * frontY;
	let side = 1;
	if (!chain.isOneSided) {
		if (facing > CHAIN_TOLERANCE || facing < -CHAIN_TOLERANCE) {
			side = facing > 0 ? 1 : -1;
		}
		else {
			side = centerSide < 0 ? -1 : 1;
		}
	}
	const snapped = side > 0 ? ChainNormal2D.front : ChainNormal2D.back;
	if (side * facing < 0) {
		return snapped;
	}
	if (side * facing >= FACE_ALIGNMENT) {
		return ChainNormal2D.accept;
	}
	const edgeX = chain.vertexX[1] - chain.vertexX[0];
	const edgeY = chain.vertexY[1] - chain.vertexY[0];
	const isEnd = outwardX * edgeX + outwardY * edgeY > 0;
	if (!(isEnd ? chain.hasNext : chain.hasPrevious)) {
		return ChainNormal2D.accept;
	}
	const neighborX = isEnd ? chain.nextX - chain.vertexX[1] : chain.previousX - chain.vertexX[0];
	const neighborY = isEnd ? chain.nextY - chain.vertexY[1] : chain.previousY - chain.vertexY[0];
	const neighborLength = System.Math.sqrt(neighborX * neighborX + neighborY * neighborY);
	const isConvex = side * (neighborX * frontX + neighborY * frontY) < -CHAIN_TOLERANCE * neighborLength;
	if (!isConvex) {
		return snapped;
	}
	return outwardX * neighborX + outwardY * neighborY <= CHAIN_TOLERANCE * neighborLength ? ChainNormal2D.accept : ChainNormal2D.skip;
}

//==============================================================================
// 사슬 선분이 낀 매니폴드를 이웃 선분에 맞게 고치기. (isFlipped 면 사슬이 B 쪽)
//==============================================================================
/**
 * @param { WorldShape2D } chain
 * @param { WorldShape2D } other
 * @param { boolean } isFlipped
 * @param { number } speculativeDistance
 * @param { Manifold2D } manifold
 */
function filterChainManifold(chain, other, isFlipped, speculativeDistance, manifold) {
	if (manifold.pointCount === 0) {
		return;
	}
	const sign = isFlipped ? -1 : 1;
	const kind = classifyChainNormal(chain, sign * manifold.normalX, sign * manifold.normalY, other.centerX, other.centerY);
	if (kind === ChainNormal2D.accept) {
		return;
	}
	manifold.pointCount = 0;
	if (kind === ChainNormal2D.skip) {
		return;
	}
	const edge = kind === ChainNormal2D.front ? 0 : 1;
	const normalX = chain.normalX[edge];
	const normalY = chain.normalY[edge];
	if (other.type !== ShapeType2D.circle) {
		clipPolygons(chain, other, edge, findOpposingEdge(other, normalX, normalY), isFlipped, speculativeDistance, true, manifold);
		return;
	}
	const edgeX = chain.vertexX[1] - chain.vertexX[0];
	const edgeY = chain.vertexY[1] - chain.vertexY[0];
	const offsetX = other.centerX - chain.vertexX[0];
	const offsetY = other.centerY - chain.vertexY[0];
	const along = offsetX * edgeX + offsetY * edgeY;
	if (along < 0 || along > edgeX * edgeX + edgeY * edgeY) {
		return;
	}
	const height = offsetX * normalX + offsetY * normalY;
	const separation = height - chain.radius - other.radius;
	if (separation > speculativeDistance) {
		return;
	}
	manifold.normalX = sign * normalX;
	manifold.normalY = sign * normalY;
	const middle = 0.5 * (chain.radius - height - other.radius);
	pushManifoldPoint(manifold, other.centerX + middle * normalX, other.centerY + middle * normalY, separation, 0);
}

//==============================================================================
// 점이 월드 모양 안에 있는지. (경계 위도 안)
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } pointX
 * @param { number } pointY
 * @returns { boolean }
 */
export function testPointInWorldShape(shape, pointX, pointY) {
	if (shape.type === ShapeType2D.circle) {
		const differenceX = pointX - shape.centerX;
		const differenceY = pointY - shape.centerY;
		return differenceX * differenceX + differenceY * differenceY <= shape.radius * shape.radius;
	}
	if (shape.count >= 3) {
		let maximumSeparation = System.Number.NEGATIVE_INFINITY;
		for (let index = 0; index < shape.count; ++index) {
			const separation = shape.normalX[index] * (pointX - shape.vertexX[index]) + shape.normalY[index] * (pointY - shape.vertexY[index]);
			maximumSeparation = System.Math.max(maximumSeparation, separation);
		}
		if (maximumSeparation <= 0) {
			return true;
		}
		if (shape.radius <= 0) {
			return false;
		}
	}
	else if (shape.radius <= 0) {
		return false;
	}
	// 둥근 겉면. (가장 가까운 변까지의 거리가 반지름 안)
	const radiusSquared = shape.radius * shape.radius;
	for (let index = 0; index < shape.count; ++index) {
		const nextIndex = (index + 1) % shape.count;
		const distanceResult = computeSegmentDistance(shape.vertexX[index], shape.vertexY[index], shape.vertexX[nextIndex], shape.vertexY[nextIndex], pointX, pointY, pointX, pointY);
		if (distanceResult[2] <= radiusSquared) {
			return true;
		}
	}
	return false;
}
