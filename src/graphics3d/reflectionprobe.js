//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";
import { QualityItem, readEngineQualitySettings } from "../core/qualitysettings.js";
import { CubeMapFilter } from "./cubemapfilter.js";
import { ProbeCaptureTarget, ProbeCaptureView } from "./probecapture.js";
import { createBoxGeometry, createSphereGeometry, MeshBuilder } from "./toon/meshbuilder.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * 반사 프로브를 언제 찍는지. (유니티 Reflection Probe 의 Refresh Mode, 찍기는 ReflectionProbeGroup.update 안에서만 일어난다)
 * @example <caption>문이 열릴 때만 다시 찍는 프로브</caption>
 * import { ReflectionProbeGroup, ReflectionProbeRefresh } from "./vanilla.js";
 * const probeGroup = new ReflectionProbeGroup(document.createElement("canvas").getContext("webgl2"));
 * const probe = probeGroup.addProbe({ position: [0, 1.5, 0], minimum: [-4, 0, -4], maximum: [4, 3, 4], refresh: ReflectionProbeRefresh.manual });
 * if (probe.isPending()) {
 * 	throw new Error("a manual probe should wait for a request");
 * }
 * probe.requestCapture();
 * if (!probe.isPending()) {
 * 	throw new Error("the request should be pending");
 * }
 */
export const ReflectionProbeRefresh = System.Object.freeze({
	once: "once", // 저절로 한 번. (자리를 옮기거나 큐브 크기가 바뀌면 다시, 처음 값, 유니티 On Awake)
	manual: "manual", // requestCapture 를 부를 때만. (유니티 Via Scripting)
	continuous: "continuous", // 다 찍으면 이어서 다시. (움직이는 장면, 걸음 수로 여러 프레임에 나눈다, 유니티 Every Frame 과 Time Slicing)
});

// 셰이더에 넘기는 프로브 하나의 실수 수. (vec4 다섯: 구역의 작은 구석과 1 / 섞는 거리, 큰 구석과 층, 투영 상자의 작은 구석과 투영 여부, 큰 구석과 세기, 찍은 자리와 끝 밉)
export const REFLECTION_PROBE_FLOAT_COUNT = 20;

// 섞는 거리가 0 일 때 쓰는 거꾸로 값. (구역의 끝에서 바로 바뀐다)
const HARD_EDGE_SCALE = 1000000;

// 엔진이 없을 때의 큐브 한 변. (품질 보통과 같다)
const DEFAULT_PROBE_RESOLUTION = 128;
const PROBE_RESOLUTION_MINIMUM = 16;
const PROBE_RESOLUTION_MAXIMUM = 1024;

// 찍기의 가까운 평면과 먼 평면. (미터)
const DEFAULT_NEAR_DISTANCE = 0.1;
const DEFAULT_FAR_DISTANCE = 1000;

let nextProbeId = 1; // 다음 프로브 번호. (같은 우선 순위와 같은 부피면 먼저 지은 것이 앞선다)
let nextProbeVersion = 1; // 프로브의 값이나 찍은 것이 바뀔 때마다 오르는 번호. (모든 프로브가 나눠 쓴다)


//==============================================================================
// 2 의 거듭제곱으로 내리기. (큐브 한 변의 범위 안)
//==============================================================================
/**
 * @param { number } resolution - 한 변.
 * @returns { number } 16 ~ 1024 의 2 의 거듭제곱.
 */
function readProbeResolution(resolution) {
	const limited = System.Math.max(PROBE_RESOLUTION_MINIMUM, System.Math.min(PROBE_RESOLUTION_MAXIMUM, resolution));
	return System.Math.pow(2, System.Math.floor(System.Math.log2(limited)));
}

//==============================================================================
// 상자의 두 구석을 작은 쪽과 큰 쪽으로 맞추기.
//==============================================================================
/**
 * @param { Array<number> | Vector3 } first - 한 구석.
 * @param { Array<number> | Vector3 } second - 맞은편 구석.
 * @returns { Array<Array<number>> } [작은 구석, 큰 구석].
 */
function readOrderedBox(first, second) {
	first = Vector3.from(first).toArray();
	second = Vector3.from(second).toArray();
	return [[0, 1, 2].map((axis) => System.Math.min(first[axis], second[axis])), [0, 1, 2].map((axis) => System.Math.max(first[axis], second[axis]))];
}


//==============================================================================
// 반사 프로브 하나. (장면의 한 자리에서 찍은 둘레, 상자 구역 안의 물체가 비춘다, 유니티 Reflection Probe, 언리얼 Box Reflection Capture 자리)
// - ReflectionProbeGroup.addProbe 로 짓는다. 값은 setOptions 로 일부만 고친다.
//   position 찍는 자리, minimum 과 maximum 구역 상자의 두 구석(월드, 축에 나란한 상자, 자리는 모두 [x, y, z] 나 Vector3),
//   blendDistance 구역의 끝에서 안쪽으로 옅어지는 거리(기본 1, 0 이면 끝에서 바로 바뀐다),
//   priority 우선 순위(기본 0, 큰 것이 앞선다, 같으면 작은 상자가 앞선다), intensity 세기(기본 1),
//   isBoxProjected 상자 투영(기본 true, 비친 모습이 벽에 붙는다), projectionMinimum 과 projectionMaximum 투영할 상자(기본은 구역 상자 그대로),
//   nearDistance 와 farDistance 찍기의 가까운 평면(기본 0.1)과 먼 평면(기본 1000), refresh 찍는 때(ReflectionProbeRefresh, 기본 once).
// - 섞기는 구역 안쪽에서 일어난다. 그래서 맞닿은 두 방 사이가 하늘로 새지 않게 하려면 두 구역을 섞는 거리만큼 겹치고, 투영 상자는 저마다 제 방의 벽에 맞춘다.
//==============================================================================
/**
 * @example <caption>방의 벽에 맞춘 프로브의 자리와 세기 고치기</caption>
 * import { ReflectionProbeGroup } from "./vanilla.js";
 * const probeGroup = new ReflectionProbeGroup(document.createElement("canvas").getContext("webgl2"));
 * const probe = probeGroup.addProbe({ position: [0, 1.5, 0], minimum: [-4, 0, -4], maximum: [4, 3, 4], blendDistance: 0.5 });
 * probe.setOptions({ intensity: 0.8, position: [1, 1.5, 0] });
 * if (probe.getOptions().intensity !== 0.8 || probe.getOptions().blendDistance !== 0.5 || !probe.isPending()) {
 * 	throw new Error("unexpected probe options");
 * }
 */
export class ReflectionProbe extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { object } */ #options;
	/** @private @type { number } */ #volume; // 구역 상자의 부피. (같은 우선 순위의 앞뒤)
	/** @private @type { number } */ #layer; // 배열 텍스처의 층. (아직 찍지 않았으면 -1)
	/** @private @type { boolean } */ #isPending; // 찍기를 기다리는지.
	/** @private @type { number } */ #updateSerial; // 마지막으로 찍기를 시작한 update 의 번호. (한 번의 update 에 한 번만 찍는다)
	/** @private @type { number } */ #version;

	//==============================================================================
	// 생성. (ReflectionProbeGroup.addProbe 가 부른다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } options - 머리말의 값. (position, minimum, maximum 은 꼭 준다)
	 */
	constructor(options) {
		super();

		this.#id = nextProbeId;
		nextProbeId += 1;
		this.#options = {
			position: [0, 0, 0],
			minimum: [-5, -5, -5],
			maximum: [5, 5, 5],
			blendDistance: 1,
			priority: 0,
			intensity: 1,
			isBoxProjected: true,
			projectionMinimum: null,
			projectionMaximum: null,
			nearDistance: DEFAULT_NEAR_DISTANCE,
			farDistance: DEFAULT_FAR_DISTANCE,
			refresh: ReflectionProbeRefresh.once,
		};
		this.#volume = 0;
		this.#layer = -1;
		this.#isPending = false;
		this.#updateSerial = 0;
		this.#version = 0;
		this.setOptions(options);
		this.#isPending = this.#options.refresh !== ReflectionProbeRefresh.manual;
	}

	//==============================================================================
	// 값 고치기. (주지 않은 것은 그대로, 찍는 자리나 평면이 바뀌면 저절로 찍는 프로브는 다시 찍는다)
	//==============================================================================
	/**
	 * @param { object } options - 고칠 값. (클래스 머리말의 이름)
	 */
	setOptions(options) {
		const previous = this.#options;
		const next = { ...previous, ...options };
		next.position = Vector3.from(next.position).toArray();
		[next.minimum, next.maximum] = readOrderedBox(next.minimum, next.maximum);
		if (next.projectionMinimum !== null && next.projectionMaximum !== null) {
			[next.projectionMinimum, next.projectionMaximum] = readOrderedBox(next.projectionMinimum, next.projectionMaximum);
		}
		next.blendDistance = System.Math.max(0, next.blendDistance);
		next.intensity = System.Math.max(0, next.intensity);
		this.#options = next;
		this.#volume = (next.maximum[0] - next.minimum[0]) * (next.maximum[1] - next.minimum[1]) * (next.maximum[2] - next.minimum[2]);
		const isMoved = previous.position.some((value, axis) => value !== next.position[axis]) || previous.nearDistance !== next.nearDistance || previous.farDistance !== next.farDistance;
		if (next.refresh !== ReflectionProbeRefresh.manual && (isMoved || previous.refresh !== next.refresh)) {
			this.#isPending = true;
		}
		this.markChanged();
	}

	//==============================================================================
	// 값 반환. (사본, 고치려면 setOptions)
	//==============================================================================
	/**
	 * @returns { object } 클래스 머리말의 값.
	 */
	getOptions() {
		return { ...this.#options };
	}

	//==============================================================================
	// 다시 찍어 달라고 하기. (다음 ReflectionProbeGroup.update 가 찍는다, 다 찍을 때까지 앞의 반사를 그대로 비춘다)
	//==============================================================================
	requestCapture() {
		this.#isPending = true;
	}

	//==============================================================================
	// 찍기를 기다리는지.
	//==============================================================================
	/**
	 * @returns { boolean } 다음 update 가 찍으면 true.
	 */
	isPending() {
		return this.#isPending;
	}

	//==============================================================================
	// 찍은 반사가 있는지. (없으면 물체가 비추지 않는다)
	//==============================================================================
	/**
	 * @returns { boolean } 있으면 true.
	 */
	isReady() {
		return this.#layer >= 0;
	}

	//==============================================================================
	// 번호 반환. (프로브마다 다르다)
	//==============================================================================
	/**
	 * @returns { number } 번호.
	 */
	getId() {
		return this.#id;
	}

	//==============================================================================
	// 판 번호 반환. (값이나 찍은 것이 바뀔 때마다 바뀐다)
	//==============================================================================
	/**
	 * @returns { number } 판 번호.
	 */
	getVersion() {
		return this.#version;
	}

	//==============================================================================
	// 판 번호 바꾸기.
	//==============================================================================
	/**
	 * @private
	 */
	markChanged() {
		this.#version = nextProbeVersion;
		nextProbeVersion += 1;
	}

	//==============================================================================
	// 배열 텍스처의 층 반환.
	//==============================================================================
	/**
	 * @returns { number } 층. (찍지 않았으면 -1)
	 * @private
	 */
	getLayer() {
		return this.#layer;
	}

	//==============================================================================
	// 배열 텍스처의 층 정하기.
	//==============================================================================
	/**
	 * @param { number } layer - 층. (-1 이면 없음)
	 * @private
	 */
	setLayer(layer) {
		this.#layer = layer;
		this.markChanged();
	}

	//==============================================================================
	// 이번 update 에서 찍기를 시작할지. (기다리거나 이어 찍는 프로브이고 이번 update 에 아직 찍지 않았으면)
	//==============================================================================
	/**
	 * @param { number } updateSerial - update 의 번호.
	 * @param { boolean } isContinuous - 이어 찍는 프로브를 볼 차례인지. (아니면 기다리는 것만)
	 * @returns { boolean } 시작하면 true.
	 * @private
	 */
	isCaptureDue(updateSerial, isContinuous) {
		return this.#updateSerial !== updateSerial && (this.#isPending || (isContinuous && this.#options.refresh === ReflectionProbeRefresh.continuous));
	}

	//==============================================================================
	// 찍기 시작을 적기.
	//==============================================================================
	/**
	 * @param { number } updateSerial - update 의 번호.
	 * @private
	 */
	markCaptureStarted(updateSerial) {
		this.#updateSerial = updateSerial;
		this.#isPending = false;
	}

	//==============================================================================
	// 구역 상자와 공의 관계. (가운데가 상자 안이면 2, 닿기만 하면 1, 닿지 않으면 0)
	//==============================================================================
	/**
	 * @param { Array<number> } sphere - [x, y, z, 반지름]. (월드)
	 * @returns { number } 0, 1, 2.
	 * @private
	 */
	readSphereRelation(sphere) {
		const minimum = this.#options.minimum;
		const maximum = this.#options.maximum;
		let distanceSquared = 0;
		for (let axis = 0; axis < 3; ++axis) {
			const value = sphere[axis];
			const distance = value < minimum[axis] ? minimum[axis] - value : (value > maximum[axis] ? value - maximum[axis] : 0);
			distanceSquared += distance * distance;
		}
		if (distanceSquared === 0) {
			return 2;
		}
		return distanceSquared < sphere[3] * sphere[3] ? 1 : 0;
	}

	//==============================================================================
	// 섞을 때 앞서는지. (우선 순위가 큰 것, 같으면 부피가 작은 것, 같으면 먼저 지은 것, 유니티 URP 와 같은 차례)
	//==============================================================================
	/**
	 * @param { ReflectionProbe } other - 견줄 프로브.
	 * @returns { boolean } 앞서면 true.
	 * @private
	 */
	isDominantOver(other) {
		if (this.#options.priority !== other.#options.priority) {
			return this.#options.priority > other.#options.priority;
		}
		return this.#volume !== other.#volume ? this.#volume < other.#volume : this.#id < other.#id;
	}

	//==============================================================================
	// 고를 때 앞서는지. (우선 순위가 큰 것, 가운데가 든 것, 그다음은 섞는 차례)
	//==============================================================================
	/**
	 * @param { number } relation - 이 구역과 구의 관계. (readSphereRelation)
	 * @param { ReflectionProbe } other - 견줄 프로브.
	 * @param { number } otherRelation - 그 구역과 구의 관계.
	 * @returns { boolean } 앞서면 true.
	 * @private
	 */
	isPreferredOver(relation, other, otherRelation) {
		if (relation !== otherRelation && this.#options.priority === other.#options.priority) {
			return relation > otherRelation;
		}
		return this.isDominantOver(other);
	}

	//==============================================================================
	// 셰이더에 넘길 값 쓰기. (자리는 렌더 원점을 뺀 값)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 곳.
	 * @param { number } offset - 첫 자리.
	 * @param { Array<number> } renderOrigin - 렌더 원점.
	 * @param { number } intensity - 장면 빛의 반사 세기.
	 * @param { number } lastLevel - 끝 밉.
	 * @private
	 */
	writeValues(values, offset, renderOrigin, intensity, lastLevel) {
		const options = this.#options;
		const hasProjectionBox = options.projectionMinimum !== null && options.projectionMaximum !== null;
		const projectionMinimum = hasProjectionBox ? options.projectionMinimum : options.minimum;
		const projectionMaximum = hasProjectionBox ? options.projectionMaximum : options.maximum;
		for (let axis = 0; axis < 3; ++axis) {
			values[offset + axis] = options.minimum[axis] - renderOrigin[axis];
			values[offset + 4 + axis] = options.maximum[axis] - renderOrigin[axis];
			values[offset + 8 + axis] = projectionMinimum[axis] - renderOrigin[axis];
			values[offset + 12 + axis] = projectionMaximum[axis] - renderOrigin[axis];
			values[offset + 16 + axis] = options.position[axis] - renderOrigin[axis];
		}
		values[offset + 3] = options.blendDistance > 0 ? System.Math.min(HARD_EDGE_SCALE, 1 / options.blendDistance) : HARD_EDGE_SCALE;
		values[offset + 7] = this.#layer;
		values[offset + 11] = options.isBoxProjected ? 1 : 0;
		values[offset + 15] = options.intensity * intensity;
		values[offset + 19] = lastLevel;
	}
}


//==============================================================================
// 반사 프로브 무리. (프로브를 찍고 거칠기마다 걸러 배열 텍스처 하나에 모은다, 장면 빛에 걸면 LitMaterial 이 비춘다)
// - LightEnvironment.setReflectionProbes 에 걸면 그 장면 빛을 받는 그리기마다 물체의 경계 구가 닿는 프로브를 둘까지 고른다. (유니티 MeshRenderer 의 Blend Probes)
//   화소마다 두 프로브를 구역의 끝에서 옅어지는 몫으로 섞고, 남는 몫은 장면 빛의 환경(EnvironmentMap, 없으면 바탕빛)이다. 구역 밖의 물체는 환경만 비춘다.
//   앞서는 차례는 우선 순위가 큰 것, 상자가 작은 것이다. 셋 이상 겹친 자리는 앞의 둘만 섞는다.
// - 상자 투영: 비친 방향을 구역 상자의 벽까지 늘여 찍은 자리에서 본 방향으로 바꾼다. 네모난 방에서 비친 벽이 제자리에 온다. (유니티 Box Projection, 언리얼 Box Reflection Capture)
// - 찍기(update): 게임이 준 콜백으로 여섯 면을 그리고(ProbeCaptureView) 거칠기마다 거른다. 렌더러의 프레임 밖에서 부른다. 걸음 수를 주면 여러 프레임에 나뉜다.
//   걸음 하나는 면 하나 그리기나 밉 하나 거르기이고, 프로브 하나에 6 + 밉 수(한 변 128 이면 11)다. 나눠 찍는 동안에는 앞서 찍은 반사를 그대로 쓴다.
//   찍는 동안에는 이 무리의 반사를 비추지 않는다. 그래서 거울끼리 마주 보아도 되먹지 않고, 찍힌 거울은 환경만 비춘다. (튕김 한 번, 유니티 Reflection Bounces 1)
// - 큐브 한 변은 품질 항목 environmentReflectionResolution 을 따른다. (resolution 을 주면 그 값, 16 ~ 1024) 바뀌면 다음 update 가 모두 다시 찍는다.
//   품질 항목 environmentReflection 이 거짓(낮음)이면 찍지도 비추지도 않는다. reflectionProbeBlending 이 거짓이면 물체 가운데가 든 프로브 하나만 온전히 비추고, reflectionProbeBoxProjection 이 거짓이면 투영하지 않는다.
// - 모든 프로브가 샘플러 하나를 나눠 쓴다. (층마다 팔면체 판 하나, 한 변은 큐브의 두 배) GPU 메모리는 프로브 하나에 한 변 128 이면 0.7 MB, 256 이면 2.8 MB 이고 짓는 동안의 여분이 한 층 더 있다.
// - 툰 재질은 반사를 받지 않는다. (매트캡 자리)
//==============================================================================
/**
 * @example <caption>방 하나를 찍어 금속 공이 벽을 비추게 하기</caption>
 * import { ToonRenderer, ReflectionProbeGroup, LitMaterial, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const roomBuilder = new MeshBuilder();
 * roomBuilder.addPart(createBoxGeometry(0.2, 4, 8), Matrix4.createTranslation(-4, 1, 0), "#c03030", { hasOutline: false });
 * roomBuilder.addPart(createBoxGeometry(0.2, 4, 8), Matrix4.createTranslation(4, 1, 0), "#3030c0", { hasOutline: false });
 * const roomMesh = renderer.createMesh(roomBuilder.readArrays());
 * const sphereBuilder = new MeshBuilder();
 * sphereBuilder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
 * const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
 * const probeGroup = new ReflectionProbeGroup(webGL2RenderingContext, { resolution: 32 });
 * probeGroup.addProbe({ position: [0, 1, 0], minimum: [-4, -1, -4], maximum: [4, 3, 4] });
 * renderer.getLightSet().getLightEnvironment().setReflectionProbes(probeGroup);
 * const drawRoom = () => renderer.drawMesh(roomMesh, Matrix4.createIdentity());
 * probeGroup.update(renderer, drawRoom);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 0.1, 50));
 * drawRoom();
 * renderer.drawMesh(sphereMesh, Matrix4.createTranslation(0, 1, 0), { material: new LitMaterial({ metallicFactor: 1, roughnessFactor: 0.1 }) });
 * renderer.endFrame();
 * if (!probeGroup.isReady() || webGL2RenderingContext.getError() !== 0) {
 * 	throw new Error("the probe should be captured");
 * }
 */
export class ReflectionProbeGroup extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { boolean } */ #isFloat; // 실수 판에 그릴 수 있는지.
	/** @private @type { number } */ #requestedResolution; // 정한 큐브 한 변. (0 이면 품질 항목을 따른다)
	/** @private @type { number } */ #resolution; // 지금 텍스처의 큐브 한 변.
	/** @private @type { Array<ReflectionProbe> } */ #probeList;
	/** @private @type { CubeMapFilter } */ #cubeMapFilter;
	/** @private @type { ProbeCaptureTarget | null } */ #captureTarget; // 찍는 큐브. (모든 프로브가 나눠 쓴다)
	/** @private @type { WebGLTexture | null } */ #texture; // 층마다 프로브 하나인 배열 텍스처.
	/** @private @type { number } */ #layerCount;
	/** @private @type { object | null } */ #buildState; // 찍는 중인 프로브. ({ probe, layer, stepIndex })
	/** @private @type { boolean } */ #isCapturing; // 콜백이 그리는 중인지. (그동안 이 무리를 비추지 않는다)
	/** @private @type { number } */ #updateSerial;
	/** @private @type { boolean } */ #isDestroyed;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { object } [options] - { resolution (큐브 한 변, 기본은 품질 항목 environmentReflectionResolution) }
	 */
	constructor(webGL2RenderingContext, options = {}) {
		super();

		this.#webGL2RenderingContext = webGL2RenderingContext;
		const hasFloatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_float") !== null;
		this.#isFloat = hasFloatExtension || webGL2RenderingContext.getExtension("EXT_color_buffer_half_float") !== null;
		this.#requestedResolution = options.resolution !== undefined && options.resolution > 0 ? readProbeResolution(options.resolution) : 0;
		this.#resolution = 0;
		this.#probeList = [];
		this.#cubeMapFilter = new CubeMapFilter(webGL2RenderingContext);
		this.#captureTarget = null;
		this.#texture = null;
		this.#layerCount = 0;
		this.#buildState = null;
		this.#isCapturing = false;
		this.#updateSerial = 0;
		this.#isDestroyed = false;
	}

	//==============================================================================
	// 지우기. (GPU 의 텍스처와 프로그램, 받던 장면 빛은 환경만 비춘다)
	//==============================================================================
	destroy() {
		if (this.#isDestroyed) {
			return;
		}
		this.#isDestroyed = true;
		this.#releaseTextures();
		this.#cubeMapFilter.destroy();
		this.#probeList = [];
		super.destroy();
	}

	//==============================================================================
	// 프로브 더하기.
	//==============================================================================
	/**
	 * @param { object } options - ReflectionProbe 머리말의 값. (position, minimum, maximum 은 꼭 준다)
	 * @returns { ReflectionProbe } 프로브. (update 가 찍은 뒤부터 비춘다)
	 */
	addProbe(options) {
		const probe = new ReflectionProbe(options);
		this.#probeList.push(probe);
		return probe;
	}

	//==============================================================================
	// 프로브 빼기. (그 층은 다음 프로브가 다시 쓴다)
	//==============================================================================
	/**
	 * @param { ReflectionProbe } probe - addProbe 의 결과.
	 */
	removeProbe(probe) {
		const index = this.#probeList.indexOf(probe);
		if (index < 0) {
			return;
		}
		this.#probeList.splice(index, 1);
		if (this.#buildState !== null && this.#buildState.probe === probe) {
			this.#buildState = null;
		}
		probe.setLayer(-1);
	}

	//==============================================================================
	// 프로브 목록 반환. (더한 차례, 사본)
	//==============================================================================
	/**
	 * @returns { Array<ReflectionProbe> } 프로브 목록.
	 */
	getProbes() {
		return this.#probeList.slice();
	}

	//==============================================================================
	// 큐브 한 변 정하기. (0 이면 품질 항목을 따른다, 다음 update 가 모두 다시 찍는다)
	//==============================================================================
	/**
	 * @param { number } resolution - 한 변. (16 ~ 1024, 2 의 거듭제곱으로 내린다)
	 */
	setResolution(resolution) {
		this.#requestedResolution = resolution > 0 ? readProbeResolution(resolution) : 0;
	}

	//==============================================================================
	// 찍은 큐브의 한 변 반환.
	//==============================================================================
	/**
	 * @returns { number } 한 변. (픽셀, 아직 찍지 않았으면 0)
	 */
	getResolution() {
		return this.#resolution;
	}

	//==============================================================================
	// 기다리는 프로브가 없는지. (이어 찍는 프로브는 한 번 찍었으면 된다)
	//==============================================================================
	/**
	 * @returns { boolean } 없으면 true.
	 */
	isReady() {
		return !this.#isDestroyed && this.#buildState === null && this.#probeList.every((probe) => !probe.isPending());
	}

	//==============================================================================
	// 프로브 찍기. (프레임마다 렌더러의 beginFrame 앞에서 부른다, 찍을 것이 없으면 아무것도 하지 않는다)
	// - 기다리는 프로브부터 더한 차례로 찍고, 없으면 이어 찍는 프로브를 찍는다. 프로브 하나는 한 번의 update 에 한 번까지만 찍는다.
	// - 렌더러의 기본 장면 빛이 반사를 끄고 있으면(품질 낮음) 찍지 않고 true 를 돌려준다. 다시 켜면 그때 찍는다.
	//==============================================================================
	/**
	 * @param { ToonRenderer } renderer - 찍을 렌더러. (프레임 밖)
	 * @param { Function } drawScene - (renderer, view) 그리기 콜백. (ProbeCaptureView 머리말)
	 * @param { number } [stepCount] - 걸음 수. (기본은 다 찍을 때까지, 한 걸음은 면 하나나 밉 하나)
	 * @returns { boolean } 기다리는 프로브가 없으면 true.
	 * @example <caption>프레임마다 두 걸음씩 나눠 찍기</caption>
	 * import { ToonRenderer, ReflectionProbeGroup } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const probeGroup = new ReflectionProbeGroup(webGL2RenderingContext, { resolution: 16 });
	 * probeGroup.addProbe({ position: [0, 0, 0], minimum: [-2, -2, -2], maximum: [2, 2, 2] });
	 * let frameCount = 1;
	 * while (!probeGroup.update(renderer, () => {}, 2)) {
	 * 	frameCount += 1;
	 * }
	 * if (frameCount !== 4) {
	 * 	throw new Error("unexpected frame count " + frameCount);
	 * }
	 */
	update(renderer, drawScene, stepCount = System.Number.POSITIVE_INFINITY) {
		if (this.#isDestroyed || this.#isCapturing) {
			return false;
		}
		const lightEnvironment = renderer.getLightSet().getLightEnvironment();
		lightEnvironment.followQualitySettings();
		if (!lightEnvironment.isReflectionEnabled()) {
			return true;
		}
		this.#applyResolution();
		this.#updateSerial += 1;
		for (let remainingCount = stepCount; remainingCount > 0; --remainingCount) {
			if (this.#buildState === null && !this.#startCapture()) {
				break;
			}
			this.#runStep(renderer, drawScene);
		}
		return this.isReady();
	}

	//==============================================================================
	// 구운 큐브로 프로브 채우기. (찍지 않고 여섯 면의 화소를 받아 거른다, 굽는 도구나 저장해 둔 큐브)
	//==============================================================================
	/**
	 * @param { ReflectionProbe } probe - 채울 프로브.
	 * @param { Array<Float32Array> } faceDataList - 면마다 선형 RGBA. (면 차례는 +x, -x, +y, -y, +z, -z, 줄과 칸의 차례는 OpenGL 큐브맵 그대로)
	 * @param { number } size - 면 한 변. (지금 큐브 한 변과 다르면 가까운 화소로 맞춘다)
	 * @example <caption>온통 붉은 큐브를 담은 프로브</caption>
	 * import { ReflectionProbeGroup, ReflectionProbeRefresh } from "./vanilla.js";
	 * const probeGroup = new ReflectionProbeGroup(document.createElement("canvas").getContext("webgl2"), { resolution: 16 });
	 * const probe = probeGroup.addProbe({ position: [0, 0, 0], minimum: [-2, -2, -2], maximum: [2, 2, 2], refresh: ReflectionProbeRefresh.manual });
	 * const faceData = new Float32Array(4 * 4 * 4).map((value, index) => index % 4 === 0 || index % 4 === 3 ? 1 : 0);
	 * probeGroup.setProbeFaces(probe, [faceData, faceData, faceData, faceData, faceData, faceData], 4);
	 * if (!probe.isReady()) {
	 * 	throw new Error("the probe should be filled");
	 * }
	 */
	setProbeFaces(probe, faceDataList, size) {
		if (this.#isDestroyed || !this.#probeList.includes(probe)) {
			return;
		}
		if (faceDataList.length !== 6 || faceDataList.some((faceData) => faceData.length !== size * size * 4)) {
			throw new System.Error("ReflectionProbeGroup: 큐브 자료는 한 변이 같은 RGBA 여섯 면이어야 한다.");
		}
		this.#applyResolution();
		this.#updateSerial += 1;
		if (this.#buildState !== null) {
			this.#buildState.probe.requestCapture(); // 나눠 찍던 프로브는 찍는 큐브를 내주므로 다음 update 가 처음부터 다시 찍는다.
			this.#buildState = null;
		}
		const resolution = this.#resolution;
		const scaledFaceList = size === resolution ? faceDataList : faceDataList.map((faceData) => {
			const scaled = new System.Float32Array(resolution * resolution * 4);
			for (let row = 0; row < resolution; ++row) {
				for (let column = 0; column < resolution; ++column) {
					const source = (System.Math.floor((row + 0.5) * size / resolution) * size + System.Math.floor((column + 0.5) * size / resolution)) * 4;
					scaled.set(faceData.subarray(source, source + 4), (row * resolution + column) * 4);
				}
			}
			return scaled;
		});
		probe.markCaptureStarted(this.#updateSerial);
		this.#buildState = { probe: probe, layer: this.#allocateLayer(), stepIndex: 6 };
		this.#captureTarget.uploadFaces(scaledFaceList);
		while (this.#buildState !== null) {
			this.#runStep(null, null);
		}
	}

	//==============================================================================
	// 지금 비출 수 있는지. (찍는 콜백 안에서는 비추지 않는다)
	//==============================================================================
	/**
	 * @returns { boolean } 찍은 프로브가 하나라도 있고 찍는 중이 아니면 true.
	 * @private
	 */
	isReceivable() {
		return !this.#isCapturing && this.#texture !== null && this.#probeList.some((probe) => probe.isReady());
	}

	//==============================================================================
	// 배열 텍스처 반환.
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 층마다 프로브 하나. (찍지 않았으면 null)
	 * @private
	 */
	getTexture() {
		return this.#texture;
	}

	//==============================================================================
	// 물체가 비출 프로브 고르기. (물체별 점광 고르기와 같은 경계 구로 본다)
	// - 섞을 때: 구에 닿는 것 가운데 우선 순위가 큰 것, 가운데가 든 것, 상자가 작은 것 차례로 둘. 섞는 차례(first 가 앞선다)는 우선 순위와 상자 크기다.
	// - 섞지 않을 때: 가운데가 든 것 가운데 가장 앞서는 하나. (물체 전체가 그것만 비춘다)
	//==============================================================================
	/**
	 * @param { Array<number> } sphere - 물체의 경계 구. ([x, y, z, 반지름] 월드)
	 * @param { boolean } isBlending - 섞을지.
	 * @param { object } selection - 쓸 칸. ({ first, second }, 없으면 null)
	 * @private
	 */
	selectProbes(sphere, isBlending, selection) {
		let first = null;
		let firstRelation = 0;
		let second = null;
		let secondRelation = 0;
		for (const probe of this.#probeList) {
			const relation = probe.isReady() ? probe.readSphereRelation(sphere) : 0;
			if (relation === 0 || (!isBlending && relation !== 2)) {
				continue;
			}
			if (first === null || probe.isPreferredOver(relation, first, firstRelation)) {
				second = first;
				secondRelation = firstRelation;
				first = probe;
				firstRelation = relation;
			}
			else if (second === null || probe.isPreferredOver(relation, second, secondRelation)) {
				second = probe;
				secondRelation = relation;
			}
		}
		if (!isBlending) {
			second = null;
		}
		const isSwapped = second !== null && second.isDominantOver(first);
		selection.first = isSwapped ? second : first;
		selection.second = isSwapped ? first : second;
	}

	//==============================================================================
	// 고른 프로브의 셰이더 값 쓰기. (없는 자리는 0 이라 몫이 0 이다)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 곳. (REFLECTION_PROBE_FLOAT_COUNT x 2)
	 * @param { object } selection - selectProbes 의 결과.
	 * @param { Array<number> } renderOrigin - 렌더 원점.
	 * @param { number } intensity - 장면 빛의 반사 세기.
	 * @private
	 */
	writeSelectionValues(values, selection, renderOrigin, intensity) {
		const lastLevel = CubeMapFilter.readFilteredLevelCount(this.#resolution) - 1;
		values.fill(0);
		if (selection.first !== null) {
			selection.first.writeValues(values, 0, renderOrigin, intensity, lastLevel);
		}
		if (selection.second !== null) {
			selection.second.writeValues(values, REFLECTION_PROBE_FLOAT_COUNT, renderOrigin, intensity, lastLevel);
		}
	}

	//==============================================================================
	// 확인용 모형 배열 짓기. (프로브 자리의 공과 구역 상자의 선)
	// - 공(sphereArrays)은 금속 LitMaterial 로 그리면 그 프로브가 찍은 것을 비춘다. 선(lineArrays)은 UnlitMaterial 로 그린다. 바깥 상자가 구역, 안쪽 상자가 섞기가 끝나는 자리다.
	//   선의 색은 찍은 프로브가 초록, 아직인 프로브가 주황이다. 투영 상자를 따로 준 프로브는 그 상자를 파랑으로 더한다.
	//==============================================================================
	/**
	 * @param { object } [options] - { sphereRadius (공 반지름, 기본 0.25), lineWidth (선 굵기, 기본 0.02) }
	 * @returns { object } { sphereArrays, lineArrays }. (ToonRenderer.createMesh 에 준다, 프로브가 없으면 빈 배열)
	 * @example <caption>프로브의 자리와 구역 그려 보기</caption>
	 * import { ToonRenderer, ReflectionProbeGroup, UnlitMaterial, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const probeGroup = new ReflectionProbeGroup(webGL2RenderingContext);
	 * probeGroup.addProbe({ position: [0, 1, 0], minimum: [-2, 0, -2], maximum: [2, 2, 2] });
	 * const { lineArrays } = probeGroup.createDebugArrays({ lineWidth: 0.05 });
	 * const lineMesh = renderer.createMesh(lineArrays);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(4, 3, 6), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 0.1, 50));
	 * renderer.drawMesh(lineMesh, Matrix4.createIdentity(), { material: new UnlitMaterial() });
	 * renderer.endFrame();
	 * if (lineArrays.indexData.length !== 2 * 12 * 36) {
	 * 	throw new Error("unexpected line count " + lineArrays.indexData.length);
	 * }
	 */
	createDebugArrays(options = {}) {
		const sphereRadius = options.sphereRadius !== undefined ? options.sphereRadius : 0.25;
		const lineWidth = options.lineWidth !== undefined ? options.lineWidth : 0.02;
		const sphereBuilder = new MeshBuilder();
		const lineBuilder = new MeshBuilder();
		for (const probe of this.#probeList) {
			const { position, minimum, maximum, blendDistance, projectionMinimum, projectionMaximum } = probe.getOptions();
			sphereBuilder.addPart(createSphereGeometry(sphereRadius, 24, 16), Matrix4.createTranslation(position[0], position[1], position[2]), "#ffffff", { hasOutline: false });
			const color = probe.isReady() ? "#40e070" : "#f09030";
			addBoxLines(lineBuilder, minimum, maximum, lineWidth, color);
			const inset = [0, 1, 2].map((axis) => System.Math.min(blendDistance, (maximum[axis] - minimum[axis]) * 0.5));
			if (blendDistance > 0) {
				addBoxLines(lineBuilder, minimum.map((value, axis) => value + inset[axis]), maximum.map((value, axis) => value - inset[axis]), lineWidth * 0.5, color);
			}
			if (projectionMinimum !== null && projectionMaximum !== null) {
				addBoxLines(lineBuilder, projectionMinimum, projectionMaximum, lineWidth, "#4080f0");
			}
		}
		return { sphereArrays: sphereBuilder.readArrays(), lineArrays: lineBuilder.readArrays() };
	}

	//==============================================================================
	// 정한 한 변이나 품질 항목에 텍스처 맞추기. (다르면 버리고 모두 다시 찍는다)
	//==============================================================================
	#applyResolution() {
		let resolution = this.#requestedResolution;
		if (resolution === 0) {
			const qualitySettings = readEngineQualitySettings();
			resolution = qualitySettings !== null ? readProbeResolution(qualitySettings.getValue(QualityItem.environmentReflectionResolution)) : DEFAULT_PROBE_RESOLUTION;
		}
		if (this.#resolution === resolution) {
			return;
		}
		this.#releaseTextures();
		this.#resolution = resolution;
		this.#captureTarget = new ProbeCaptureTarget(this.#webGL2RenderingContext, resolution, true, this.#isFloat);
	}

	//==============================================================================
	// 텍스처 놓기. (찍었던 프로브는 다시 찍기를 기다린다)
	//==============================================================================
	#releaseTextures() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		for (const probe of this.#probeList) {
			if (probe.isReady() || (this.#buildState !== null && this.#buildState.probe === probe)) {
				probe.requestCapture();
			}
			if (probe.isReady()) {
				probe.setLayer(-1);
			}
		}
		if (this.#captureTarget !== null) {
			this.#captureTarget.destroy();
			this.#captureTarget = null;
		}
		if (this.#texture !== null) {
			webGL2RenderingContext.deleteTexture(this.#texture);
			this.#texture = null;
		}
		this.#layerCount = 0;
		this.#buildState = null;
	}

	//==============================================================================
	// 다음에 찍을 프로브 고르기. (기다리는 것부터, 없으면 이어 찍는 것)
	//==============================================================================
	/**
	 * @returns { boolean } 찍을 것이 있으면 true.
	 */
	#startCapture() {
		const updateSerial = this.#updateSerial;
		let probe = this.#probeList.find((candidate) => candidate.isCaptureDue(updateSerial, false));
		if (probe === undefined) {
			probe = this.#probeList.find((candidate) => candidate.isCaptureDue(updateSerial, true));
		}
		if (probe === undefined) {
			return false;
		}
		probe.markCaptureStarted(updateSerial);
		this.#buildState = { probe: probe, layer: this.#allocateLayer(), stepIndex: 0 };
		return true;
	}

	//==============================================================================
	// 빈 층 잡기. (모자라면 프로브 수 + 여분 하나로 늘리고 찍은 층을 옮긴다)
	//==============================================================================
	/**
	 * @returns { number } 층.
	 */
	#allocateLayer() {
		const usedLayerSet = new System.Set(this.#probeList.map((probe) => probe.getLayer()));
		for (let layer = 0; layer < this.#layerCount; ++layer) {
			if (!usedLayerSet.has(layer)) {
				return layer;
			}
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const previousTexture = this.#texture;
		const previousLayerCount = this.#layerCount;
		const size = this.#resolution * 2;
		const levelCount = CubeMapFilter.readFilteredLevelCount(this.#resolution);
		this.#layerCount = this.#probeList.length + 1;
		this.#texture = this.#cubeMapFilter.createOctahedralTexture(size, levelCount, this.#layerCount, this.#isFloat);
		if (previousTexture !== null) {
			const boundTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D_ARRAY);
			this.#cubeMapFilter.beginPass();
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D_ARRAY, this.#texture);
			for (let layer = 0; layer < previousLayerCount; ++layer) {
				for (let level = 0; level < levelCount; ++level) {
					webGL2RenderingContext.framebufferTextureLayer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, previousTexture, level, layer);
					webGL2RenderingContext.copyTexSubImage3D(webGL2RenderingContext.TEXTURE_2D_ARRAY, level, 0, 0, layer, 0, 0, size >> level, size >> level);
				}
			}
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D_ARRAY, boundTexture === previousTexture ? null : boundTexture);
			this.#cubeMapFilter.endPass();
			webGL2RenderingContext.deleteTexture(previousTexture);
		}
		return previousLayerCount;
	}

	//==============================================================================
	// 찍기 한 걸음. (여섯 면 다음에 밉마다 거르기, 끝나면 프로브의 층을 바꾼다)
	//==============================================================================
	/**
	 * @param { ToonRenderer | null } renderer - 찍을 렌더러. (거르기 걸음은 쓰지 않는다)
	 * @param { Function | null } drawScene - 그리기 콜백.
	 */
	#runStep(renderer, drawScene) {
		const buildState = this.#buildState;
		const captureTarget = this.#captureTarget;
		const resolution = this.#resolution;
		if (buildState.stepIndex < 6) {
			const { position, nearDistance, farDistance } = buildState.probe.getOptions();
			this.#isCapturing = true;
			captureTarget.beginPass();
			try {
				captureTarget.drawFace(renderer, new ProbeCaptureView(position, buildState.stepIndex, resolution, nearDistance, farDistance, false), drawScene);
			}
			finally {
				captureTarget.endPass();
				this.#isCapturing = false;
			}
			buildState.stepIndex += 1;
			return;
		}
		const level = buildState.stepIndex - 6;
		const levelCount = CubeMapFilter.readFilteredLevelCount(resolution);
		if (level === 0) {
			captureTarget.generateMipmap();
		}
		this.#cubeMapFilter.beginPass();
		try {
			const filterSamples = level === 0 ? null : CubeMapFilter.createFilterSamples(CubeMapFilter.readLevelRoughness(level, levelCount), resolution);
			this.#cubeMapFilter.drawOctahedral(captureTarget.getTexture(), filterSamples, { texture: this.#texture, size: resolution * 2, level: level, layer: buildState.layer });
		}
		finally {
			this.#cubeMapFilter.endPass();
		}
		buildState.stepIndex += 1;
		if (level + 1 === levelCount) {
			buildState.probe.setLayer(buildState.layer);
			this.#buildState = null;
		}
	}
}


//==============================================================================
// 상자의 모서리 열둘을 얇은 상자로 더하기. (확인용 표시)
//==============================================================================
/**
 * @param { MeshBuilder } builder - 담을 곳.
 * @param { Array<number> } minimum - 작은 구석.
 * @param { Array<number> } maximum - 큰 구석.
 * @param { number } lineWidth - 굵기.
 * @param { string } color - "#rrggbb".
 * @private
 */
export function addBoxLines(builder, minimum, maximum, lineWidth, color) {
	const center = [0, 1, 2].map((axis) => (minimum[axis] + maximum[axis]) * 0.5);
	for (let axis = 0; axis < 3; ++axis) {
		const firstSide = (axis + 1) % 3;
		const secondSide = (axis + 2) % 3;
		const size = [lineWidth, lineWidth, lineWidth];
		size[axis] = maximum[axis] - minimum[axis] + lineWidth;
		for (let corner = 0; corner < 4; ++corner) {
			const position = center.slice();
			position[firstSide] = (corner & 1) === 0 ? minimum[firstSide] : maximum[firstSide];
			position[secondSide] = (corner & 2) === 0 ? minimum[secondSide] : maximum[secondSide];
			builder.addPart(createBoxGeometry(size[0], size[1], size[2]), Matrix4.createTranslation(position[0], position[1], position[2]), color, { hasOutline: false });
		}
	}
}
