//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";
import { ProbeCaptureTarget, ProbeCaptureView } from "./probecapture.js";
import { IRRADIANCE_VECTOR_SCALE_LIST, SphericalHarmonics, SPHERICAL_HARMONICS_COEFFICIENT_COUNT } from "./sphericalharmonics.js";
import { createSphereGeometry, MeshBuilder } from "./toon/meshbuilder.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 자료(JSON)의 꼴 이름과 판. (굽는 도구가 내는 프로브 무리와 같은 꼴)
const LIGHT_PROBE_GROUP_KIND = "lightProbeGroup";
const LIGHT_PROBE_GROUP_VERSION = 1;

// 프로브 하나의 실수 수. (구면 조화 함수 L2 의 계수 아홉 x rgb)
const PROBE_FLOAT_COUNT = SPHERICAL_HARMONICS_COEFFICIENT_COUNT * 3;

// 찍는 면 한 변. (픽셀, 색이 꺾이는 벽의 모서리도 바탕빛의 오차가 0.015 안이다)
const DEFAULT_CAPTURE_RESOLUTION = 32;

// 막힌 것으로 보는 뒷면의 몫. (유니티 Adaptive Probe Volumes 의 Validity Threshold 자리)
const DEFAULT_BLOCKED_THRESHOLD = 0.25;

// 찍기의 가까운 평면과 먼 평면. (미터)
const DEFAULT_NEAR_DISTANCE = 0.05;
const DEFAULT_FAR_DISTANCE = 1000;

// 프로브의 상태.
const PROBE_EMPTY = 0; // 아직 값이 없다.
const PROBE_VALID = 1; // 섞는다.
const PROBE_BLOCKED = 2; // 벽 속이나 벽 너머라 섞지 않는다.

// 자료에 적는 유효 숫자. (32 비트 실수가 읽은 뒤에도 비트까지 같다)
const JSON_SIGNIFICANT_DIGIT_COUNT = 9;

// 섞은 계수를 모으는 칸. (다시 쓴다)
const BLENDED_COEFFICIENTS = new System.Float64Array(PROBE_FLOAT_COUNT);


//==============================================================================
// 라이트 프로브 무리. (격자마다 그 자리의 온 방향 빛을 담아, 움직이는 물체가 제 자리의 바탕빛을 받는다, 유니티 Light Probe Group, 언리얼 Volumetric Lightmap 자리)
// - 격자는 상자 안의 고른 간격이다. 프로브마다 구면 조화 함수 L2 의 계수 27 수를 담는다.
//   LightEnvironment.setLightProbes 에 걸면 그 장면 빛을 받는 LitMaterial 의 바탕빛이 물체 자리(경계 구의 가운데, 꼴의 probeAnchor)를 두르는 프로브 여덟을 3 선형으로 섞은 것이 된다. 그리기마다 한 자리라 샘플러를 쓰지 않는다.
//   툰은 빛 반응에서 고른 것(ToonLightResponse.setLightProbeDiffuse)만 받는다. 재질의 IndirectSource 가 hemisphere 나 environment 면 받지 않는다.
// - 격자 밖의 물체는 가장 가까운 격자 끝의 빛을 받는다. fadeDistance 를 주면 격자에서 그만큼 떨어지며 장면의 바탕빛(환경맵이나 반구)으로 옅어진다.
// - 막힌 프로브: 벽 속에 든 프로브는 검고, 얇은 벽 너머의 프로브는 다른 방의 빛을 담아 섞으면 빛이 샌다. 찍을 때 앞면 다음에 뒷면을 한 번 더 그려, 가장 가까운 면이 뒷면인 화소가 blockedThreshold(처음 0.25)보다 많으면 막힌 것으로 보고 섞지 않는다.
//   (유니티 Adaptive Probe Volumes 의 Validity) 남은 프로브끼리 몫을 다시 나누고, 여덟이 모두 막힌 자리는 장면의 바탕빛을 받는다. blockedThreshold 가 1 이면 뒷면을 그리지 않는다.
//   얇은 벽은 두께가 있는 상자이고 프로브가 그 속이나 뒷면 쪽에 있을 때 걸러진다. 벽을 사이에 둔 두 방은 간격을 벽 두께에 맞추거나 방마다 다른 장면 빛에 무리를 나눠 건다.
// - 찍기(update): 반사 프로브와 같은 여섯 방향 찍기를 작은 판(한 변 32)으로 한다. 걸음 하나는 면 하나다. 찍는 동안에는 이 무리를 받지 않으므로 빛은 한 번 튕긴 것까지 담긴다. (장면의 바탕빛은 받는다)
// - 자료: toJsonText 와 createFromJsonText 로 쓰고 읽는다. 러스트 판과 굽는 도구가 같은 꼴을 쓴다.
//   { kind: "lightProbeGroup", version: 1, minimum: [x, y, z], spacing: [x, y, z], counts: [x, y, z], coefficients: 프로브마다 27 수(SphericalHarmonics.getCoefficients 차례), blocked: 막히거나 빈 프로브의 번호, hasBakedLights: 직접까지 구운 빛이 들었으면 true(없으면 칸이 없다) }
//   번호는 x 가 가장 빨리 도는 차례다. (x + 가로 수 x (y + 세로 수 x z))
//==============================================================================
/**
 * @example <caption>방의 바탕빛을 찍어 그 안을 걷는 물체가 받게 하기</caption>
 * import { ToonRenderer, LightProbeGroup, LitMaterial, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c08060", { hasOutline: false });
 * const mesh = renderer.createMesh(builder.readArrays());
 * const wallMatrix = Matrix4.createTranslation(-3, 1, 0);
 * wallMatrix.scale(0.2, 4, 6);
 * const lightProbes = new LightProbeGroup({ minimum: [-2, 0.5, -2], maximum: [2, 2.5, 2], spacing: 2 });
 * lightProbes.update(renderer, () => renderer.drawMesh(mesh, wallMatrix));
 * renderer.getLightSet().getLightEnvironment().setLightProbes(lightProbes);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 0.1, 50));
 * renderer.drawMesh(mesh, Matrix4.createTranslation(-1, 1, 0), { material: new LitMaterial() });
 * renderer.endFrame();
 * if (!lightProbes.isReady() || lightProbes.getProbeCount() !== 18) {
 * 	throw new Error("unexpected light probes " + lightProbes.getProbeCount());
 * }
 */
export class LightProbeGroup extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<number> } */ #minimum; // 0 번 프로브의 자리.
	/** @private @type { Array<number> } */ #spacing; // 축마다의 간격.
	/** @private @type { Array<number> } */ #counts; // 축마다의 프로브 수.
	/** @private @type { Float32Array } */ #coefficients; // 프로브마다 27 수.
	/** @private @type { Uint8Array } */ #stateList; // 프로브마다의 상태. (PROBE_EMPTY, PROBE_VALID, PROBE_BLOCKED)
	/** @private @type { number } */ #validCount; // 섞을 수 있는 프로브 수.
	/** @private @type { number } */ #intensity;
	/** @private @type { number } */ #fadeDistance; // 격자 밖에서 장면의 바탕빛으로 옅어지는 거리. (Infinity 면 옅어지지 않는다)
	/** @private @type { number } */ #blockedThreshold;
	/** @private @type { number } */ #captureResolution;
	/** @private @type { number } */ #nearDistance;
	/** @private @type { number } */ #farDistance;
	/** @private @type { number } */ #captureIndex; // 다음에 찍을 프로브. (프로브 수면 다 찍은 것)
	/** @private @type { number } */ #captureStep; // 그 프로브의 다음 걸음. (앞면 여섯, 뒷면 여섯)
	/** @private @type { SphericalHarmonics | null } */ #capturedHarmonics; // 찍는 중인 프로브의 앞면에서 셈한 빛.
	/** @private @type { ProbeCaptureTarget | null } */ #captureTarget;
	/** @private @type { boolean } */ #hasBakedLights = false; // 직접까지 구운 빛(LightBakeMode.baked)이 계수에 들었는지. (굽는 도구가 낸 자료)
	/** @private @type { boolean } */ #isCapturing; // 콜백이 그리는 중인지. (그동안 이 무리를 받지 않는다)

	//==============================================================================
	// 생성. (찍거나 값을 넣기 전에는 장면의 바탕빛을 받는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } options - 격자와 받는 법. (격자의 간격은 상자에 맞아떨어지게 조금 줄인다)
	 *   minimum, maximum 격자 상자의 두 구석([x, y, z] 나 Vector3), spacing 간격(수 하나나 [x, y, z] 나 Vector3), intensity 세기(기본 1), fadeDistance 격자 밖에서 옅어지는 거리(기본 Infinity),
	 *   blockedThreshold 막힌 것으로 보는 뒷면의 몫(기본 0.25), captureResolution 찍는 면 한 변(기본 32), nearDistance 와 farDistance 찍기의 가까운 평면(기본 0.05)과 먼 평면(기본 1000).
	 */
	constructor(options) {
		super();

		const spacing = typeof options.spacing === "number" ? [options.spacing, options.spacing, options.spacing] : Vector3.from(options.spacing).toArray();
		const minimum = Vector3.from(options.minimum).toArray();
		const maximum = Vector3.from(options.maximum).toArray();
		this.#minimum = [0, 1, 2].map((axis) => System.Math.min(minimum[axis], maximum[axis]));
		const extent = [0, 1, 2].map((axis) => System.Math.abs(maximum[axis] - minimum[axis]));
		this.#counts = [0, 1, 2].map((axis) => (extent[axis] > 0 ? System.Math.ceil(extent[axis] / System.Math.max(0.0001, spacing[axis]) - 0.000001) + 1 : 1));
		this.#spacing = [0, 1, 2].map((axis) => (this.#counts[axis] > 1 ? extent[axis] / (this.#counts[axis] - 1) : 1));
		const probeCount = this.#counts[0] * this.#counts[1] * this.#counts[2];
		this.#coefficients = new System.Float32Array(probeCount * PROBE_FLOAT_COUNT);
		this.#stateList = new System.Uint8Array(probeCount);
		this.#validCount = 0;
		this.#intensity = options.intensity !== undefined ? System.Math.max(0, options.intensity) : 1;
		this.#fadeDistance = options.fadeDistance !== undefined ? System.Math.max(0, options.fadeDistance) : System.Number.POSITIVE_INFINITY;
		this.#blockedThreshold = options.blockedThreshold !== undefined ? options.blockedThreshold : DEFAULT_BLOCKED_THRESHOLD;
		this.#captureResolution = options.captureResolution !== undefined ? System.Math.max(4, System.Math.floor(options.captureResolution)) : DEFAULT_CAPTURE_RESOLUTION;
		this.#nearDistance = options.nearDistance !== undefined ? options.nearDistance : DEFAULT_NEAR_DISTANCE;
		this.#farDistance = options.farDistance !== undefined ? options.farDistance : DEFAULT_FAR_DISTANCE;
		this.#captureIndex = 0;
		this.#captureStep = 0;
		this.#capturedHarmonics = null;
		this.#captureTarget = null;
		this.#isCapturing = false;
	}

	//==============================================================================
	// 지우기. (찍던 판과 값, 받던 장면은 장면의 바탕빛으로 돌아간다)
	//==============================================================================
	destroy() {
		this.#releaseCaptureTarget();
		this.#stateList.fill(PROBE_EMPTY);
		this.#validCount = 0;
		super.destroy();
	}

	//==============================================================================
	// 축마다의 프로브 수 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z].
	 */
	getCounts() {
		return this.#counts.slice();
	}

	//==============================================================================
	// 축마다의 간격 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z].
	 */
	getSpacing() {
		return this.#spacing.slice();
	}

	//==============================================================================
	// 프로브 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 프로브 수.
	 */
	getProbeCount() {
		return this.#stateList.length;
	}

	//==============================================================================
	// 프로브의 월드 자리 반환.
	//==============================================================================
	/**
	 * @param { number } index - 프로브 번호. (x 가 가장 빨리 돈다)
	 * @returns { Array<number> } [x, y, z].
	 */
	getProbePosition(index) {
		const [countX, countY] = this.#counts;
		const cell = [index % countX, System.Math.floor(index / countX) % countY, System.Math.floor(index / (countX * countY))];
		return cell.map((value, axis) => this.#minimum[axis] + value * this.#spacing[axis]);
	}

	//==============================================================================
	// 프로브의 빛 반환.
	//==============================================================================
	/**
	 * @param { number } index - 프로브 번호.
	 * @returns { SphericalHarmonics | null } 빛의 사본. (아직 값이 없거나 막힌 프로브면 null)
	 */
	getProbeHarmonics(index) {
		if (this.#stateList[index] !== PROBE_VALID) {
			return null;
		}
		const harmonics = new SphericalHarmonics();
		harmonics.getCoefficients().set(this.#coefficients.subarray(index * PROBE_FLOAT_COUNT, (index + 1) * PROBE_FLOAT_COUNT));
		return harmonics;
	}

	//==============================================================================
	// 프로브의 빛 넣기. (굽거나 손으로 정한 것)
	//==============================================================================
	/**
	 * @param { number } index - 프로브 번호. (범위 밖이면 무시한다)
	 * @param { SphericalHarmonics | null } harmonics - 그 자리의 빛. (null 이면 막힌 프로브로 둔다)
	 * @example <caption>모든 프로브에 같은 빛 넣기</caption>
	 * import { LightProbeGroup, SphericalHarmonics } from "./vanilla.js";
	 * const lightProbes = new LightProbeGroup({ minimum: [0, 0, 0], maximum: [4, 2, 4], spacing: 2 });
	 * const harmonics = SphericalHarmonics.createFromFunction((direction) => [1 + direction[1], 1, 1 - direction[1]]);
	 * for (let index = 0; index < lightProbes.getProbeCount(); ++index) {
	 * 	lightProbes.setProbeHarmonics(index, harmonics);
	 * }
	 * const color = lightProbes.readHarmonics([1.3, 0.7, 2.1]).readIrradiance([0, 1, 0]);
	 * if (Math.abs(color[0] - 5 / 3) > 0.01 || Math.abs(color[2] - 1 / 3) > 0.01) {
	 * 	throw new Error("unexpected light " + color);
	 * }
	 */
	setProbeHarmonics(index, harmonics) {
		if (index < 0 || index >= this.#stateList.length) {
			return;
		}
		const previousState = this.#stateList[index];
		this.#stateList[index] = harmonics !== null ? PROBE_VALID : PROBE_BLOCKED;
		this.#validCount += (harmonics !== null ? 1 : 0) - (previousState === PROBE_VALID ? 1 : 0);
		if (harmonics !== null) {
			this.#coefficients.set(harmonics.getCoefficients(), index * PROBE_FLOAT_COUNT);
		}
	}

	//==============================================================================
	// 막힌 프로브인지. (섞지 않는다)
	//==============================================================================
	/**
	 * @param { number } index - 프로브 번호.
	 * @returns { boolean } 막혔으면 true.
	 */
	isProbeBlocked(index) {
		return this.#stateList[index] === PROBE_BLOCKED;
	}

	//==============================================================================
	// 세기 정하기. (받는 바탕빛에 곱한다)
	//==============================================================================
	/**
	 * @param { number } intensity - 세기. (0 이상, 처음 1)
	 */
	setIntensity(intensity) {
		this.#intensity = System.Number.isFinite(intensity) ? System.Math.max(0, intensity) : 1;
	}

	//==============================================================================
	// 세기 반환.
	//==============================================================================
	/**
	 * @returns { number } 세기.
	 */
	getIntensity() {
		return this.#intensity;
	}

	//==============================================================================
	// 격자 밖에서 장면의 바탕빛으로 옅어지는 거리 정하기.
	//==============================================================================
	/**
	 * @param { number } fadeDistance - 거리. (0 이면 격자 끝에서 바로, Infinity 면 어디서나 격자 끝의 빛, 처음 Infinity)
	 */
	setFadeDistance(fadeDistance) {
		this.#fadeDistance = System.Math.max(0, fadeDistance);
	}

	//==============================================================================
	// 격자 밖에서 장면의 바탕빛으로 옅어지는 거리 반환.
	//==============================================================================
	/**
	 * @returns { number } 거리.
	 */
	getFadeDistance() {
		return this.#fadeDistance;
	}

	//==============================================================================
	// 그 자리의 빛 읽기. (두르는 프로브 여덟을 3 선형으로 섞는다, 격자 밖은 가장 가까운 격자 끝)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } position - 월드 자리. ([x, y, z] 나 Vector3)
	 * @returns { SphericalHarmonics | null } 섞은 빛. (세기를 곱하기 전, 두르는 프로브가 모두 비었거나 막혔으면 null)
	 */
	readHarmonics(position) {
		if (this.#blendProbes(Vector3.from(position).toArray()) === 0) {
			return null;
		}
		const harmonics = new SphericalHarmonics();
		harmonics.getCoefficients().set(BLENDED_COEFFICIENTS);
		return harmonics;
	}

	//==============================================================================
	// 셰이더가 읽는 확산 벡터 아홉 쓰기. (그 자리의 프로브에 세기를 곱하고, 격자에서 먼 몫과 막힌 자리는 장면의 바탕빛)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 곳. (vec4 아홉, w 는 고치지 않는다)
	 * @param { Array<number> } position - 월드 자리. ([x, y, z, ...])
	 * @param { Float64Array } baseVectors - 장면의 바탕빛. (LightEnvironment.readBaseIrradianceVectors)
	 * @private
	 */
	writeIrradianceVectors(values, position, baseVectors) {
		let share = this.#blendProbes(position);
		if (share > 0 && this.#fadeDistance !== System.Number.POSITIVE_INFINITY) {
			let distanceSquared = 0;
			for (let axis = 0; axis < 3; ++axis) {
				const offset = position[axis] - this.#minimum[axis];
				const distance = System.Math.max(-offset, offset - (this.#counts[axis] - 1) * this.#spacing[axis], 0);
				distanceSquared += distance * distance;
			}
			const distance = System.Math.sqrt(distanceSquared);
			share = distance >= this.#fadeDistance ? (distance > 0 ? 0 : 1) : 1 - distance / this.#fadeDistance;
		}
		for (let index = 0; index < SPHERICAL_HARMONICS_COEFFICIENT_COUNT; ++index) {
			const scale = IRRADIANCE_VECTOR_SCALE_LIST[index] * this.#intensity * share;
			for (let channel = 0; channel < 3; ++channel) {
				values[index * 4 + channel] = BLENDED_COEFFICIENTS[index * 3 + channel] * scale + baseVectors[index * 4 + channel] * (1 - share);
			}
		}
	}

	//==============================================================================
	// 두르는 프로브 섞기. (BLENDED_COEFFICIENTS 에 쓴다, 막히거나 빈 것은 빼고 남은 것끼리 몫을 다시 나눈다)
	//==============================================================================
	/**
	 * @param { Array<number> } position - 월드 자리.
	 * @returns { number } 섞었으면 1, 섞을 것이 없으면 0. (그때 BLENDED_COEFFICIENTS 는 0)
	 */
	#blendProbes(position) {
		const counts = this.#counts;
		let firstIndex = 0;
		let stride = 1;
		const strideList = [0, 0, 0];
		const fractionList = [0, 0, 0];
		for (let axis = 0; axis < 3; ++axis) {
			const cell = System.Math.max(0, System.Math.min(counts[axis] - 1, (position[axis] - this.#minimum[axis]) / this.#spacing[axis]));
			const lower = System.Math.max(0, System.Math.min(counts[axis] - 2, System.Math.floor(cell)));
			fractionList[axis] = counts[axis] > 1 ? cell - lower : 0;
			firstIndex += lower * stride;
			strideList[axis] = stride;
			stride *= counts[axis];
		}
		BLENDED_COEFFICIENTS.fill(0);
		let weightSum = 0;
		for (let corner = 0; corner < 8; ++corner) {
			let weight = 1;
			let probeIndex = firstIndex;
			for (let axis = 0; axis < 3; ++axis) {
				if (((corner >> axis) & 1) !== 0) {
					weight *= fractionList[axis];
					probeIndex += strideList[axis];
				}
				else {
					weight *= 1 - fractionList[axis];
				}
			}
			if (weight <= 0 || this.#stateList[probeIndex] !== PROBE_VALID) {
				continue;
			}
			weightSum += weight;
			const offset = probeIndex * PROBE_FLOAT_COUNT;
			for (let index = 0; index < PROBE_FLOAT_COUNT; ++index) {
				BLENDED_COEFFICIENTS[index] += this.#coefficients[offset + index] * weight;
			}
		}
		if (weightSum === 0) {
			return 0;
		}
		for (let index = 0; index < PROBE_FLOAT_COUNT; ++index) {
			BLENDED_COEFFICIENTS[index] /= weightSum;
		}
		return 1;
	}

	//==============================================================================
	// 지금 받을 수 있는지. (찍는 콜백 안에서는 받지 않는다)
	//==============================================================================
	/**
	 * @returns { boolean } 섞을 프로브가 하나라도 있고 찍는 중이 아니면 true.
	 * @private
	 */
	isReceivable() {
		return !this.#isCapturing && this.#validCount > 0;
	}

	//==============================================================================
	// 직접까지 구운 빛이 계수에 들었는지 반환. (굽는 도구가 낸 자료면 true, 그러면 이 무리를 받는 그리기는 LightBakeMode.baked 인 빛을 실시간으로 더하지 않는다)
	// - 실행 중에 찍은 프로브는 둘레의 면이 되비춘 빛만 담아 false 다. (빛 자체는 화면에 그려지지 않는다)
	//==============================================================================
	/**
	 * @returns { boolean } 들었으면 true.
	 */
	hasBakedLights() {
		return this.#hasBakedLights;
	}

	//==============================================================================
	// 모두 다시 찍어 달라고 하기. (다음 update 부터, 다시 찍는 동안에는 앞의 값을 받고 찍은 것부터 바뀐다)
	//==============================================================================
	requestCapture() {
		this.#hasBakedLights = false;
		this.#captureIndex = 0;
		this.#captureStep = 0;
		this.#capturedHarmonics = null;
	}

	//==============================================================================
	// 다 찍었는지. (자료로 읽은 무리는 처음부터 true)
	//==============================================================================
	/**
	 * @returns { boolean } 찍을 것이 없으면 true.
	 */
	isReady() {
		return this.#captureIndex >= this.#stateList.length;
	}

	//==============================================================================
	// 프로브 찍기. (렌더러의 프레임 밖에서 부른다, 불러오는 동안이나 빛이 바뀐 뒤에, 찍을 것이 없으면 아무것도 하지 않는다)
	// - 움직이지 않는 배경만 그린다. 찍은 값은 CPU 로 읽으므로 프로브마다 GPU 를 기다린다. (게임 중에 고칠 때는 걸음 수로 나눈다)
	//==============================================================================
	/**
	 * @param { ToonRenderer } renderer - 찍을 렌더러. (프레임 밖)
	 * @param { Function } drawScene - (renderer, view) 그리기 콜백. (ProbeCaptureView 머리말)
	 * @param { number } [stepCount] - 걸음 수. (기본은 다 찍을 때까지, 한 걸음은 면 하나, 프로브 하나에 앞면 여섯과 뒷면 여섯)
	 * @returns { boolean } 다 찍었으면 true.
	 * @example <caption>불러오는 화면에서 프레임마다 프로브 하나씩 찍기</caption>
	 * import { ToonRenderer, LightProbeGroup } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const lightProbes = new LightProbeGroup({ minimum: [0, 0, 0], maximum: [2, 0, 0], spacing: 1 });
	 * let frameCount = 1;
	 * while (!lightProbes.update(renderer, () => {}, 12)) {
	 * 	frameCount += 1;
	 * }
	 * if (frameCount !== 3) {
	 * 	throw new Error("unexpected frame count " + frameCount);
	 * }
	 */
	update(renderer, drawScene, stepCount = System.Number.POSITIVE_INFINITY) {
		if (this.#isCapturing) {
			return false;
		}
		if (this.isReady()) {
			return true;
		}
		if (this.#captureTarget === null) {
			const webGL2RenderingContext = renderer.getWebGL2RenderingContext();
			const hasFloatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_float") !== null;
			const isFloat = hasFloatExtension || webGL2RenderingContext.getExtension("EXT_color_buffer_half_float") !== null;
			this.#captureTarget = new ProbeCaptureTarget(webGL2RenderingContext, this.#captureResolution, false, isFloat);
		}
		this.#isCapturing = true;
		this.#captureTarget.beginPass();
		try {
			for (let remainingCount = stepCount; remainingCount > 0 && !this.isReady(); --remainingCount) {
				this.#runStep(renderer, drawScene);
			}
		}
		finally {
			this.#captureTarget.endPass();
			this.#isCapturing = false;
		}
		if (this.isReady()) {
			this.#releaseCaptureTarget();
		}
		return this.isReady();
	}

	//==============================================================================
	// 찍기 한 걸음. (앞면 여섯을 그리면 읽어 투영하고, 뒷면 여섯을 그리면 뒷면의 몫을 세어 막힌 것인지 정한다)
	//==============================================================================
	/**
	 * @param { ToonRenderer } renderer - 찍을 렌더러.
	 * @param { Function } drawScene - 그리기 콜백.
	 */
	#runStep(renderer, drawScene) {
		const captureTarget = this.#captureTarget;
		const step = this.#captureStep;
		const isBackface = step >= 6;
		captureTarget.drawFace(renderer, new ProbeCaptureView(this.getProbePosition(this.#captureIndex), step % 6, this.#captureResolution, this.#nearDistance, this.#farDistance, isBackface), drawScene);
		this.#captureStep += 1;
		if (step === 5) {
			this.#capturedHarmonics = SphericalHarmonics.createFromCubeFaces(captureTarget.readFaces(), this.#captureResolution);
			if (this.#blockedThreshold < 1) {
				return;
			}
		}
		else if (step !== 11) {
			return;
		}
		let backfaceCount = 0;
		if (isBackface) {
			for (const faceData of captureTarget.readFaces()) {
				for (let index = 3; index < faceData.length; index += 4) {
					backfaceCount += faceData[index] > 0.5 ? 1 : 0;
				}
			}
		}
		const isBlocked = backfaceCount > this.#blockedThreshold * 6 * this.#captureResolution * this.#captureResolution;
		this.setProbeHarmonics(this.#captureIndex, isBlocked ? null : this.#capturedHarmonics);
		this.#capturedHarmonics = null;
		this.#captureIndex += 1;
		this.#captureStep = 0;
	}

	//==============================================================================
	// 찍던 판 놓기.
	//==============================================================================
	#releaseCaptureTarget() {
		if (this.#captureTarget !== null) {
			this.#captureTarget.destroy();
			this.#captureTarget = null;
		}
	}

	//==============================================================================
	// 자료로 쓰기. (클래스 머리말의 꼴, 읽으면 계수가 비트까지 같다)
	//==============================================================================
	/**
	 * @returns { string } JSON 글.
	 * @example <caption>찍은 프로브를 저장하고 다시 읽기</caption>
	 * import { LightProbeGroup, SphericalHarmonics } from "./vanilla.js";
	 * const lightProbes = new LightProbeGroup({ minimum: [0, 0, 0], maximum: [2, 2, 2], spacing: 2 });
	 * lightProbes.setProbeHarmonics(3, SphericalHarmonics.createFromFunction((direction) => [1, 0.5 + 0.5 * direction[0], 0.2]));
	 * lightProbes.setProbeHarmonics(4, null);
	 * const loadedProbes = LightProbeGroup.createFromJsonText(lightProbes.toJsonText());
	 * const expected = lightProbes.getProbeHarmonics(3).getCoefficients();
	 * if (!loadedProbes.getProbeHarmonics(3).getCoefficients().every((value, index) => value === expected[index]) || !loadedProbes.isProbeBlocked(4)) {
	 * 	throw new Error("the loaded probes are different");
	 * }
	 */
	toJsonText() {
		const blockedList = [];
		this.#stateList.forEach((state, index) => {
			if (state !== PROBE_VALID) {
				blockedList.push(index);
			}
		});
		return System.JSON.stringify({
			kind: LIGHT_PROBE_GROUP_KIND,
			version: LIGHT_PROBE_GROUP_VERSION,
			minimum: this.#minimum,
			spacing: this.#spacing,
			counts: this.#counts,
			coefficients: System.Array.from(this.#coefficients, (value) => System.Number(value.toPrecision(JSON_SIGNIFICANT_DIGIT_COUNT))),
			blocked: blockedList,
			...(this.#hasBakedLights ? { hasBakedLights: true } : {}),
		});
	}

	//==============================================================================
	// 자료로 짓기. (toJsonText 나 굽는 도구가 낸 것, 꼴이 다르면 던진다)
	//==============================================================================
	/**
	 * @param { string } jsonText - JSON 글.
	 * @param { object } [options] - 받는 법. (생성의 intensity, fadeDistance 와 다시 찍을 때의 값)
	 * @returns { LightProbeGroup } 무리. (다시 찍으려면 requestCapture)
	 */
	static createFromJsonText(jsonText, options = {}) {
		const data = System.JSON.parse(jsonText);
		const isVector = (value) => System.Array.isArray(value) && value.length === 3 && value.every((number) => System.Number.isFinite(number));
		if (data === null || data.kind !== LIGHT_PROBE_GROUP_KIND || data.version !== LIGHT_PROBE_GROUP_VERSION || !isVector(data.minimum) || !isVector(data.spacing) || !isVector(data.counts)) {
			throw new System.Error("LightProbeGroup: 라이트 프로브 자료가 아니다.");
		}
		const probeCount = data.counts[0] * data.counts[1] * data.counts[2];
		if (data.counts.some((count) => !System.Number.isInteger(count) || count < 1) || !System.Array.isArray(data.coefficients) || data.coefficients.length !== probeCount * PROBE_FLOAT_COUNT) {
			throw new System.Error(`LightProbeGroup: 계수의 수가 격자와 맞지 않는다. (${data.counts})`);
		}
		const group = new LightProbeGroup({ ...options, minimum: data.minimum, maximum: data.minimum, spacing: 1 });
		group.#spacing = data.spacing.slice();
		group.#counts = data.counts.slice();
		group.#coefficients = new System.Float32Array(data.coefficients);
		group.#stateList = new System.Uint8Array(probeCount).fill(PROBE_VALID);
		for (const index of System.Array.isArray(data.blocked) ? data.blocked : []) {
			group.#stateList[index] = PROBE_BLOCKED;
		}
		group.#validCount = group.#stateList.reduce((count, state) => count + (state === PROBE_VALID ? 1 : 0), 0);
		group.#captureIndex = probeCount;
		group.#hasBakedLights = data.hasBakedLights === true;
		return group;
	}

	//==============================================================================
	// 확인용 모형 배열 짓기. (프로브 자리의 공, 꼭짓점 색이 그 노멀이 받는 바탕빛이다, UnlitMaterial 로 그린다)
	// - 막힌 프로브는 작은 붉은 공, 아직 값이 없는 프로브는 작은 회색 공이다.
	//==============================================================================
	/**
	 * @param { number } [sphereRadius] - 공 반지름. (기본 0.1)
	 * @returns { object } MeshBuilder.readArrays 의 꼴. (ToonRenderer.createMesh 에 준다)
	 * @example <caption>프로브의 자리와 빛 그려 보기</caption>
	 * import { ToonRenderer, LightProbeGroup, SphericalHarmonics, UnlitMaterial, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const lightProbes = new LightProbeGroup({ minimum: [-1, 0, 0], maximum: [1, 0, 0], spacing: 1 });
	 * lightProbes.setProbeHarmonics(1, SphericalHarmonics.createFromFunction((direction) => [0.5 + 0.5 * direction[1], 0.4, 0.3]));
	 * const debugMesh = renderer.createMesh(lightProbes.createDebugArrays(0.2));
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 0.1, 50));
	 * renderer.drawMesh(debugMesh, Matrix4.createIdentity(), { material: new UnlitMaterial() });
	 * renderer.endFrame();
	 */
	createDebugArrays(sphereRadius = 0.1) {
		const builder = new MeshBuilder();
		const geometry = createSphereGeometry(sphereRadius, 12, 8);
		const smallGeometry = createSphereGeometry(sphereRadius * 0.4, 8, 6);
		for (let index = 0; index < this.#stateList.length; ++index) {
			const position = this.getProbePosition(index);
			const matrix = Matrix4.createTranslation(position[0], position[1], position[2]);
			const harmonics = this.getProbeHarmonics(index);
			if (harmonics === null) {
				builder.addPart(smallGeometry, matrix, this.isProbeBlocked(index) ? "#e03030" : "#808080", { hasOutline: false });
				continue;
			}
			const firstVertex = builder.getVertexCount();
			builder.addPart(geometry, matrix, "#ffffff", { hasOutline: false });
			const colors = [];
			for (let offset = 0; offset < geometry.normals.length; offset += 3) {
				const color = harmonics.readIrradiance([geometry.normals[offset], geometry.normals[offset + 1], geometry.normals[offset + 2]]);
				colors.push(...color.map((value) => System.Math.pow(System.Math.min(1, value * this.#intensity), 1 / 2.2)));
			}
			builder.writeVertexColors(firstVertex, colors);
		}
		return builder.readArrays();
	}
}
