//==============================================================================
// glTF CUBICSPLINE 키의 셈. (안쪽용, 모델의 재생, 툰의 GLB 읽기, 3D 애니메이션 클립이 나눠 쓴다)
// - 키마다 들어오는 접선, 값, 나가는 접선이 칸 수씩 차례로 든다. (glTF 2.0 의 CUBICSPLINE 출력, 배열 속성인 모프 가중치도 묶음마다 타깃 수만큼)
// - 두 엔진이 같은 비트를 내게 러스트 판 src/graphics3d/cubicspline.rs 와 셈의 차례가 같다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 키 하나에 든 묶음 수. (들어오는 접선, 값, 나가는 접선)
export const CUBIC_SPLINE_GROUP_COUNT = 3;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 두 키 사이의 한 칸 셈하기. (에르미트, 접선에는 키 간격을 곱한다. factor 가 0 이면 앞 키의 값, 1 이면 다음 키의 값 그대로)
//==============================================================================
/**
 * @param { ArrayLike<number> } values 키마다 (접선, 값, 접선) 을 이은 배열.
 * @param { number } keyIndex 앞 키 번호.
 * @param { number } nextKeyIndex 다음 키 번호.
 * @param { number } componentCount 묶음 하나의 칸 수.
 * @param { number } componentIndex 셈할 칸.
 * @param { number } spanDuration 두 키의 간격. (초)
 * @param { number } factor 두 키 사이의 몫. (0 ~ 1)
 * @returns { number } 그 칸의 값. (돌림은 네 칸을 셈한 뒤 정규화해야 한다)
 */
export function sampleCubicSpline(values, keyIndex, nextKeyIndex, componentCount, componentIndex, spanDuration, factor) {
	const keyOffset = keyIndex * componentCount * CUBIC_SPLINE_GROUP_COUNT + componentIndex;
	const nextKeyOffset = nextKeyIndex * componentCount * CUBIC_SPLINE_GROUP_COUNT + componentIndex;
	const fromValue = values[keyOffset + componentCount];
	const fromTangent = values[keyOffset + componentCount * 2] * spanDuration;
	const toTangent = values[nextKeyOffset] * spanDuration;
	const toValue = values[nextKeyOffset + componentCount];
	const squaredFactor = factor * factor;
	const cubedFactor = squaredFactor * factor;
	return fromValue * (2 * cubedFactor - 3 * squaredFactor + 1) + fromTangent * (cubedFactor - 2 * squaredFactor + factor) + toValue * (3 * squaredFactor - 2 * cubedFactor) + toTangent * (cubedFactor - squaredFactor);
}
