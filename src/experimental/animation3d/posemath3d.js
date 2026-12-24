//==============================================================================
// 자세 셈의 바탕 함수. (안쪽용, 배열 위의 쿼터니언과 벡터 셈이라 객체를 만들지 않는다)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 쿼터니언은 배열의 네 칸(x, y, z, w), 벡터는 세 칸이다. 읽은 값을 먼저 꺼내므로 결과 칸이 입력 칸과 같아도 된다.
// - 러스트 판 posemath3d.rs 와 셈의 차례가 같다. (러스트의 구면 선형 섞기는 운영체제의 삼각 함수라 마지막 비트가 다를 수 있다)
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// slerp 대신 선형으로 섞는 문턱. (Quaternion.slerp 와 같다)
const SLERP_LINEAR_THRESHOLD = 0.9995;

// 길이나 1 + 내적이 이보다 작으면 0 으로 본다.
export const POSE_MATH_EPSILON = 1e-9;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 쿼터니언 곱. (left x right, 오른쪽 돌림을 먼저 건다)
//==============================================================================
/**
 * @param { Float64Array } out 결과 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { Float64Array } left 왼쪽 배열.
 * @param { number } leftOffset 왼쪽의 첫 칸.
 * @param { Float64Array } right 오른쪽 배열.
 * @param { number } rightOffset 오른쪽의 첫 칸.
 */
export function multiplyQuaternion(out, outOffset, left, leftOffset, right, rightOffset) {
	const leftX = left[leftOffset];
	const leftY = left[leftOffset + 1];
	const leftZ = left[leftOffset + 2];
	const leftW = left[leftOffset + 3];
	const rightX = right[rightOffset];
	const rightY = right[rightOffset + 1];
	const rightZ = right[rightOffset + 2];
	const rightW = right[rightOffset + 3];
	out[outOffset] = leftW * rightX + leftX * rightW + leftY * rightZ - leftZ * rightY;
	out[outOffset + 1] = leftW * rightY - leftX * rightZ + leftY * rightW + leftZ * rightX;
	out[outOffset + 2] = leftW * rightZ + leftX * rightY - leftY * rightX + leftZ * rightW;
	out[outOffset + 3] = leftW * rightW - leftX * rightX - leftY * rightY - leftZ * rightZ;
}

//==============================================================================
// 켤레를 왼쪽에 곱하기. (left 의 거꾸로 돌림 x right, 단위 쿼터니언일 때 역과 같다)
//==============================================================================
/**
 * @param { Float64Array } out 결과 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { Float64Array } left 거꾸로 돌릴 쪽 배열.
 * @param { number } leftOffset 거꾸로 돌릴 쪽의 첫 칸.
 * @param { Float64Array } right 오른쪽 배열.
 * @param { number } rightOffset 오른쪽의 첫 칸.
 */
export function multiplyConjugateQuaternion(out, outOffset, left, leftOffset, right, rightOffset) {
	const leftX = -left[leftOffset];
	const leftY = -left[leftOffset + 1];
	const leftZ = -left[leftOffset + 2];
	const leftW = left[leftOffset + 3];
	const rightX = right[rightOffset];
	const rightY = right[rightOffset + 1];
	const rightZ = right[rightOffset + 2];
	const rightW = right[rightOffset + 3];
	out[outOffset] = leftW * rightX + leftX * rightW + leftY * rightZ - leftZ * rightY;
	out[outOffset + 1] = leftW * rightY - leftX * rightZ + leftY * rightW + leftZ * rightX;
	out[outOffset + 2] = leftW * rightZ + leftX * rightY - leftY * rightX + leftZ * rightW;
	out[outOffset + 3] = leftW * rightW - leftX * rightX - leftY * rightY - leftZ * rightZ;
}

//==============================================================================
// 쿼터니언 정규화. (길이가 0 이면 단위 쿼터니언)
//==============================================================================
/**
 * @param { Float64Array } values 쿼터니언이 든 배열. (제자리에서 고친다)
 * @param { number } offset 첫 칸.
 */
export function normalizeQuaternion(values, offset) {
	const x = values[offset];
	const y = values[offset + 1];
	const z = values[offset + 2];
	const w = values[offset + 3];
	const length = System.Math.sqrt(x * x + y * y + z * z + w * w);
	if (length > 0) {
		values[offset] = x / length;
		values[offset + 1] = y / length;
		values[offset + 2] = z / length;
		values[offset + 3] = w / length;
	}
	else {
		values[offset] = 0;
		values[offset + 1] = 0;
		values[offset + 2] = 0;
		values[offset + 3] = 1;
	}
}

//==============================================================================
// 정규화 선형 섞기. (가까운 쪽으로 돈다)
//==============================================================================
/**
 * @param { Float64Array } out 결과 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { Float64Array } from 처음 배열.
 * @param { number } fromOffset 처음의 첫 칸.
 * @param { Float64Array } to 끝 배열.
 * @param { number } toOffset 끝의 첫 칸.
 * @param { number } ratio 끝의 몫. (0 ~ 1)
 */
export function lerpQuaternion(out, outOffset, from, fromOffset, to, toOffset, ratio) {
	const dotProduct = from[fromOffset] * to[toOffset] + from[fromOffset + 1] * to[toOffset + 1] + from[fromOffset + 2] * to[toOffset + 2] + from[fromOffset + 3] * to[toOffset + 3];
	const fromWeight = 1 - ratio;
	const toWeight = dotProduct < 0 ? -ratio : ratio;
	for (let componentIndex = 0; componentIndex < 4; ++componentIndex) {
		out[outOffset + componentIndex] = from[fromOffset + componentIndex] * fromWeight + to[toOffset + componentIndex] * toWeight;
	}
	normalizeQuaternion(out, outOffset);
}

//==============================================================================
// 구면 선형 섞기. (Quaternion.slerp 와 같은 셈)
//==============================================================================
/**
 * @param { Float64Array } out 결과 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { ArrayLike<number> } from 처음 배열.
 * @param { number } fromOffset 처음의 첫 칸.
 * @param { ArrayLike<number> } to 끝 배열.
 * @param { number } toOffset 끝의 첫 칸.
 * @param { number } ratio 끝의 몫. (0 ~ 1)
 */
export function slerpQuaternion(out, outOffset, from, fromOffset, to, toOffset, ratio) {
	const fromX = from[fromOffset];
	const fromY = from[fromOffset + 1];
	const fromZ = from[fromOffset + 2];
	const fromW = from[fromOffset + 3];
	let toX = to[toOffset];
	let toY = to[toOffset + 1];
	let toZ = to[toOffset + 2];
	let toW = to[toOffset + 3];
	let dotProduct = fromX * toX + fromY * toY + fromZ * toZ + fromW * toW;
	if (dotProduct < 0) {
		dotProduct = -dotProduct;
		toX = -toX;
		toY = -toY;
		toZ = -toZ;
		toW = -toW;
	}
	let fromWeight = 1 - ratio;
	let toWeight = ratio;
	if (dotProduct < SLERP_LINEAR_THRESHOLD) {
		const angle = System.Math.acos(dotProduct);
		const sinAngle = System.Math.sin(angle);
		fromWeight = System.Math.sin((1 - ratio) * angle) / sinAngle;
		toWeight = System.Math.sin(ratio * angle) / sinAngle;
	}
	out[outOffset] = fromX * fromWeight + toX * toWeight;
	out[outOffset + 1] = fromY * fromWeight + toY * toWeight;
	out[outOffset + 2] = fromZ * fromWeight + toZ * toWeight;
	out[outOffset + 3] = fromW * fromWeight + toW * toWeight;
	normalizeQuaternion(out, outOffset);
}

//==============================================================================
// 벡터 돌리기.
//==============================================================================
/**
 * @param { Float64Array } out 결과 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { Float64Array } rotation 쿼터니언이 든 배열.
 * @param { number } rotationOffset 쿼터니언의 첫 칸.
 * @param { number } x 벡터 x.
 * @param { number } y 벡터 y.
 * @param { number } z 벡터 z.
 */
export function rotateVector(out, outOffset, rotation, rotationOffset, x, y, z) {
	const rotationX = rotation[rotationOffset];
	const rotationY = rotation[rotationOffset + 1];
	const rotationZ = rotation[rotationOffset + 2];
	const rotationW = rotation[rotationOffset + 3];
	const crossX = 2 * (rotationY * z - rotationZ * y);
	const crossY = 2 * (rotationZ * x - rotationX * z);
	const crossZ = 2 * (rotationX * y - rotationY * x);
	out[outOffset] = x + rotationW * crossX + (rotationY * crossZ - rotationZ * crossY);
	out[outOffset + 1] = y + rotationW * crossY + (rotationZ * crossX - rotationX * crossZ);
	out[outOffset + 2] = z + rotationW * crossZ + (rotationX * crossY - rotationY * crossX);
}

//==============================================================================
// 벡터 거꾸로 돌리기.
//==============================================================================
/**
 * @param { Float64Array } out 결과 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { Float64Array } rotation 쿼터니언이 든 배열. (단위 쿼터니언)
 * @param { number } rotationOffset 쿼터니언의 첫 칸.
 * @param { number } x 벡터 x.
 * @param { number } y 벡터 y.
 * @param { number } z 벡터 z.
 */
export function rotateVectorInverse(out, outOffset, rotation, rotationOffset, x, y, z) {
	const rotationX = -rotation[rotationOffset];
	const rotationY = -rotation[rotationOffset + 1];
	const rotationZ = -rotation[rotationOffset + 2];
	const rotationW = rotation[rotationOffset + 3];
	const crossX = 2 * (rotationY * z - rotationZ * y);
	const crossY = 2 * (rotationZ * x - rotationX * z);
	const crossZ = 2 * (rotationX * y - rotationY * x);
	out[outOffset] = x + rotationW * crossX + (rotationY * crossZ - rotationZ * crossY);
	out[outOffset + 1] = y + rotationW * crossY + (rotationZ * crossX - rotationX * crossZ);
	out[outOffset + 2] = z + rotationW * crossZ + (rotationX * crossY - rotationY * crossX);
}

//==============================================================================
// 벡터 정규화. (길이를 돌려준다, 길이가 0 이면 그대로 두고 0)
//==============================================================================
/**
 * @param { Float64Array } values 벡터가 든 배열. (제자리에서 고친다)
 * @param { number } offset 첫 칸.
 * @returns { number } 정규화하기 전의 길이.
 */
export function normalizeVector(values, offset) {
	const x = values[offset];
	const y = values[offset + 1];
	const z = values[offset + 2];
	const length = System.Math.sqrt(x * x + y * y + z * z);
	if (length > 0) {
		values[offset] = x / length;
		values[offset + 1] = y / length;
		values[offset + 2] = z / length;
	}
	return length;
}

//==============================================================================
// 수직인 단위 벡터 적기. (가장 짧은 칸의 축과 외적한다, 늘 같은 답)
//==============================================================================
/**
 * @param { Float64Array } out 결과 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { number } x 단위 벡터 x.
 * @param { number } y 단위 벡터 y.
 * @param { number } z 단위 벡터 z.
 */
export function writePerpendicularVector(out, outOffset, x, y, z) {
	const absoluteX = System.Math.abs(x);
	const absoluteY = System.Math.abs(y);
	const absoluteZ = System.Math.abs(z);
	if (absoluteX <= absoluteY && absoluteX <= absoluteZ) {
		out[outOffset] = 0;
		out[outOffset + 1] = z;
		out[outOffset + 2] = -y;
	}
	else if (absoluteY <= absoluteZ) {
		out[outOffset] = -z;
		out[outOffset + 1] = 0;
		out[outOffset + 2] = x;
	}
	else {
		out[outOffset] = y;
		out[outOffset + 1] = -x;
		out[outOffset + 2] = 0;
	}
	normalizeVector(out, outOffset);
}

//==============================================================================
// 한 방향을 다른 방향으로 옮기는 가장 짧은 돌림 적기. (정반대면 받은 축으로 반 바퀴)
//==============================================================================
/**
 * @param { Float64Array } out 결과 쿼터니언 배열.
 * @param { number } outOffset 결과의 첫 칸.
 * @param { Float64Array } from 처음 단위 벡터가 든 배열.
 * @param { number } fromOffset 처음의 첫 칸.
 * @param { Float64Array } to 끝 단위 벡터가 든 배열.
 * @param { number } toOffset 끝의 첫 칸.
 * @param { Float64Array | null } fallbackAxis 정반대일 때 쓸 축. (처음 방향에 수직인 몫만 쓴다, null 이면 아무 수직 축)
 * @param { number } fallbackAxisOffset 축의 첫 칸.
 */
export function writeRotationBetween(out, outOffset, from, fromOffset, to, toOffset, fallbackAxis, fallbackAxisOffset) {
	const fromX = from[fromOffset];
	const fromY = from[fromOffset + 1];
	const fromZ = from[fromOffset + 2];
	const toX = to[toOffset];
	const toY = to[toOffset + 1];
	const toZ = to[toOffset + 2];
	const w = 1 + (fromX * toX + fromY * toY + fromZ * toZ);
	if (w >= POSE_MATH_EPSILON) {
		out[outOffset] = fromY * toZ - fromZ * toY;
		out[outOffset + 1] = fromZ * toX - fromX * toZ;
		out[outOffset + 2] = fromX * toY - fromY * toX;
		out[outOffset + 3] = w;
		normalizeQuaternion(out, outOffset);
		return;
	}
	let axisLength = 0;
	if (fallbackAxis !== null) {
		const axisX = fallbackAxis[fallbackAxisOffset];
		const axisY = fallbackAxis[fallbackAxisOffset + 1];
		const axisZ = fallbackAxis[fallbackAxisOffset + 2];
		const along = axisX * fromX + axisY * fromY + axisZ * fromZ;
		out[outOffset] = axisX - fromX * along;
		out[outOffset + 1] = axisY - fromY * along;
		out[outOffset + 2] = axisZ - fromZ * along;
		axisLength = normalizeVector(out, outOffset);
	}
	if (axisLength < POSE_MATH_EPSILON) {
		writePerpendicularVector(out, outOffset, fromX, fromY, fromZ);
	}
	out[outOffset + 3] = 0;
}
