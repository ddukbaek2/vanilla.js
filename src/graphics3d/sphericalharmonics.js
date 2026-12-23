//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 구면 조화 함수(실수, L2)의 계수 수. (차수 0 은 하나, 1 은 셋, 2 는 다섯)
export const SPHERICAL_HARMONICS_COEFFICIENT_COUNT = 9;

// 기저의 상수. (차례는 1, y, z, x, xy, yz, 3z^2 - 1, xz, x^2 - y^2)
const BASIS_SCALE_LIST = [
	0.5 * System.Math.sqrt(1 / System.Math.PI),
	System.Math.sqrt(3 / (4 * System.Math.PI)),
	System.Math.sqrt(3 / (4 * System.Math.PI)),
	System.Math.sqrt(3 / (4 * System.Math.PI)),
	0.5 * System.Math.sqrt(15 / System.Math.PI),
	0.5 * System.Math.sqrt(15 / System.Math.PI),
	0.25 * System.Math.sqrt(5 / System.Math.PI),
	0.5 * System.Math.sqrt(15 / System.Math.PI),
	0.25 * System.Math.sqrt(15 / System.Math.PI),
];

// 코사인 반구로 모은 뒤 π 로 나눈 배. (차수 0, 1, 2 가 1, 2/3, 1/4, 라마무르티와 한라한 2001 의 A_l / π)
const COSINE_SCALE_LIST = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25];

// 계수에서 셰이더가 읽는 확산 벡터로 가는 배. (writeIrradianceVectors 와 라이트 프로브가 같이 쓴다)
export const IRRADIANCE_VECTOR_SCALE_LIST = BASIS_SCALE_LIST.map((value, index) => value * COSINE_SCALE_LIST[index]);

// 기저를 셈하는 칸. (부를 때마다 짓지 않는다)
const BASIS_VALUES = new System.Float64Array(SPHERICAL_HARMONICS_COEFFICIENT_COUNT);


//==============================================================================
// 한 방향의 기저 아홉 셈하기. (BASIS_VALUES 에 쓴다)
//==============================================================================
/**
 * @param { number } x - 단위 방향의 x.
 * @param { number } y - 단위 방향의 y.
 * @param { number } z - 단위 방향의 z.
 */
function writeBasisValues(x, y, z) {
	BASIS_VALUES[0] = BASIS_SCALE_LIST[0];
	BASIS_VALUES[1] = BASIS_SCALE_LIST[1] * y;
	BASIS_VALUES[2] = BASIS_SCALE_LIST[2] * z;
	BASIS_VALUES[3] = BASIS_SCALE_LIST[3] * x;
	BASIS_VALUES[4] = BASIS_SCALE_LIST[4] * x * y;
	BASIS_VALUES[5] = BASIS_SCALE_LIST[5] * y * z;
	BASIS_VALUES[6] = BASIS_SCALE_LIST[6] * (3 * z * z - 1);
	BASIS_VALUES[7] = BASIS_SCALE_LIST[7] * x * z;
	BASIS_VALUES[8] = BASIS_SCALE_LIST[8] * (x * x - y * y);
}


//==============================================================================
// 구면 조화 함수로 담은 환경의 빛. (L2, 색마다 계수 아홉, 유니티 SphericalHarmonicsL2 와 언리얼 Third Order Spherical Harmonic 의 자리)
// - 온 방향에서 오는 빛(방사 휘도)을 계수 27 수로 줄여 담는다. 확산으로 받는 빛은 이 계수만으로 1% 안팎의 오차로 되살린다.
// - readIrradiance 는 그 방향을 보는 면이 받는 빛을 π 로 나눈 값이다. 그래서 온 방향이 1 인 환경이면 1 이고, 바탕색을 곱하면 바로 확산 색이다.
// - 좌표는 엔진의 월드(오른손, y 위)이고 정거 원통 그림(equirectangular)의 가운데가 -z, 오른쪽이 +x, 맨 윗줄이 +y 다.
//==============================================================================
/**
 * @example <caption>위가 밝은 환경의 확산 빛 읽기</caption>
 * import { SphericalHarmonics } from "./vanilla.js";
 * const harmonics = SphericalHarmonics.createFromFunction((direction) => [0.5 + 0.5 * direction[1], 0.5, 0.5]);
 * const up = harmonics.readIrradiance([0, 1, 0]);
 * const down = harmonics.readIrradiance([0, -1, 0]);
 * if (Math.abs(up[0] - 5 / 6) > 0.01 || Math.abs(down[0] - 1 / 6) > 0.01) {
 * 	throw new Error("unexpected irradiance " + up[0] + " " + down[0]);
 * }
 */
export class SphericalHarmonics {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Float64Array } */ #coefficients; // 계수마다 rgb. (27 수)

	//==============================================================================
	// 생성. (빛이 없는 환경)
	//==============================================================================
	constructor() {
		this.#coefficients = new System.Float64Array(SPHERICAL_HARMONICS_COEFFICIENT_COUNT * 3);
	}

	//==============================================================================
	// 계수 반환. (1, y, z, x, xy, yz, 3z^2 - 1, xz, x^2 - y^2 차례로 rgb, 고치면 이 환경이 바뀐다)
	//==============================================================================
	/**
	 * @returns { Float64Array } 27 수.
	 */
	getCoefficients() {
		return this.#coefficients;
	}

	//==============================================================================
	// 빛 하나 더하기. (그 방향의 작은 입체각에서 오는 빛)
	//==============================================================================
	/**
	 * @param { Array<number> } direction - 빛이 오는 쪽의 단위 방향. [x, y, z]
	 * @param { Array<number> } color - 선형 색. [r, g, b]
	 * @param { number } solidAngle - 입체각. (스테라디안, 온 방향이 4π)
	 */
	addRadiance(direction, color, solidAngle) {
		writeBasisValues(direction[0], direction[1], direction[2]);
		const coefficients = this.#coefficients;
		for (let index = 0; index < SPHERICAL_HARMONICS_COEFFICIENT_COUNT; ++index) {
			const weight = BASIS_VALUES[index] * solidAngle;
			coefficients[index * 3] += color[0] * weight;
			coefficients[index * 3 + 1] += color[1] * weight;
			coefficients[index * 3 + 2] += color[2] * weight;
		}
	}

	//==============================================================================
	// 그 방향에서 오는 빛 되살리기. (낮은 차수만 남아 부드럽다, 밝은 점이 있는 환경은 음수가 나올 수 있다)
	//==============================================================================
	/**
	 * @param { Array<number> } direction - 단위 방향. [x, y, z]
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	readRadiance(direction) {
		return this.#readSum(direction, null);
	}

	//==============================================================================
	// 그 방향을 보는 면이 확산으로 받는 빛. (코사인 반구의 합을 π 로 나눈 것, 셰이더의 readEnvironmentIrradiance 와 같은 셈, 0 아래는 0)
	//==============================================================================
	/**
	 * @param { Array<number> } normal - 면의 단위 노멀. [x, y, z]
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	readIrradiance(normal) {
		const color = this.#readSum(normal, COSINE_SCALE_LIST);
		return [System.Math.max(0, color[0]), System.Math.max(0, color[1]), System.Math.max(0, color[2])];
	}

	//==============================================================================
	// 기저와 계수의 합.
	//==============================================================================
	/**
	 * @param { Array<number> } direction - 단위 방향.
	 * @param { Array<number> | null } scaleList - 계수마다 곱할 배. (null 이면 1)
	 * @returns { Array<number> } [r, g, b].
	 */
	#readSum(direction, scaleList) {
		writeBasisValues(direction[0], direction[1], direction[2]);
		const coefficients = this.#coefficients;
		const color = [0, 0, 0];
		for (let index = 0; index < SPHERICAL_HARMONICS_COEFFICIENT_COUNT; ++index) {
			const weight = BASIS_VALUES[index] * (scaleList !== null ? scaleList[index] : 1);
			color[0] += coefficients[index * 3] * weight;
			color[1] += coefficients[index * 3 + 1] * weight;
			color[2] += coefficients[index * 3 + 2] * weight;
		}
		return color;
	}

	//==============================================================================
	// 셰이더가 읽는 확산 빛의 벡터 아홉 쓰기. (기저 상수와 코사인 배까지 곱한 rgb, vec4 의 w 는 0)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 곳. (36 수)
	 * @param { number } scale - 곱할 노출.
	 */
	writeIrradianceVectors(values, scale) {
		const coefficients = this.#coefficients;
		for (let index = 0; index < SPHERICAL_HARMONICS_COEFFICIENT_COUNT; ++index) {
			const weight = BASIS_SCALE_LIST[index] * COSINE_SCALE_LIST[index] * scale;
			values[index * 4] = coefficients[index * 3] * weight;
			values[index * 4 + 1] = coefficients[index * 3 + 1] * weight;
			values[index * 4 + 2] = coefficients[index * 3 + 2] * weight;
			values[index * 4 + 3] = 0;
		}
	}

	//==============================================================================
	// 방향마다의 색을 주는 함수로 짓기. (정거 원통 격자로 온 방향을 돈다)
	//==============================================================================
	/**
	 * @param { Function } readColor - ([x, y, z]) 를 받아 선형 [r, g, b] 를 돌려주는 함수.
	 * @param { number } [width] - 둘레의 칸 수. (기본 64)
	 * @param { number } [height] - 위아래의 칸 수. (기본 32)
	 * @returns { SphericalHarmonics } 지은 것.
	 */
	static createFromFunction(readColor, width = 64, height = 32) {
		const harmonics = new SphericalHarmonics();
		for (let row = 0; row < height; ++row) {
			const polar = (row + 0.5) / height * System.Math.PI;
			const solidAngle = (System.Math.cos(row / height * System.Math.PI) - System.Math.cos((row + 1) / height * System.Math.PI)) * 2 * System.Math.PI / width;
			const y = System.Math.cos(polar);
			const radius = System.Math.sin(polar);
			for (let column = 0; column < width; ++column) {
				const azimuth = ((column + 0.5) / width - 0.5) * 2 * System.Math.PI;
				const direction = [radius * System.Math.sin(azimuth), y, -radius * System.Math.cos(azimuth)];
				harmonics.addRadiance(direction, readColor(direction), solidAngle);
			}
		}
		return harmonics;
	}

	//==============================================================================
	// 정거 원통 그림으로 짓기. (화소를 모두 더한다, 해처럼 작은 점도 빠지지 않는다)
	// - 줄마다 둘레 쪽 기저(1, sin, cos, sin 2, cos 2)의 합 다섯만 화소에서 모으고 나머지는 줄에 한 번 곱한다.
	//==============================================================================
	/**
	 * @param { Float32Array } data - RGBA 실수 화소. (첫 줄이 맨 윗줄, 선형)
	 * @param { number } width - 너비.
	 * @param { number } height - 높이.
	 * @returns { SphericalHarmonics } 지은 것.
	 */
	static createFromEquirectangular(data, width, height) {
		const harmonics = new SphericalHarmonics();
		const coefficients = harmonics.#coefficients;
		const azimuthValues = new System.Float64Array(width * 4);
		for (let column = 0; column < width; ++column) {
			const azimuth = ((column + 0.5) / width - 0.5) * 2 * System.Math.PI;
			azimuthValues[column * 4] = System.Math.sin(azimuth);
			azimuthValues[column * 4 + 1] = -System.Math.cos(azimuth);
			azimuthValues[column * 4 + 2] = azimuthValues[column * 4] * azimuthValues[column * 4 + 1];
			azimuthValues[column * 4 + 3] = azimuthValues[column * 4] * azimuthValues[column * 4];
		}
		for (let row = 0; row < height; ++row) {
			const polar = (row + 0.5) / height * System.Math.PI;
			const solidAngle = (System.Math.cos(row / height * System.Math.PI) - System.Math.cos((row + 1) / height * System.Math.PI)) * 2 * System.Math.PI / width;
			const y = System.Math.cos(polar);
			const radius = System.Math.sin(polar);
			for (let channel = 0; channel < 3; ++channel) {
				let sum = 0;
				let sumX = 0;
				let sumZ = 0;
				let sumXZ = 0;
				let sumXX = 0;
				let source = row * width * 4 + channel;
				for (let column = 0; column < width; ++column) {
					const value = data[source];
					source += 4;
					sum += value;
					sumX += value * azimuthValues[column * 4];
					sumZ += value * azimuthValues[column * 4 + 1];
					sumXZ += value * azimuthValues[column * 4 + 2];
					sumXX += value * azimuthValues[column * 4 + 3];
				}
				const sumZZ = sum - sumXX;
				const radiusSquared = radius * radius;
				coefficients[channel] += BASIS_SCALE_LIST[0] * sum * solidAngle;
				coefficients[3 + channel] += BASIS_SCALE_LIST[1] * y * sum * solidAngle;
				coefficients[6 + channel] += BASIS_SCALE_LIST[2] * radius * sumZ * solidAngle;
				coefficients[9 + channel] += BASIS_SCALE_LIST[3] * radius * sumX * solidAngle;
				coefficients[12 + channel] += BASIS_SCALE_LIST[4] * radius * y * sumX * solidAngle;
				coefficients[15 + channel] += BASIS_SCALE_LIST[5] * radius * y * sumZ * solidAngle;
				coefficients[18 + channel] += BASIS_SCALE_LIST[6] * (3 * radiusSquared * sumZZ - sum) * solidAngle;
				coefficients[21 + channel] += BASIS_SCALE_LIST[7] * radiusSquared * sumXZ * solidAngle;
				coefficients[24 + channel] += BASIS_SCALE_LIST[8] * (radiusSquared * sumXX - y * y * sum) * solidAngle;
			}
		}
		return harmonics;
	}

	//==============================================================================
	// 큐브맵 여섯 면의 화소로 짓기. (면 차례는 +x, -x, +y, -y, +z, -z, 면 안의 자리는 OpenGL 큐브맵과 같다)
	//==============================================================================
	/**
	 * @param { Array<Float32Array> } faceDataList - 면마다 RGBA 실수 화소.
	 * @param { number } size - 면 한 변.
	 * @returns { SphericalHarmonics } 지은 것.
	 */
	static createFromCubeFaces(faceDataList, size) {
		const harmonics = new SphericalHarmonics();
		// 정사각형 [-1, u] x [-1, v] 의 입체각. (칸의 네 귀퉁이 값으로 칸의 입체각을 정확히 낸다)
		const readArea = (u, v) => System.Math.atan2(u * v, System.Math.sqrt(u * u + v * v + 1));
		for (let face = 0; face < 6; ++face) {
			const data = faceDataList[face];
			for (let row = 0; row < size; ++row) {
				for (let column = 0; column < size; ++column) {
					const left = 2 * column / size - 1;
					const top = 2 * row / size - 1;
					const right = 2 * (column + 1) / size - 1;
					const bottom = 2 * (row + 1) / size - 1;
					const solidAngle = readArea(left, top) - readArea(left, bottom) - readArea(right, top) + readArea(right, bottom);
					const direction = readCubeFaceDirection(face, (left + right) * 0.5, (top + bottom) * 0.5);
					const offset = (row * size + column) * 4;
					harmonics.addRadiance(direction, [data[offset], data[offset + 1], data[offset + 2]], solidAngle);
				}
			}
		}
		return harmonics;
	}
}


//==============================================================================
// 큐브맵 면 안의 자리가 가리키는 방향. (OpenGL 큐브맵의 면과 s, t, 셰이더 readCubeFaceDirection 과 같은 셈)
//==============================================================================
/**
 * @param { number } face - 면 번호. (+x, -x, +y, -y, +z, -z)
 * @param { number } horizontal - 면 안의 가로 자리. (-1 ~ 1)
 * @param { number } vertical - 면 안의 세로 자리. (-1 이 첫 줄, 1 이 끝 줄)
 * @returns { Array<number> } 단위 방향. [x, y, z]
 * @private
 */
export function readCubeFaceDirection(face, horizontal, vertical) {
	const inverseLength = 1 / System.Math.sqrt(horizontal * horizontal + vertical * vertical + 1);
	const s = horizontal * inverseLength;
	const t = vertical * inverseLength;
	switch (face) {
		case 0: {
			return [inverseLength, -t, -s];
		}
		case 1: {
			return [-inverseLength, -t, s];
		}
		case 2: {
			return [s, inverseLength, t];
		}
		case 3: {
			return [s, -inverseLength, -t];
		}
		case 4: {
			return [s, -t, inverseLength];
		}
		default: {
			return [-s, -t, -inverseLength];
		}
	}
}

//==============================================================================
// 확산 벡터 아홉을 세로축 둘레로 돌리기. (환경의 돌림을 월드 방향의 벡터로 옮긴다, 셰이더 readEnvironmentDirection 으로 돌려 읽는 것과 같은 값)
//==============================================================================
/**
 * @param { Float32Array | Float64Array } values - 고칠 벡터. (vec4 아홉, w 는 고치지 않는다)
 * @param { number } rotation - 환경의 가로 돌림. (라디안)
 * @private
 */
export function rotateIrradianceVectors(values, rotation) {
	const cosine = System.Math.cos(rotation);
	const sine = System.Math.sin(rotation);
	for (let channel = 0; channel < 3; ++channel) {
		// 환경 공간의 x' = x cos - z sin, z' = x sin + z cos 를 기저마다 풀어 같은 기저로 다시 모은다.
		const [, , z, x, xy, yz, zz, xz, xxyy] = System.Array.from({ length: 9 }, (value, index) => values[index * 4 + channel]);
		const squareX = 3 * zz * sine * sine + xz * cosine * sine + xxyy * cosine * cosine; // x^2 의 몫.
		const squareZ = 3 * zz * cosine * cosine - xz * cosine * sine + xxyy * sine * sine; // z^2 의 몫.
		values[8 + channel] = z * cosine - x * sine;
		values[12 + channel] = z * sine + x * cosine;
		values[16 + channel] = xy * cosine + yz * sine;
		values[20 + channel] = yz * cosine - xy * sine;
		values[28 + channel] = 6 * zz * sine * cosine + xz * (cosine * cosine - sine * sine) - 2 * xxyy * cosine * sine;
		// x^2 = 1/3 - A/6 + D/2, y^2 = 1/3 - A/6 - D/2, z^2 = 1/3 + A/3 (A = 3z^2 - 1, D = x^2 - y^2). 상수의 몫은 서로 지워진다.
		values[24 + channel] = (2 * squareZ - squareX + xxyy) / 6;
		values[32 + channel] = (squareX + xxyy) / 2;
	}
}
