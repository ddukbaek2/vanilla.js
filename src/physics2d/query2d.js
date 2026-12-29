//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { ShapeType2D } from "./geometry2d.js";
import { WorldShape2D, ChainNormal2D, classifyChainNormal, computeSegmentDistance } from "./narrowphase2d.js";
import { MOVER_APPROACH, DistanceWork2D, castPoints, computeDistance } from "./distance2d.js";


//==============================================================================
// 모양에 대한 질의. (광선, 모양 쓸기, 겹침, 맞닿는 때, 안에서 쓴다, 공개 API 아님)
// - 러스트 vanilla-engine 의 physics2d::query2d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 맞닿는 때 찾기가 도는 최대 수.
const MAXIMUM_IMPACT_ITERATIONS = 32;
// 겉면에서 쏜 광선을 반올림 오차만큼 봐주는 비율. (둥근 반지름에 대한)
const SURFACE_TOLERANCE = 0.000000001;


//==============================================================================
// 질의의 자리와 답.
//==============================================================================
export class QueryWork2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.distance = new DistanceWork2D();
		this.moved = new WorldShape2D(); // 옮긴 꼭짓점 자리.
		this.core = new WorldShape2D(); // 모양 속의 작은 원.
		// 답.
		this.fraction = 0;
		this.pointX = 0;
		this.pointY = 0;
		this.normalX = 0;
		this.normalY = 0;
	}
}

//==============================================================================
// 답 쓰기.
//==============================================================================
/**
 * @param { QueryWork2D } work
 * @param { number } fraction
 * @param { number } pointX
 * @param { number } pointY
 * @param { number } normalX
 * @param { number } normalY
 */
function writeHit(work, fraction, pointX, pointY, normalX, normalY) {
	work.fraction = fraction;
	work.pointX = pointX;
	work.pointY = pointY;
	work.normalX = normalX;
	work.normalY = normalY;
}

//==============================================================================
// 광선과 모양. (모양 속에서 시작하면 맞지 않는다, 겉면에서 안으로 쏘면 몫 0 으로 맞는다)
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } originX
 * @param { number } originY
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } maximumFraction
 * @param { QueryWork2D } work
 * @returns { boolean }
 */
export function rayCastShape(shape, originX, originY, translationX, translationY, maximumFraction, work) {
	if (shape.type === ShapeType2D.circle) {
		return rayCastCircle(shape.centerX, shape.centerY, shape.radius, originX, originY, translationX, translationY, maximumFraction, work);
	}
	if (shape.type === ShapeType2D.segment) {
		return rayCastSegment(shape, originX, originY, translationX, translationY, maximumFraction, work);
	}
	if (shape.radius > 0) {
		return rayCastRounded(shape, originX, originY, translationX, translationY, maximumFraction, work);
	}

	// 다각형. (변마다 들어가고 나오는 몫을 좁힌다, Cyrus-Beck)
	let lower = 0;
	let upper = maximumFraction;
	let hitIndex = -1;
	for (let index = 0; index < shape.count; ++index) {
		const normalX = shape.normalX[index];
		const normalY = shape.normalY[index];
		const numerator = normalX * (shape.vertexX[index] - originX) + normalY * (shape.vertexY[index] - originY);
		const denominator = normalX * translationX + normalY * translationY;
		if (denominator === 0) {
			if (numerator < 0) {
				return false;
			}
		}
		else if (denominator < 0 && (numerator < lower * denominator || (numerator === 0 && hitIndex < 0))) {
			lower = numerator / denominator;
			hitIndex = index;
		}
		else if (denominator > 0 && numerator < upper * denominator) {
			upper = numerator / denominator;
		}
		if (upper < lower) {
			return false;
		}
	}
	if (hitIndex < 0) {
		return false;
	}
	lower = System.Math.max(0, lower);
	writeHit(work, lower, originX + lower * translationX, originY + lower * translationY, shape.normalX[hitIndex], shape.normalY[hitIndex]);
	return true;
}

//==============================================================================
// 광선과 원.
//==============================================================================
/**
 * @param { number } centerX
 * @param { number } centerY
 * @param { number } radius
 * @param { number } originX
 * @param { number } originY
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } maximumFraction
 * @param { QueryWork2D } work
 * @returns { boolean }
 */
function rayCastCircle(centerX, centerY, radius, originX, originY, translationX, translationY, maximumFraction, work) {
	const offsetX = originX - centerX;
	const offsetY = originY - centerY;
	const lengthSquared = translationX * translationX + translationY * translationY;
	const approach = offsetX * translationX + offsetY * translationY;
	const excess = offsetX * offsetX + offsetY * offsetY - radius * radius;
	if (excess < 0 || !(approach < 0)) {
		return false;
	}
	// 광선 위에서 원 중심에 가장 가까운 점.
	const nearest = -approach / lengthSquared;
	const closestX = offsetX + nearest * translationX;
	const closestY = offsetY + nearest * translationY;
	const remainder = radius * radius - (closestX * closestX + closestY * closestY);
	if (remainder < 0) {
		return false;
	}
	const fraction = System.Math.max(0, nearest - System.Math.sqrt(remainder / lengthSquared));
	if (fraction > maximumFraction) {
		return false;
	}
	const pointX = originX + fraction * translationX;
	const pointY = originY + fraction * translationY;
	const normalX = pointX - centerX;
	const normalY = pointY - centerY;
	const length = System.Math.sqrt(normalX * normalX + normalY * normalY);
	writeHit(work, fraction, pointX, pointY, normalX / length, normalY / length);
	return true;
}

//==============================================================================
// 광선과 선분. (법선은 광선 쪽, 한쪽만 막는 사슬은 뒤에서 쏜 광선이 지나간다)
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } originX
 * @param { number } originY
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } maximumFraction
 * @param { QueryWork2D } work
 * @returns { boolean }
 */
function rayCastSegment(shape, originX, originY, translationX, translationY, maximumFraction, work) {
	const normalX = shape.normalX[0];
	const normalY = shape.normalY[0];
	const numerator = normalX * (shape.vertexX[0] - originX) + normalY * (shape.vertexY[0] - originY);
	const denominator = normalX * translationX + normalY * translationY;
	if (denominator === 0 || (shape.isChain && shape.isOneSided && denominator > 0)) {
		return false;
	}
	const fraction = numerator / denominator;
	if (!(fraction >= 0 && fraction <= maximumFraction)) {
		return false;
	}
	const pointX = originX + fraction * translationX;
	const pointY = originY + fraction * translationY;
	const edgeX = shape.vertexX[1] - shape.vertexX[0];
	const edgeY = shape.vertexY[1] - shape.vertexY[0];
	const along = (pointX - shape.vertexX[0]) * edgeX + (pointY - shape.vertexY[0]) * edgeY;
	if (along < 0 || along > edgeX * edgeX + edgeY * edgeY) {
		return false;
	}
	const sign = denominator < 0 ? 1 : -1;
	writeHit(work, System.Math.max(0, fraction), pointX, pointY, sign * normalX, sign * normalY);
	return true;
}

//==============================================================================
// 광선과 둥근 모양. (캡슐과 모서리가 둥근 다각형, 반지름만큼 민 변과 꼭짓점의 원 가운데 가장 먼저 맞는 것)
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } originX
 * @param { number } originY
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } maximumFraction
 * @param { QueryWork2D } work
 * @returns { boolean }
 */
function rayCastRounded(shape, originX, originY, translationX, translationY, maximumFraction, work) {
	const isInside = isPointInRounded(shape, originX, originY);
	if (isInside) {
		return false;
	}
	let bestFraction = maximumFraction;
	let isHit = false;
	for (let index = 0; index < shape.count; ++index) {
		const nextIndex = index + 1 < shape.count ? index + 1 : 0;
		const normalX = shape.normalX[index];
		const normalY = shape.normalY[index];
		const startX = shape.vertexX[index] + shape.radius * normalX;
		const startY = shape.vertexY[index] + shape.radius * normalY;
		const numerator = normalX * (startX - originX) + normalY * (startY - originY);
		const denominator = normalX * translationX + normalY * translationY;
		if (denominator < 0 && numerator <= SURFACE_TOLERANCE * shape.radius) {
			const fraction = System.Math.max(0, numerator / denominator);
			const pointX = originX + fraction * translationX;
			const pointY = originY + fraction * translationY;
			const edgeX = shape.vertexX[nextIndex] - shape.vertexX[index];
			const edgeY = shape.vertexY[nextIndex] - shape.vertexY[index];
			const along = (pointX - startX) * edgeX + (pointY - startY) * edgeY;
			if (fraction <= bestFraction && along >= 0 && along <= edgeX * edgeX + edgeY * edgeY) {
				bestFraction = fraction;
				isHit = true;
				writeHit(work, fraction, pointX, pointY, normalX, normalY);
			}
		}
		const previousFraction = work.fraction;
		const previousPointX = work.pointX;
		const previousPointY = work.pointY;
		const previousNormalX = work.normalX;
		const previousNormalY = work.normalY;
		const isCircleHit = rayCastCircle(shape.vertexX[index], shape.vertexY[index], shape.radius, originX, originY, translationX, translationY, bestFraction, work);
		if (isCircleHit && (!isHit || work.fraction < bestFraction)) {
			bestFraction = work.fraction;
			isHit = true;
		}
		else if (isCircleHit) {
			writeHit(work, previousFraction, previousPointX, previousPointY, previousNormalX, previousNormalY);
		}
	}
	return isHit;
}

//==============================================================================
// 점이 둥근 모양 속에 있는지. (겉면 위는 밖으로 본다)
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } pointX
 * @param { number } pointY
 * @returns { boolean }
 */
function isPointInRounded(shape, pointX, pointY) {
	let isInside = shape.count >= 3;
	for (let index = 0; index < shape.count && isInside; ++index) {
		const height = shape.normalX[index] * (pointX - shape.vertexX[index]) + shape.normalY[index] * (pointY - shape.vertexY[index]);
		isInside = height < 0;
	}
	if (isInside) {
		return true;
	}
	const radiusSquared = shape.radius * shape.radius;
	for (let index = 0; index < shape.count; ++index) {
		const nextIndex = index + 1 < shape.count ? index + 1 : 0;
		const distanceResult = computeSegmentDistance(shape.vertexX[index], shape.vertexY[index], shape.vertexX[nextIndex], shape.vertexY[nextIndex], pointX, pointY, pointX, pointY);
		if (distanceResult[2] < radiusSquared) {
			return true;
		}
	}
	return false;
}

//==============================================================================
// 볼록 모양을 옮기며 모양에 맞닿는 때 찾기. (맞으면 참, 답은 work 의 fraction, point, normal)
// - isMover 면 캐릭터 이동기의 쓸기다. 이미 닿아 있으면 다가갈 때만 막는다.
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { WorldShape2D } moving
 * @param { number } translationX
 * @param { number } translationY
 * @param { number } maximumFraction
 * @param { number } skin
 * @param { boolean } isMover
 * @param { QueryWork2D } work
 * @returns { boolean }
 */
export function castShapeOnShape(shape, moving, translationX, translationY, maximumFraction, skin, isMover, work) {
	const result = work.distance;
	const speed = shape.isChain ? shape.normalX[0] * translationX + shape.normalY[0] * translationY : 0;
	const height = shape.isChain ? shape.normalX[0] * (moving.centerX - shape.vertexX[0]) + shape.normalY[0] * (moving.centerY - shape.vertexY[0]) : 0;
	if (shape.isChain && shape.isOneSided && (height < 0 || speed > 0)) {
		return false;
	}
	const isHit = castPoints(shape, moving, shape.radius + moving.radius, translationX, translationY, maximumFraction, skin, isMover, result);
	if (!isHit) {
		return false;
	}
	let normalX = result.normalX;
	let normalY = result.normalY;
	if (shape.isChain && (isMover || result.fraction > 0)) {
		// 이웃 선분과의 이음매에 맞은 기운 법선은 면 법선으로.
		const kind = classifyChainNormal(shape, normalX, normalY, moving.centerX, moving.centerY);
		if (kind === ChainNormal2D.front || kind === ChainNormal2D.back) {
			const edge = kind === ChainNormal2D.front ? 0 : 1;
			normalX = shape.normalX[edge];
			normalY = shape.normalY[edge];
			// 면을 따라 옮기는 중이면 이음매는 막지 않는다.
			const length = System.Math.sqrt(translationX * translationX + translationY * translationY);
			if (isMover && !(-(normalX * translationX + normalY * translationY) > MOVER_APPROACH * length)) {
				return false;
			}
		}
	}
	writeHit(work, result.fraction, result.pointAX + shape.radius * result.normalX, result.pointAY + shape.radius * result.normalY, normalX, normalY);
	return true;
}

//==============================================================================
// 볼록 모양이 모양과 겹치는지. (닿기만 한 것은 겹친 것이 아니다)
//==============================================================================
/**
 * @param { WorldShape2D } other
 * @param { WorldShape2D } shape
 * @param { QueryWork2D } work
 * @returns { boolean }
 */
export function isShapeOverlapped(other, shape, work) {
	const result = work.distance;
	computeDistance(other, shape, 0, 0, result);
	const radius = other.radius + shape.radius;
	return radius > 0 ? result.distance < radius : result.distance === 0;
}

//==============================================================================
// 모양의 꼭짓점을 법선에 비춘 가장 작은 값.
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { number } normalX
 * @param { number } normalY
 * @returns { number }
 */
export function projectMinimum(shape, normalX, normalY) {
	let minimum = shape.vertexX[0] * normalX + shape.vertexY[0] * normalY;
	for (let index = 1; index < shape.pointCount; ++index) {
		minimum = System.Math.min(minimum, shape.vertexX[index] * normalX + shape.vertexY[index] * normalY);
	}
	return minimum;
}

//==============================================================================
// 볼록 모양이 모양에 겹친 깊이와 밀어낼 방향. (겹쳤으면 참, work 의 fraction 에 깊이, normal 에 모양의 바깥 방향, point 에 모양 위의 점)
//==============================================================================
/**
 * @param { WorldShape2D } other
 * @param { WorldShape2D } shape
 * @param { QueryWork2D } work
 * @returns { boolean }
 */
export function computeShapePenetration(other, shape, work) {
	const result = work.distance;
	const isOneSided = other.isChain && other.isOneSided;
	if (isOneSided && other.normalX[0] * (shape.centerX - other.vertexX[0]) + other.normalY[0] * (shape.centerY - other.vertexY[0]) < 0) {
		return false;
	}
	computeDistance(other, shape, 0, 0, result);
	const radius = other.radius + shape.radius;
	if (result.distance >= radius) {
		return false;
	}
	if (result.distance > 0) {
		let normalX = result.normalX;
		let normalY = result.normalY;
		if (other.isChain) {
			const kind = classifyChainNormal(other, normalX, normalY, shape.centerX, shape.centerY);
			if (kind === ChainNormal2D.front || kind === ChainNormal2D.back) {
				const edge = kind === ChainNormal2D.front ? 0 : 1;
				normalX = other.normalX[edge];
				normalY = other.normalY[edge];
			}
		}
		writeHit(work, radius - result.distance, result.pointAX + other.radius * result.normalX, result.pointAY + other.radius * result.normalY, normalX, normalY);
		return true;
	}
	// 뼈대까지 겹쳤으면 가장 얕은 면으로, 면이 없는 모양이면 중심에서 멀어지는 쪽으로.
	let bestSeparation = -System.Number.MAX_VALUE;
	let normalX = shape.centerX - other.centerX;
	let normalY = shape.centerY - other.centerY;
	const edgeCount = isOneSided ? 1 : other.count;
	for (let index = 0; index < edgeCount; ++index) {
		const separation = projectMinimum(shape, other.normalX[index], other.normalY[index]) - (other.vertexX[index] * other.normalX[index] + other.vertexY[index] * other.normalY[index]);
		if (separation > bestSeparation) {
			bestSeparation = separation;
			normalX = other.normalX[index];
			normalY = other.normalY[index];
		}
	}
	if (edgeCount === 0) {
		bestSeparation = 0;
		const length = System.Math.sqrt(normalX * normalX + normalY * normalY);
		if (length > 0) {
			normalX = normalX / length;
			normalY = normalY / length;
		}
		else {
			normalY = -1;
		}
	}
	writeHit(work, radius - bestSeparation, result.pointAX, result.pointAY, normalX, normalY);
	return true;
}


//==============================================================================
// 몸 하나가 걸음 동안 움직인 길. (질량 중심과 돌림의 처음과 끝)
//==============================================================================
export class BodySweep2D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.localCenterX = 0;
		this.localCenterY = 0;
		this.startX = 0;
		this.startY = 0;
		this.endX = 0;
		this.endY = 0;
		this.startCosine = 1;
		this.startSine = 0;
		this.endCosine = 1;
		this.endSine = 0;
		this.angle = 0; // 걸음 동안 돈 각도의 넉넉한 어림.
	}
}

//==============================================================================
// 그 몫에서 점 하나를 셈하기. (자리는 곧게, 돌림은 섞어 길이를 맞춘다)
//==============================================================================
/**
 * @param { BodySweep2D } sweep
 * @param { number } fraction
 * @param { number } localX
 * @param { number } localY
 * @param { WorldShape2D } target
 * @param { number } index
 */
function moveSweptPoint(sweep, fraction, localX, localY, target, index) {
	const rest = 1 - fraction;
	let cosine = rest * sweep.startCosine + fraction * sweep.endCosine;
	let sine = rest * sweep.startSine + fraction * sweep.endSine;
	const lengthSquared = cosine * cosine + sine * sine;
	const scale = lengthSquared > 0 ? 1 / System.Math.sqrt(lengthSquared) : 0;
	cosine = cosine * scale;
	sine = sine * scale;
	const offsetX = localX - sweep.localCenterX;
	const offsetY = localY - sweep.localCenterY;
	target.vertexX[index] = cosine * offsetX - sine * offsetY + (rest * sweep.startX + fraction * sweep.endX);
	target.vertexY[index] = sine * offsetX + cosine * offsetY + (rest * sweep.startY + fraction * sweep.endY);
}

//==============================================================================
// 움직이는 볼록 모양이 모양에 맞닿는 때. (보수적 전진, 닿지 않으면 maximumFraction, 맞은 법선은 work.distance 에 남는다)
// - 처음부터 닿아 있으면 모양 속의 작은 원(중심, coreRadius 의 반)만 뚫지 않게 본다.
//==============================================================================
/**
 * @param { WorldShape2D } shape
 * @param { ShapeData2D } moving
 * @param { BodySweep2D } sweep
 * @param { number } extent
 * @param { number } coreRadius
 * @param { number } target
 * @param { number } maximumFraction
 * @param { QueryWork2D } work
 * @returns { number }
 */
export function computeShapeImpact(shape, moving, sweep, extent, coreRadius, target, maximumFraction, work) {
	if (shape.type === ShapeType2D.segment) {
		// 중심이 걸음 뒤에도 앞면에서 충분히 떨어져 있으면 뚫을 수 없다.
		const startHeight = shape.normalX[0] * (sweep.startX - shape.vertexX[0]) + shape.normalY[0] * (sweep.startY - shape.vertexY[0]);
		const endHeight = shape.normalX[0] * (sweep.endX - shape.vertexX[0]) + shape.normalY[0] * (sweep.endY - shape.vertexY[0]);
		if (shape.isChain && shape.isOneSided && startHeight < 0) {
			return maximumFraction;
		}
		if ((startHeight >= 0 && endHeight >= 0.75 * coreRadius) || (startHeight < 0 && endHeight <= -0.75 * coreRadius)) {
			return maximumFraction;
		}
	}
	const moved = work.moved;
	moved.count = moving.count;
	moved.pointCount = System.Math.max(1, moving.count);
	const result = work.distance;
	const pathX = sweep.endX - sweep.startX;
	const pathY = sweep.endY - sweep.startY;
	const totalRadius = shape.radius + moving.radius;
	const turnDistance = sweep.angle * extent;
	let fraction = 0;
	for (let iteration = 0; iteration < MAXIMUM_IMPACT_ITERATIONS; ++iteration) {
		if (moving.count === 0) {
			moveSweptPoint(sweep, fraction, moving.centerX, moving.centerY, moved, 0);
		}
		else {
			for (let index = 0; index < moving.count; ++index) {
				moveSweptPoint(sweep, fraction, moving.vertexX[index], moving.vertexY[index], moved, index);
			}
		}
		computeDistance(shape, moved, 0, 0, result);
		const separation = result.distance - totalRadius;
		if (separation <= 1.5 * target) {
			if (iteration > 0) {
				return fraction;
			}
			// 처음부터 닿아 있다. (구르거나 미끄러지는 중이면 막지 않는다)
			const core = work.core;
			core.pointCount = 1;
			moveSweptPoint(sweep, 1, moving.centerX, moving.centerY, core, 0);
			const endX = core.vertexX[0];
			const endY = core.vertexY[0];
			moveSweptPoint(sweep, 0, moving.centerX, moving.centerY, core, 0);
			const coreX = endX - core.vertexX[0];
			const coreY = endY - core.vertexY[0];
			const coreDistance = shape.radius + 0.5 * coreRadius;
			computeDistance(shape, core, 0, 0, result);
			if (result.distance <= coreDistance) {
				// 작은 원까지 파고든 채 더 들어가려 하면 그 자리에 세운다. (중심이 넘어갔으면 막지 않는다)
				const isEntering = result.distance > 0 && result.normalX * coreX + result.normalY * coreY < 0;
				return isEntering ? 0 : maximumFraction;
			}
			const isHit = castPoints(shape, core, coreDistance, coreX, coreY, maximumFraction, target, false, result);
			return isHit ? result.fraction : maximumFraction;
		}
		const speed = -(result.normalX * pathX + result.normalY * pathY) + turnDistance;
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
