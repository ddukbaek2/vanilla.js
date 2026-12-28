//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { Vector3 } from "../../base/vector3.js";
import { Quaternion } from "../../base/quaternion.js";
import { PhysicsMath2D } from "../physics2d/physicsmath2d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 셈에 넣어도 되는 수의 한도. (제곱하고 곱해도 넘치지 않는 크기)
const MAXIMUM_USABLE_NUMBER = 1000000000000000;


//==============================================================================
// 3D 물리의 결정론 수학.
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 엔진 Quaternion.createFromEuler 는 Math.sin, Math.cos 를 써서 끝자리가 브라우저와 운영체제마다 다르다. 물리에 넣을 회전은 여기 것으로 만들면
//   러스트 vanilla-engine 의 같은 함수와 비트까지 같다. (코사인과 사인은 PhysicsMath2D 의 셈)
//==============================================================================
/**
 * @example <caption>축과 각도로 회전을 만들어 벡터 돌리기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const rotation = Experimental.PhysicsMath3D.computeRotation(Vector3.create(0, 1, 0), 0.5 * Math.PI);
 * const rotated = Experimental.PhysicsMath3D.rotateVector(rotation, Vector3.create(1, 0, 0));
 * console.log(rotated.x.toFixed(6), rotated.y.toFixed(6), rotated.z.toFixed(6));
 */
export class PhysicsMath3D extends Object {
	//==============================================================================
	// 축과 각도의 회전 반환. (정적, 오른손 방향)
	//==============================================================================
	/**
	 * @param { Vector3 } axis 도는 축. (길이는 맞추지 않아도 된다, 길이가 0 이면 회전 없음)
	 * @param { number } angle 각도. (라디안)
	 * @returns { Quaternion } 단위 쿼터니언.
	 */
	static computeRotation(axis, angle) {
		const length = System.Math.sqrt(axis.x * axis.x + axis.y * axis.y + axis.z * axis.z);
		if (!(length > 0)) {
			return Quaternion.create(0, 0, 0, 1);
		}
		const half = PhysicsMath2D.computeRotation(0.5 * angle);
		const scale = half.sine / length;
		return Quaternion.create(axis.x * scale, axis.y * scale, axis.z * scale, half.cosine);
	}

	//==============================================================================
	// 오일러 각의 회전 반환. (정적, 엔진 Quaternion.createFromEuler 와 같은 차례)
	//==============================================================================
	/**
	 * @param { number } xRadian X 축 회전. (라디안)
	 * @param { number } yRadian Y 축 회전. (라디안)
	 * @param { number } zRadian Z 축 회전. (라디안)
	 * @returns { Quaternion } 단위 쿼터니언.
	 */
	static computeEulerRotation(xRadian, yRadian, zRadian) {
		const halfX = PhysicsMath2D.computeRotation(0.5 * xRadian);
		const halfY = PhysicsMath2D.computeRotation(0.5 * yRadian);
		const halfZ = PhysicsMath2D.computeRotation(0.5 * zRadian);
		return Quaternion.create(
			halfX.sine * halfY.cosine * halfZ.cosine + halfX.cosine * halfY.sine * halfZ.sine,
			halfX.cosine * halfY.sine * halfZ.cosine - halfX.sine * halfY.cosine * halfZ.sine,
			halfX.cosine * halfY.cosine * halfZ.sine + halfX.sine * halfY.sine * halfZ.cosine,
			halfX.cosine * halfY.cosine * halfZ.cosine - halfX.sine * halfY.sine * halfZ.sine
		);
	}

	//==============================================================================
	// 벡터 돌리기. (정적)
	//==============================================================================
	/**
	 * @param { Quaternion } rotation 단위 쿼터니언.
	 * @param { Vector3 } vector 돌릴 벡터.
	 * @returns { Vector3 } 돌린 벡터.
	 */
	static rotateVector(rotation, vector) {
		const crossX = 2 * (rotation.y * vector.z - rotation.z * vector.y);
		const crossY = 2 * (rotation.z * vector.x - rotation.x * vector.z);
		const crossZ = 2 * (rotation.x * vector.y - rotation.y * vector.x);
		return Vector3.create(
			vector.x + rotation.w * crossX + (rotation.y * crossZ - rotation.z * crossY),
			vector.y + rotation.w * crossY + (rotation.z * crossX - rotation.x * crossZ),
			vector.z + rotation.w * crossZ + (rotation.x * crossY - rotation.y * crossX)
		);
	}

	//==============================================================================
	// 벡터를 거꾸로 돌리기. (정적, rotateVector 의 되돌림)
	//==============================================================================
	/**
	 * @param { Quaternion } rotation 단위 쿼터니언.
	 * @param { Vector3 } vector 돌릴 벡터.
	 * @returns { Vector3 } 거꾸로 돌린 벡터.
	 */
	static inverseRotateVector(rotation, vector) {
		const inverse = Quaternion.create(-rotation.x, -rotation.y, -rotation.z, rotation.w);
		return PhysicsMath3D.rotateVector(inverse, vector);
	}

	//==============================================================================
	// 기준에서 본 상대 돌림 반환. (정적, 기준의 되돌림 x 돌림, 기준 뒤에 이것을 로컬로 이으면 rotation 이 된다)
	//==============================================================================
	/**
	 * @param { Quaternion } base 기준 돌림. (단위 쿼터니언)
	 * @param { Quaternion } rotation 돌림. (단위 쿼터니언)
	 * @returns { Quaternion } 상대 돌림.
	 */
	static computeRelativeRotation(base, rotation) {
		return Quaternion.create(
			base.w * rotation.x - base.x * rotation.w - base.y * rotation.z + base.z * rotation.y,
			base.w * rotation.y + base.x * rotation.z - base.y * rotation.w - base.z * rotation.x,
			base.w * rotation.z - base.x * rotation.y + base.y * rotation.x - base.z * rotation.w,
			base.w * rotation.w + base.x * rotation.x + base.y * rotation.y + base.z * rotation.z
		);
	}

	//==============================================================================
	// x 축을 axis 로, z 축을 secondAxis 에 가장 가깝게 두는 회전 반환. (정적, 이음매 틀을 만들 때)
	//==============================================================================
	/**
	 * @param { Vector3 } axis x 축이 갈 방향. (길이는 맞추지 않아도 된다, 길이가 0 이면 회전 없음)
	 * @param { Vector3 | null } secondAxis z 축이 갈 방향. (axis 와 나란하거나 null 이면 가장 짧은 회전 그대로)
	 * @returns { Quaternion } 단위 쿼터니언.
	 */
	static computeFrameRotation(axis, secondAxis) {
		const length = System.Math.sqrt(axis.x * axis.x + axis.y * axis.y + axis.z * axis.z);
		if (!(length > 0)) {
			return Quaternion.create(0, 0, 0, 1);
		}
		const unit = Vector3.create(axis.x / length, axis.y / length, axis.z / length);
		// x 축에서 axis 까지 가장 짧은 회전. (거꾸로면 y 축 둘레 반 바퀴)
		let swing = Quaternion.create(0, 1, 0, 0);
		if (unit.x > -0.999999) {
			const scale = 1 / System.Math.sqrt(unit.y * unit.y + unit.z * unit.z + (1 + unit.x) * (1 + unit.x));
			swing = Quaternion.create(0, -unit.z * scale, unit.y * scale, (1 + unit.x) * scale);
		}
		if (secondAxis === null) {
			return swing;
		}
		const sideY = PhysicsMath3D.rotateVector(swing, Vector3.create(0, 1, 0));
		const sideZ = PhysicsMath3D.rotateVector(swing, Vector3.create(0, 0, 1));
		const alongY = secondAxis.x * sideY.x + secondAxis.y * sideY.y + secondAxis.z * sideY.z;
		const alongZ = secondAxis.x * sideZ.x + secondAxis.y * sideZ.y + secondAxis.z * sideZ.z;
		const twist = PhysicsMath3D.computeRotation(unit, PhysicsMath2D.computeAtan2(-alongY, alongZ));
		return Quaternion.create(
			twist.w * swing.x + twist.x * swing.w + twist.y * swing.z - twist.z * swing.y,
			twist.w * swing.y - twist.x * swing.z + twist.y * swing.w + twist.z * swing.x,
			twist.w * swing.z + twist.x * swing.y - twist.y * swing.x + twist.z * swing.w,
			twist.w * swing.w - twist.x * swing.x - twist.y * swing.y - twist.z * swing.z
		);
	}
}


//==============================================================================
// 관성 텐서. (대칭 3x3, 여섯 값)
// - 초안: 0.4.0 뒤 기능, API 가 바뀔 수 있다.
// - 대각은 xx, yy, zz, 바깥은 xy, xz, yz 다. 바깥 값은 부호를 넣은 행렬 값 그대로다. (-적분 xy)
//==============================================================================
/**
 * @example <caption>상자의 관성으로 각운동량 셈하기</caption>
 * import { Vector3 } from "./import.js";
 * import * as Experimental from "./src/experimental/experimental.js";
 *
 * const tensor = Experimental.InertiaTensor3D.create(2, 3, 4, 0, 0, 0);
 * const momentum = tensor.multiplyVector(Vector3.create(1, 1, 1));
 * console.log(momentum.x, momentum.y, momentum.z, tensor.inverse().yy.toFixed(4));
 */
export class InertiaTensor3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @type { number } */ xx; // x 축 관성.
	/** @type { number } */ yy; // y 축 관성.
	/** @type { number } */ zz; // z 축 관성.
	/** @type { number } */ xy; // xy 칸.
	/** @type { number } */ xz; // xz 칸.
	/** @type { number } */ yz; // yz 칸.

	//==============================================================================
	// 생성. (모두 0)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.xx = 0;
		this.yy = 0;
		this.zz = 0;
		this.xy = 0;
		this.xz = 0;
		this.yz = 0;
	}

	//==============================================================================
	// 여섯 값으로 만들기. (정적)
	//==============================================================================
	/**
	 * @param { number } xx x 축 관성.
	 * @param { number } yy y 축 관성.
	 * @param { number } zz z 축 관성.
	 * @param { number } xy xy 칸.
	 * @param { number } xz xz 칸.
	 * @param { number } yz yz 칸.
	 * @returns { InertiaTensor3D } 새 텐서.
	 */
	static create(xx, yy, zz, xy, xz, yz) {
		const tensor = new InertiaTensor3D();
		tensor.xx = xx;
		tensor.yy = yy;
		tensor.zz = zz;
		tensor.xy = xy;
		tensor.xz = xz;
		tensor.yz = yz;
		return tensor;
	}

	//==============================================================================
	// 벡터 곱하기.
	//==============================================================================
	/**
	 * @param { Vector3 } vector 곱할 벡터. (각속도)
	 * @returns { Vector3 } 텐서 x 벡터. (각운동량)
	 */
	multiplyVector(vector) {
		return Vector3.create(
			this.xx * vector.x + this.xy * vector.y + this.xz * vector.z,
			this.xy * vector.x + this.yy * vector.y + this.yz * vector.z,
			this.xz * vector.x + this.yz * vector.y + this.zz * vector.z
		);
	}

	//==============================================================================
	// 역텐서 반환.
	//==============================================================================
	/**
	 * @returns { InertiaTensor3D } 역텐서. (뒤집을 수 없으면 모두 0)
	 */
	inverse() {
		const source = new System.Float64Array(6);
		const target = new System.Float64Array(6);
		source[0] = this.xx;
		source[1] = this.yy;
		source[2] = this.zz;
		source[3] = this.xy;
		source[4] = this.xz;
		source[5] = this.yz;
		invertSymmetric(source, target);
		return InertiaTensor3D.create(target[0], target[1], target[2], target[3], target[4], target[5]);
	}

	//==============================================================================
	// 돌린 텐서 반환. (회전 x 텐서 x 회전의 전치)
	//==============================================================================
	/**
	 * @param { Quaternion } rotation 단위 쿼터니언.
	 * @returns { InertiaTensor3D } 돌린 텐서.
	 */
	rotate(rotation) {
		const source = new System.Float64Array(6);
		const target = new System.Float64Array(6);
		const matrix = new System.Float64Array(9);
		source[0] = this.xx;
		source[1] = this.yy;
		source[2] = this.zz;
		source[3] = this.xy;
		source[4] = this.xz;
		source[5] = this.yz;
		writeRotationMatrix(rotation.x, rotation.y, rotation.z, rotation.w, matrix, 0);
		rotateSymmetric(matrix, 0, source, target, 0);
		return InertiaTensor3D.create(target[0], target[1], target[2], target[3], target[4], target[5]);
	}
}

//==============================================================================
// 쿼터니언의 회전 행렬 쓰기. (줄 먼저 아홉 값, 안에서 쓴다)
//==============================================================================
/**
 * @param { number } x
 * @param { number } y
 * @param { number } z
 * @param { number } w
 * @param { Float64Array } target
 * @param { number } offset
 */
export function writeRotationMatrix(x, y, z, w, target, offset) {
	const x2 = x + x;
	const y2 = y + y;
	const z2 = z + z;
	const xx = x * x2;
	const yy = y * y2;
	const zz = z * z2;
	const xy = x * y2;
	const xz = x * z2;
	const yz = y * z2;
	const wx = w * x2;
	const wy = w * y2;
	const wz = w * z2;
	target[offset] = 1 - (yy + zz);
	target[offset + 1] = xy - wz;
	target[offset + 2] = xz + wy;
	target[offset + 3] = xy + wz;
	target[offset + 4] = 1 - (xx + zz);
	target[offset + 5] = yz - wx;
	target[offset + 6] = xz - wy;
	target[offset + 7] = yz + wx;
	target[offset + 8] = 1 - (xx + yy);
}

//==============================================================================
// 대칭 행렬 돌리기. (행렬 x 대칭 x 행렬의 전치, 대칭은 xx yy zz xy xz yz 차례, 안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } matrix
 * @param { number } matrixOffset
 * @param { Float64Array } source
 * @param { Float64Array } target
 * @param { number } targetOffset
 */
export function rotateSymmetric(matrix, matrixOffset, source, target, targetOffset) {
	const m00 = matrix[matrixOffset];
	const m01 = matrix[matrixOffset + 1];
	const m02 = matrix[matrixOffset + 2];
	const m10 = matrix[matrixOffset + 3];
	const m11 = matrix[matrixOffset + 4];
	const m12 = matrix[matrixOffset + 5];
	const m20 = matrix[matrixOffset + 6];
	const m21 = matrix[matrixOffset + 7];
	const m22 = matrix[matrixOffset + 8];
	const xx = source[0];
	const yy = source[1];
	const zz = source[2];
	const xy = source[3];
	const xz = source[4];
	const yz = source[5];
	const t00 = m00 * xx + m01 * xy + m02 * xz;
	const t01 = m00 * xy + m01 * yy + m02 * yz;
	const t02 = m00 * xz + m01 * yz + m02 * zz;
	const t10 = m10 * xx + m11 * xy + m12 * xz;
	const t11 = m10 * xy + m11 * yy + m12 * yz;
	const t12 = m10 * xz + m11 * yz + m12 * zz;
	const t20 = m20 * xx + m21 * xy + m22 * xz;
	const t21 = m20 * xy + m21 * yy + m22 * yz;
	const t22 = m20 * xz + m21 * yz + m22 * zz;
	target[targetOffset] = t00 * m00 + t01 * m01 + t02 * m02;
	target[targetOffset + 1] = t10 * m10 + t11 * m11 + t12 * m12;
	target[targetOffset + 2] = t20 * m20 + t21 * m21 + t22 * m22;
	target[targetOffset + 3] = t00 * m10 + t01 * m11 + t02 * m12;
	target[targetOffset + 4] = t00 * m20 + t01 * m21 + t02 * m22;
	target[targetOffset + 5] = t10 * m20 + t11 * m21 + t12 * m22;
}

//==============================================================================
// 대칭 행렬 뒤집기. (뒤집을 수 없으면 모두 0 을 쓰고 거짓, 안에서 쓴다)
//==============================================================================
/**
 * @param { Float64Array } source
 * @param { Float64Array } target
 * @returns { boolean }
 */
export function invertSymmetric(source, target) {
	const xx = source[0];
	const yy = source[1];
	const zz = source[2];
	const xy = source[3];
	const xz = source[4];
	const yz = source[5];
	const cofactorXX = yy * zz - yz * yz;
	const cofactorXY = xz * yz - xy * zz;
	const cofactorXZ = xy * yz - xz * yy;
	const determinant = xx * cofactorXX + xy * cofactorXY + xz * cofactorXZ;
	if (!(determinant > 0)) {
		for (let index = 0; index < 6; ++index) {
			target[index] = 0;
		}
		return false;
	}
	const inverseDeterminant = 1 / determinant;
	target[0] = cofactorXX * inverseDeterminant;
	target[1] = (xx * zz - xz * xz) * inverseDeterminant;
	target[2] = (xx * yy - xy * xy) * inverseDeterminant;
	target[3] = cofactorXY * inverseDeterminant;
	target[4] = cofactorXZ * inverseDeterminant;
	target[5] = (xy * xz - xx * yz) * inverseDeterminant;
	return true;
}

//==============================================================================
// 셈에 넣어도 되는 수인지. (NaN, 무한, 한도보다 큰 수가 아닌지, 안에서 쓴다)
//==============================================================================
/**
 * @param { number } value
 * @returns { boolean }
 */
export function isUsableNumber(value) {
	return value >= -MAXIMUM_USABLE_NUMBER && value <= MAXIMUM_USABLE_NUMBER;
}

//==============================================================================
// 셈에 넣어도 되는 벡터인지. (안에서 쓴다)
//==============================================================================
/**
 * @param { Vector3 } vector
 * @returns { boolean }
 */
export function isUsableVector(vector) {
	return isUsableNumber(vector.x) && isUsableNumber(vector.y) && isUsableNumber(vector.z);
}

//==============================================================================
// 셈에 넣어도 되는 돌림인지. (길이가 0 이어도 받는다, 안에서 쓴다)
//==============================================================================
/**
 * @param { Quaternion } rotation
 * @returns { boolean }
 */
export function isUsableRotation(rotation) {
	return isUsableNumber(rotation.x) && isUsableNumber(rotation.y) && isUsableNumber(rotation.z) && isUsableNumber(rotation.w);
}

//==============================================================================
// 셈에 넣어도 되는 수면 그대로, 아니면 대신할 수. (안에서 쓴다)
//==============================================================================
/**
 * @param { number } value
 * @param { number } fallback
 * @returns { number }
 */
export function chooseUsableNumber(value, fallback) {
	return isUsableNumber(value) ? value : fallback;
}

//==============================================================================
// NaN 이 아니면 그대로, NaN 이면 대신할 수. (무한이어도 되는 한도 값에, 안에서 쓴다)
//==============================================================================
/**
 * @param { number } value
 * @param { number } fallback
 * @returns { number }
 */
export function chooseNumber(value, fallback) {
	return System.Number.isNaN(value) ? fallback : value;
}
