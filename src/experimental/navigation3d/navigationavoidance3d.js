//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 서로 피하기의 속도 고르기. (안에서 쓴다, 공개 API 아님)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 식은 상호 충돌 회피 ORCA 다. (van den Berg, Guy, Lin, Manocha, "Reciprocal n-Body Collision Avoidance", 2011)
//   이웃 하나마다 정한 시간 안에 부딪히지 않는 속도의 반평면을 하나 두고, 그 모두를 지키는 속도 가운데 바라는 속도와 가장 가까운 것을 고른다.
//   남의 코드를 옮기지 않고 논문의 식에서 짰다. 반평면은 (법선 n, 문턱 c) 로 두고 n x v >= c 가 바른 쪽이다.
// - 러스트 vanilla-engine 의 experimental::navigation3d::navigationavoidance3d 와 같은 셈, 같은 차례다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 나란한 선으로 보는 한도.
const PARALLEL_LIMIT = 0.0000001;
// 이미 겹친 에이전트가 떨어지는 데 쓰는 시간의 바닥. (초, 한 걸음에 튀어 나가지 않게)
const SEPARATION_TIME = 0.1;


//==============================================================================
// 반평면들. (앞의 fixedCount 개는 꼭 지킬 벽)
//==============================================================================
export class NavigationPlaneSet3D extends Object {
	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		super();
		this.normalX = [];
		this.normalZ = [];
		this.offset = [];
		this.fixedCount = 0;
	}

	//==============================================================================
	// 비우기.
	//==============================================================================
	clear() {
		this.normalX = [];
		this.normalZ = [];
		this.offset = [];
		this.fixedCount = 0;
	}

	//==============================================================================
	// 더하기.
	//==============================================================================
	/**
	 * @param { number } normalX
	 * @param { number } normalZ
	 * @param { number } offset
	 */
	add(normalX, normalZ, offset) {
		this.normalX.push(normalX);
		this.normalZ.push(normalZ);
		this.offset.push(offset);
	}

	//==============================================================================
	// 이웃 에이전트의 반평면 더하기.
	//==============================================================================
	/**
	 * @param { number } relativeX 이웃까지의 자리 차이.
	 * @param { number } relativeZ
	 * @param { number } velocityX 내 속도.
	 * @param { number } velocityZ
	 * @param { number } otherVelocityX 이웃의 속도.
	 * @param { number } otherVelocityZ
	 * @param { number } combinedRadius 두 반지름의 합.
	 * @param { number } timeHorizon 앞을 보는 시간.
	 * @param { number } timeStep
	 * @param { number } share 내가 피할 몫. (0 부터 1)
	 * @param { number } tieSign 자리와 속도가 모두 같을 때 갈라설 쪽. (1 이나 -1)
	 */
	addAgent(relativeX, relativeZ, velocityX, velocityZ, otherVelocityX, otherVelocityZ, combinedRadius, timeHorizon, timeStep, share, tieSign) {
		const differenceX = velocityX - otherVelocityX;
		const differenceZ = velocityZ - otherVelocityZ;
		const distanceSquared = relativeX * relativeX + relativeZ * relativeZ;
		const radiusSquared = combinedRadius * combinedRadius;
		let normalX = 0;
		let normalZ = 0;
		let push = 0; // 두 속도의 차가 법선 쪽으로 움직여야 하는 만큼.
		const isOverlapped = distanceSquared <= radiusSquared;
		const horizon = isOverlapped ? System.Math.max(timeStep, SEPARATION_TIME) : timeHorizon;
		// 잘린 원뿔의 앞 원. (가운데 relative / horizon, 반지름 combinedRadius / horizon)
		const fromCenterX = differenceX - relativeX / horizon;
		const fromCenterZ = differenceZ - relativeZ / horizon;
		const lengthSquared = fromCenterX * fromCenterX + fromCenterZ * fromCenterZ;
		const along = fromCenterX * relativeX + fromCenterZ * relativeZ;
		if (isOverlapped || (along < 0 && along * along > radiusSquared * lengthSquared)) {
			const length = System.Math.sqrt(lengthSquared);
			if (length > 0) {
				normalX = fromCenterX / length;
				normalZ = fromCenterZ / length;
			}
			else {
				normalX = tieSign;
			}
			push = combinedRadius / horizon - length;
		}
		else {
			// 원뿔의 가까운 옆선. (원점에서 이웃 둘레에 그은 접선)
			const leg = System.Math.sqrt(distanceSquared - radiusSquared);
			if (relativeX * fromCenterZ - relativeZ * fromCenterX > 0) {
				normalX = -(relativeX * combinedRadius + relativeZ * leg) / distanceSquared;
				normalZ = (relativeX * leg - relativeZ * combinedRadius) / distanceSquared;
			}
			else {
				normalX = (relativeZ * leg - relativeX * combinedRadius) / distanceSquared;
				normalZ = -(relativeX * leg + relativeZ * combinedRadius) / distanceSquared;
			}
			push = -(differenceX * normalX + differenceZ * normalZ);
		}
		this.add(normalX, normalZ, normalX * velocityX + normalZ * velocityZ + share * push);
	}

	//==============================================================================
	// 한 선 위에서 가장 좋은 속도. (앞의 반평면들과 빠르기 한도를 지킨다, 없으면 거짓)
	//==============================================================================
	/**
	 * @param { number } plane
	 * @param { number } maximumSpeed
	 * @param { number } targetX
	 * @param { number } targetZ
	 * @param { boolean } isDirection 바라는 값이 방향인지. (그쪽으로 가장 멀리)
	 * @param { Float64Array } velocity
	 * @returns { boolean }
	 */
	#solveLine(plane, maximumSpeed, targetX, targetZ, isDirection, velocity) {
		const normalX = this.normalX[plane];
		const normalZ = this.normalZ[plane];
		const offset = this.offset[plane];
		const spanSquared = maximumSpeed * maximumSpeed - offset * offset;
		if (spanSquared < 0) {
			return false;
		}
		const span = System.Math.sqrt(spanSquared);
		const originX = normalX * offset;
		const originZ = normalZ * offset;
		const lineX = -normalZ;
		const lineZ = normalX;
		let low = -span;
		let high = span;
		for (let other = 0; other < plane; ++other) {
			const slope = this.normalX[other] * lineX + this.normalZ[other] * lineZ;
			const need = this.offset[other] - (this.normalX[other] * originX + this.normalZ[other] * originZ);
			if (System.Math.abs(slope) <= PARALLEL_LIMIT) {
				if (need > PARALLEL_LIMIT) {
					return false;
				}
				continue;
			}
			const bound = need / slope;
			if (slope > 0) {
				if (bound > low) {
					low = bound;
				}
			}
			else if (bound < high) {
				high = bound;
			}
			if (low > high) {
				return false;
			}
		}
		const along = isDirection ? targetX * lineX + targetZ * lineZ : (targetX - originX) * lineX + (targetZ - originZ) * lineZ;
		let place = along;
		if (isDirection) {
			place = along > 0 ? high : low;
		}
		else if (along < low) {
			place = low;
		}
		else if (along > high) {
			place = high;
		}
		velocity[0] = originX + lineX * place;
		velocity[1] = originZ + lineZ * place;
		return true;
	}

	//==============================================================================
	// 반평면들을 차례로 지키며 고르기. (다 지켰으면 반평면 수, 아니면 처음 지키지 못한 번호)
	//==============================================================================
	/**
	 * @param { number } maximumSpeed
	 * @param { number } targetX
	 * @param { number } targetZ
	 * @param { boolean } isDirection
	 * @param { Float64Array } velocity
	 * @returns { number }
	 */
	#solveAll(maximumSpeed, targetX, targetZ, isDirection, velocity) {
		velocity[0] = targetX;
		velocity[1] = targetZ;
		if (isDirection) {
			velocity[0] = targetX * maximumSpeed;
			velocity[1] = targetZ * maximumSpeed;
		}
		else {
			const speedSquared = targetX * targetX + targetZ * targetZ;
			if (speedSquared > maximumSpeed * maximumSpeed) {
				const speed = System.Math.sqrt(speedSquared);
				velocity[0] = targetX / speed * maximumSpeed;
				velocity[1] = targetZ / speed * maximumSpeed;
			}
		}
		for (let plane = 0; plane < this.offset.length; ++plane) {
			if (this.normalX[plane] * velocity[0] + this.normalZ[plane] * velocity[1] >= this.offset[plane]) {
				continue;
			}
			if (!this.#solveLine(plane, maximumSpeed, targetX, targetZ, isDirection, velocity)) {
				return plane;
			}
		}
		return this.offset.length;
	}

	//==============================================================================
	// 속도 고르기. (모두 지킬 수 없으면 벽은 지키고 가장 크게 어긴 만큼을 가장 작게 한다)
	//==============================================================================
	/**
	 * @param { number } maximumSpeed
	 * @param { number } targetX 바라는 속도.
	 * @param { number } targetZ
	 * @param { Float64Array } velocity 고른 속도. (두 값)
	 */
	solve(maximumSpeed, targetX, targetZ, velocity) {
		const failed = this.#solveAll(maximumSpeed, targetX, targetZ, false, velocity);
		if (failed === this.offset.length) {
			return;
		}
		const planes = new NavigationPlaneSet3D();
		const candidate = new System.Float64Array(2);
		let depth = 0;
		for (let plane = failed; plane < this.offset.length; ++plane) {
			const normalX = this.normalX[plane];
			const normalZ = this.normalZ[plane];
			const violation = this.offset[plane] - (normalX * velocity[0] + normalZ * velocity[1]);
			if (violation <= depth) {
				continue;
			}
			// 앞의 것들이 이 반평면보다 더 어기지 않는 자리에서, 이 반평면을 가장 적게 어기는 속도.
			planes.clear();
			planes.fixedCount = this.fixedCount;
			for (let other = 0; other < plane; ++other) {
				if (other < this.fixedCount) {
					planes.add(this.normalX[other], this.normalZ[other], this.offset[other]);
					continue;
				}
				const crossX = this.normalX[other] - normalX;
				const crossZ = this.normalZ[other] - normalZ;
				const length = System.Math.sqrt(crossX * crossX + crossZ * crossZ);
				if (length > PARALLEL_LIMIT) {
					planes.add(crossX / length, crossZ / length, (this.offset[other] - this.offset[plane]) / length);
				}
			}
			if (planes.#solveAll(maximumSpeed, normalX, normalZ, true, candidate) === planes.offset.length) {
				velocity[0] = candidate[0];
				velocity[1] = candidate[1];
			}
			depth = this.offset[plane] - (normalX * velocity[0] + normalZ * velocity[1]);
		}
	}
}
