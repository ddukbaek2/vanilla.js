//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 축 정렬 경계 상자. (3D, AABB)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 가장 작은 꼭짓점(minX, minY, minZ)과 가장 큰 꼭짓점(maxX, maxY, maxZ)으로 적는다. 동적 AABB 나무(DynamicTree3D)와 3D 물리가 쓴다.
// - 러스트 vanilla-engine 의 experimental::spatial::AABB3D 와 같은 API, 같은 셈이다. (값은 둘 다 f64)
//==============================================================================
/**
 * @example <caption>두 상자의 겹침과 합친 상자</caption>
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const first = Experimental.AABB3D.create(0, 0, 0, 10, 10, 10);
 * const second = Experimental.AABB3D.create(5, 5, 5, 20, 12, 8);
 * console.log(first.overlaps(second));
 * const combined = Experimental.AABB3D.combine(first, second);
 * console.log(combined.minX, combined.maxX, combined.maxY, combined.maxZ, combined.getSurfaceArea());
 */
export class AABB3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ minX; // 가장 작은 x.
	/** @type { number } */ minY; // 가장 작은 y.
	/** @type { number } */ minZ; // 가장 작은 z.
	/** @type { number } */ maxX; // 가장 큰 x.
	/** @type { number } */ maxY; // 가장 큰 y.
	/** @type { number } */ maxZ; // 가장 큰 z.

	//==============================================================================
	// 생성. (모두 0)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.minX = 0;
		this.minY = 0;
		this.minZ = 0;
		this.maxX = 0;
		this.maxY = 0;
		this.maxZ = 0;
	}

	//==============================================================================
	// 여섯 값으로 만들기. (정적)
	//==============================================================================
	/**
	 * @param { number } minX 가장 작은 x.
	 * @param { number } minY 가장 작은 y.
	 * @param { number } minZ 가장 작은 z.
	 * @param { number } maxX 가장 큰 x.
	 * @param { number } maxY 가장 큰 y.
	 * @param { number } maxZ 가장 큰 z.
	 * @returns { AABB3D } 새 상자.
	 */
	static create(minX, minY, minZ, maxX, maxY, maxZ) {
		const aabb = new AABB3D();
		aabb.minX = minX;
		aabb.minY = minY;
		aabb.minZ = minZ;
		aabb.maxX = maxX;
		aabb.maxY = maxY;
		aabb.maxZ = maxZ;
		return aabb;
	}

	//==============================================================================
	// 두 상자를 감싸는 상자. (정적)
	//==============================================================================
	/**
	 * @param { AABB3D } first 첫 상자.
	 * @param { AABB3D } second 둘째 상자.
	 * @returns { AABB3D } 둘을 모두 담는 가장 작은 상자.
	 */
	static combine(first, second) {
		return AABB3D.create(System.Math.min(first.minX, second.minX), System.Math.min(first.minY, second.minY), System.Math.min(first.minZ, second.minZ), System.Math.max(first.maxX, second.maxX), System.Math.max(first.maxY, second.maxY), System.Math.max(first.maxZ, second.maxZ));
	}

	//==============================================================================
	// 복사본 반환.
	//==============================================================================
	/**
	 * @returns { AABB3D } 같은 값의 새 상자.
	 */
	clone() {
		return AABB3D.create(this.minX, this.minY, this.minZ, this.maxX, this.maxY, this.maxZ);
	}

	//==============================================================================
	// 값 설정.
	//==============================================================================
	/**
	 * @param { number } minX 가장 작은 x.
	 * @param { number } minY 가장 작은 y.
	 * @param { number } minZ 가장 작은 z.
	 * @param { number } maxX 가장 큰 x.
	 * @param { number } maxY 가장 큰 y.
	 * @param { number } maxZ 가장 큰 z.
	 */
	set(minX, minY, minZ, maxX, maxY, maxZ) {
		this.minX = minX;
		this.minY = minY;
		this.minZ = minZ;
		this.maxX = maxX;
		this.maxY = maxY;
		this.maxZ = maxZ;
	}

	//==============================================================================
	// 겉넓이 반환. (나무가 표면적 휴리스틱의 값으로 쓴다)
	//==============================================================================
	/**
	 * @returns { number } 겉넓이. (여섯 면의 넓이 합)
	 */
	getSurfaceArea() {
		const width = this.maxX - this.minX;
		const height = this.maxY - this.minY;
		const depth = this.maxZ - this.minZ;
		return 2 * (width * height + height * depth + depth * width);
	}

	//==============================================================================
	// 다른 상자와 겹치는지. (경계가 닿기만 해도 겹친다)
	//==============================================================================
	/**
	 * @param { AABB3D } other 견줄 상자.
	 * @returns { boolean } 겹치거나 닿으면 참.
	 */
	overlaps(other) {
		if (other.minX > this.maxX || other.minY > this.maxY || other.minZ > this.maxZ) {
			return false;
		}
		if (this.minX > other.maxX || this.minY > other.maxY || this.minZ > other.maxZ) {
			return false;
		}
		return true;
	}

	//==============================================================================
	// 다른 상자를 통째로 담는지. (경계 위도 담은 것으로 친다)
	//==============================================================================
	/**
	 * @param { AABB3D } other 견줄 상자.
	 * @returns { boolean } other 가 이 상자 안에 있으면 참.
	 */
	contains(other) {
		return this.minX <= other.minX && this.minY <= other.minY && this.minZ <= other.minZ && other.maxX <= this.maxX && other.maxY <= this.maxY && other.maxZ <= this.maxZ;
	}

	//==============================================================================
	// 점을 담는지. (경계 위도 담은 것으로 친다)
	//==============================================================================
	/**
	 * @param { number } x 점의 x.
	 * @param { number } y 점의 y.
	 * @param { number } z 점의 z.
	 * @returns { boolean } 점이 상자 안이나 경계 위에 있으면 참.
	 */
	containsPoint(x, y, z) {
		return this.minX <= x && x <= this.maxX && this.minY <= y && y <= this.maxY && this.minZ <= z && z <= this.maxZ;
	}
}
