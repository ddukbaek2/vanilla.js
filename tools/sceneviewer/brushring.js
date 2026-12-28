//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { subtractVector } from "./scenemath.js";
import { createScreenRay, projectPoint } from "./viewcamera.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const RING_POINT_COUNT = 72;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 땅을 따라가는 원의 화면 점들. (지형 붓과 폴리지 붓의 자국, 땅 밖이거나 카메라 뒤면 null, isHidden 은 언덕에 가린 점)
//==============================================================================
/**
 * @param { object } frame - 화면의 카메라.
 * @param { { x: number, z: number } } center - 월드의 가운데.
 * @param { number } radius - 반지름. (미터)
 * @param { Function } readHeight - (x, z) => 월드의 땅 높이. (땅 밖이면 null)
 * @param { Function | null } pickGround - (빛줄기) => { distance } | null. (null 이면 가린 점을 보지 않는다)
 * @returns { Array<{ x: number, y: number, isHidden: boolean } | null> } 화면의 점.
 */
export function readBrushRing(frame, center, radius, readHeight, pickGround) {
	return System.Array.from({ length: RING_POINT_COUNT }, (item, index) => {
		const angle = index / RING_POINT_COUNT * System.Math.PI * 2;
		const [x, z] = [center.x + System.Math.cos(angle) * radius, center.z + System.Math.sin(angle) * radius];
		const height = readHeight(x, z);
		const point = [x, height, z];
		const projected = height !== null ? projectPoint(frame, point) : null;
		if (projected === null) {
			return null;
		}
		let isHidden = false;
		if (pickGround !== null) {
			const ray = createScreenRay(frame, projected.x, projected.y);
			const nearHit = pickGround(ray);
			const distance = System.Math.hypot(...subtractVector(point, ray.origin));
			isHidden = nearHit !== null && nearHit.distance < distance - System.Math.max(0.05, distance * 0.01);
		}
		return { x: projected.x, y: projected.y, isHidden: isHidden };
	});
}

//==============================================================================
// 붓 자국 그리기. (바깥 원과 온 힘이 닿는 안쪽 원, 언덕 뒤로 간 곳은 흐리게)
//==============================================================================
export function drawBrushRings(context, outerRing, innerRing, strength, color) {
	if (outerRing.every((point) => point !== null)) {
		context.beginPath();
		outerRing.forEach((point, index) => index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y));
		context.closePath();
		context.globalAlpha = 0.05 + 0.1 * strength;
		context.fillStyle = color;
		context.fill();
		context.globalAlpha = 1;
	}
	drawRing(context, outerRing, "rgba(0,0,0,0.45)", 4, 1);
	drawRing(context, outerRing, color, 1.8, 1);
	if (innerRing !== null) {
		drawRing(context, innerRing, color, 1, 0.75);
	}
}

//==============================================================================
// 원 그리기. (가린 곳은 흐리게)
//==============================================================================
export function drawRing(context, pointList, color, width, alpha) {
	context.strokeStyle = color;
	context.lineWidth = width;
	for (const isHidden of [false, true]) {
		context.globalAlpha = isHidden ? alpha * 0.28 : alpha;
		context.beginPath();
		pointList.forEach((point, index) => {
			const next = pointList[(index + 1) % pointList.length];
			if (point !== null && next !== null && (point.isHidden || next.isHidden) === isHidden) {
				context.moveTo(point.x, point.y);
				context.lineTo(next.x, next.y);
			}
		});
		context.stroke();
	}
	context.globalAlpha = 1;
}
