//==============================================================================
// 포함 모듈 목록.
//==============================================================================
// 옮긴 원문: Box2D 3 의 셈에서 옮김, MIT, THIRD_PARTY_LICENSES.md
const System = globalThis;
import { Object } from "../base/object.js";


//==============================================================================
// 부드러움. (치우침 비율, 질량 배율, 충격 배율, 안에서 쓴다, 2D 와 3D 물리의 풀이가 같이 쓴다)
//==============================================================================
export class Softness extends Object {
	//==============================================================================
	// 생성. (단단함)
	//==============================================================================
	constructor() {
		super();
		this.biasRate = 0;
		this.massScale = 1;
		this.impulseScale = 0;
	}
}

//==============================================================================
// 헤르츠와 감쇠비로 부드러움 짓기. (헤르츠가 0 이면 단단함)
//==============================================================================
/**
 * @param { number } hertz 고유 진동수.
 * @param { number } dampingRatio 감쇠비.
 * @param { number } subStepTime 하위 걸음 시간.
 * @returns { Softness }
 */
export function makeSoftness(hertz, dampingRatio, subStepTime) {
	const softness = new Softness();
	if (hertz === 0) {
		return softness;
	}
	const omega = 2 * System.Math.PI * hertz;
	const factor1 = 2 * dampingRatio + subStepTime * omega;
	const factor2 = subStepTime * omega * factor1;
	const factor3 = 1 / (1 + factor2);
	softness.biasRate = omega / factor1;
	softness.massScale = factor2 * factor3;
	softness.impulseScale = factor3;
	return softness;
}
