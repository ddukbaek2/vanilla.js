//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector3 } from "../base/vector3.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 셰이더에 넘기는 값의 수. (writeUniformValues, vec4 일곱)
export const PROCEDURAL_SKY_VECTOR_COUNT = 7;

// 절차 하늘의 셰이더 셈. (ProceduralSky.readRadiance 와 같은 셈, 방향은 하늘 공간의 단위 벡터)
// - proceduralSky 의 칸: 0 해 쪽 방향, 1 꼭대기 색, 2 지평선 색, 3 땅 색, 4 노을 색, 5 해 색(셋 다 선형)과, 6 의 x 해 반지름, y 해 밝기, z 후광 세기.
export const PROCEDURAL_SKY_GLSL = `uniform vec4 proceduralSky[${PROCEDURAL_SKY_VECTOR_COUNT}];
vec3 readProceduralSky(vec3 direction, float sunDiscAmount) {
	vec3 toSun = proceduralSky[0].xyz;
	float day = mix(0.015, 1.0, smoothstep(-0.16, 0.14, toSun.y));
	float low = 1.0 - smoothstep(0.02, 0.38, toSun.y);
	float sunCosine = dot(direction, toSun);
	float toward = 0.5 + 0.5 * sunCosine;
	vec3 horizon = mix(proceduralSky[2].rgb, proceduralSky[4].rgb, low * mix(0.2, 1.0, toward * toward * toward));
	vec3 sunTint = mix(proceduralSky[5].rgb, proceduralSky[4].rgb, low);
	vec3 sky = mix(proceduralSky[1].rgb, horizon, exp(-5.0 * max(direction.y, 0.0)));
	float forward = max(sunCosine, 0.0);
	sky += sunTint * (proceduralSky[6].z * (0.25 * pow(forward, 6.0) + 0.75 * pow(forward, 96.0)));
	float discDistance = length(direction - toSun);
	sky += sunTint * (sunDiscAmount * proceduralSky[6].y * (1.0 - smoothstep(0.85 * proceduralSky[6].x, proceduralSky[6].x, discDistance)));
	return mix(proceduralSky[3].rgb, sky, smoothstep(-0.03, 0.0, direction.y)) * day;
}
`;


//==============================================================================
// 단위 벡터로. (길이 0 이면 아래쪽)
//==============================================================================
/**
 * @param { Array<number> } direction - [x, y, z].
 * @returns { Array<number> } 길이 1 인 [x, y, z].
 */
function normalizeDirection(direction) {
	const length = System.Math.hypot(direction[0], direction[1], direction[2]);
	if (!(length > 0)) {
		return [0, -1, 0];
	}
	return [direction[0] / length, direction[1] / length, direction[2] / length];
}

//==============================================================================
// GLSL smoothstep.
//==============================================================================
/**
 * @param { number } edge0 - 0 이 되는 값.
 * @param { number } edge1 - 1 이 되는 값.
 * @param { number } value - 볼 값.
 * @returns { number } 0 ~ 1.
 */
function readSmoothStep(edge0, edge1, value) {
	const amount = System.Math.max(0, System.Math.min(1, (value - edge0) / (edge1 - edge0)));
	return amount * amount * (3 - 2 * amount);
}


//==============================================================================
// 절차 하늘. (그림 없이 해 방향과 색 몇으로 지은 하늘, 유니티 Procedural Skybox 와 언리얼 SkyAtmosphere 의 가벼운 자리)
// - 꼭대기 색에서 지평선 색으로 이어지는 하늘, 그 아래의 땅 색, 해 둘레의 후광, 해 원반이다. 해가 낮아지면 지평선과 해가 노을 색으로 물들고(해 쪽이 더), 지평선 아래로 내려가면 어두워진다.
// - 배경으로 그릴 뿐 아니라 환경광과 반사의 재료다. (EnvironmentMap.createFromSky) .hdr 파일이 없어도 금속이 하늘을 비춘다.
//   해 원반은 배경에만 그린다. 환경광과 반사에는 후광까지만 넣는다. 해의 빛과 반짝임은 장면 빛의 해(방향광)가 이미 내므로 두 번 세지 않는다. (언리얼 Sky Light 가 해 원반을 빼는 것과 같다)
// - 해 방향은 빛이 나아가는 쪽이고 LightEnvironment 의 해 방향과 뜻이 같다. 처음에는 그 장면 빛의 해를 따른다. (setSunDirection 을 부르면 그 값으로 굳는다, setSunFollowing 으로 다시 따른다)
// - 색은 모두 선형이고 1 을 넘어도 된다. 고치면 판 번호(getVersion)가 오르고, 이 하늘로 지은 환경맵이 다음 프레임에 다시 지어진다.
//==============================================================================
/**
 * @example <caption>저녁 하늘을 배경과 환경광으로 쓰기</caption>
 * import { ToonRenderer, ProceduralSky, EnvironmentMap } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const sky = new ProceduralSky();
 * sky.setZenithColor([0.08, 0.16, 0.42]);
 * const environmentMap = EnvironmentMap.createFromSky(webGL2RenderingContext, sky);
 * const lightEnvironment = renderer.getLightSet().getLightEnvironment();
 * lightEnvironment.setLight([-0.9, -0.12, -0.3], [1.2, 0.7, 0.4], [0.3, 0.3, 0.4], [0.1, 0.1, 0.1]);
 * lightEnvironment.setEnvironmentMap(environmentMap);
 * lightEnvironment.setSkyVisible(true);
 */
export class ProceduralSky {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #version;
	/** @private @type { Array<number> } */ #sunDirection;
	/** @private @type { boolean } */ #isSunFollowing; // 환경맵을 받은 장면 빛의 해 방향을 따르는지. (처음 따름, setSunDirection 을 부르면 끈다)
	/** @private @type { Array<number> } */ #zenithColor;
	/** @private @type { Array<number> } */ #horizonColor;
	/** @private @type { Array<number> } */ #groundColor;
	/** @private @type { Array<number> } */ #sunsetColor;
	/** @private @type { Array<number> } */ #sunColor;
	/** @private @type { number } */ #sunRadius;
	/** @private @type { number } */ #sunBrightness;
	/** @private @type { number } */ #glowStrength;

	//==============================================================================
	// 생성. (맑은 낮 하늘)
	//==============================================================================
	constructor() {
		this.#version = 1;
		this.#sunDirection = normalizeDirection([-0.4, -1, -0.3]);
		this.#isSunFollowing = true;
		this.#zenithColor = [0.16, 0.32, 0.64];
		this.#horizonColor = [0.55, 0.7, 0.86];
		this.#groundColor = [0.2, 0.185, 0.17];
		this.#sunsetColor = [1, 0.42, 0.16];
		this.#sunColor = [1, 0.93, 0.8];
		this.#sunRadius = 0.02;
		this.#sunBrightness = 20;
		this.#glowStrength = 0.4;
	}

	//==============================================================================
	// 판 번호 반환. (고칠 때마다 오른다)
	//==============================================================================
	/**
	 * @returns { number } 판 번호.
	 */
	getVersion() {
		return this.#version;
	}

	//==============================================================================
	// 해가 비추는 방향 설정. (빛이 나아가는 쪽, 부르면 장면 빛의 해를 따르지 않는다)
	// - 이름이 같은 SkinnedModelRenderer.setSunDirection(x, y, z)은 반대로 면에서 해 쪽을 받는다.
	//   바꾸는 법: sky.setSunDirection([-x, -y, -z]) 와 skinnedModelRenderer.setSunDirection(x, y, z) 가 같은 해다.
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } sunDirection - [x, y, z] 나 Vector3. (길이는 1 로 맞춘다)
	 */
	setSunDirection(sunDirection) {
		const direction = Vector3.from(sunDirection).toArray();
		this.#isSunFollowing = false;
		this.applySunDirection(direction);
	}

	//==============================================================================
	// 해가 비추는 방향 걸기. (따름을 건드리지 않는다, 값이 그대로면 판 번호를 올리지 않는다)
	//==============================================================================
	/**
	 * @param { Array<number> } sunDirection - [x, y, z].
	 * @private
	 */
	applySunDirection(sunDirection) {
		const direction = normalizeDirection(sunDirection);
		if (direction[0] === this.#sunDirection[0] && direction[1] === this.#sunDirection[1] && direction[2] === this.#sunDirection[2]) {
			return;
		}
		this.#sunDirection = direction;
		this.#version += 1;
	}

	//==============================================================================
	// 해가 비추는 방향 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 단위 [x, y, z]. (빛이 나아가는 쪽)
	 */
	getSunDirection() {
		return this.#sunDirection;
	}

	//==============================================================================
	// 장면 빛의 해를 따를지 설정. (true 면 이 하늘의 환경맵을 받은 LightEnvironment 의 해 방향을 프레임마다 따른다)
	//==============================================================================
	/**
	 * @param { boolean } isFollowing - 따를지.
	 */
	setSunFollowing(isFollowing) {
		this.#isSunFollowing = isFollowing === true;
	}

	//==============================================================================
	// 장면 빛의 해를 따르는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 따르면 true. (처음 true)
	 */
	isSunFollowing() {
		return this.#isSunFollowing;
	}

	//==============================================================================
	// 꼭대기 색 설정.
	//==============================================================================
	/**
	 * @param { Array<number> } color - 선형 [r, g, b].
	 */
	setZenithColor(color) {
		this.#zenithColor = color.slice(0, 3);
		this.#version += 1;
	}

	//==============================================================================
	// 꼭대기 색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getZenithColor() {
		return this.#zenithColor;
	}

	//==============================================================================
	// 지평선 색 설정.
	//==============================================================================
	/**
	 * @param { Array<number> } color - 선형 [r, g, b].
	 */
	setHorizonColor(color) {
		this.#horizonColor = color.slice(0, 3);
		this.#version += 1;
	}

	//==============================================================================
	// 지평선 색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getHorizonColor() {
		return this.#horizonColor;
	}

	//==============================================================================
	// 땅 색 설정. (지평선 아래)
	//==============================================================================
	/**
	 * @param { Array<number> } color - 선형 [r, g, b].
	 */
	setGroundColor(color) {
		this.#groundColor = color.slice(0, 3);
		this.#version += 1;
	}

	//==============================================================================
	// 땅 색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getGroundColor() {
		return this.#groundColor;
	}

	//==============================================================================
	// 노을 색 설정. (해가 낮을 때 지평선과 해가 물드는 색)
	//==============================================================================
	/**
	 * @param { Array<number> } color - 선형 [r, g, b].
	 */
	setSunsetColor(color) {
		this.#sunsetColor = color.slice(0, 3);
		this.#version += 1;
	}

	//==============================================================================
	// 노을 색 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } 선형 [r, g, b].
	 */
	getSunsetColor() {
		return this.#sunsetColor;
	}

	//==============================================================================
	// 해 원반과 후광 설정.
	//==============================================================================
	/**
	 * @param { object } options - { color (선형 [r, g, b]), radius (반지름 각, 라디안, 0 이면 원반 없음), brightness (원반의 밝기, 색에 곱함), glowStrength (둘레 후광의 세기) } 가운데 바꿀 것만.
	 * @example <caption>크고 흐린 해</caption>
	 * import { ProceduralSky } from "./vanilla.js";
	 * const sky = new ProceduralSky();
	 * sky.setSun({ radius: 0.05, brightness: 6, glowStrength: 0.8 });
	 * if (sky.getSun().radius !== 0.05 || sky.getSun().color[0] !== 1) {
	 * 	throw new Error("unexpected sun");
	 * }
	 */
	setSun(options) {
		if (options.color !== undefined) {
			this.#sunColor = options.color.slice(0, 3);
		}
		if (options.radius !== undefined) {
			this.#sunRadius = System.Math.max(0, options.radius);
		}
		if (options.brightness !== undefined) {
			this.#sunBrightness = System.Math.max(0, options.brightness);
		}
		if (options.glowStrength !== undefined) {
			this.#glowStrength = System.Math.max(0, options.glowStrength);
		}
		this.#version += 1;
	}

	//==============================================================================
	// 해 원반과 후광 반환.
	//==============================================================================
	/**
	 * @returns { object } { color, radius, brightness, glowStrength }.
	 */
	getSun() {
		return { color: this.#sunColor, radius: this.#sunRadius, brightness: this.#sunBrightness, glowStrength: this.#glowStrength };
	}

	//==============================================================================
	// 셰이더에 넘길 값 짓기. (PROCEDURAL_SKY_GLSL 의 proceduralSky)
	//==============================================================================
	/**
	 * @returns { Float32Array } vec4 일곱의 수 28.
	 * @private
	 */
	readUniformValues() {
		const values = new System.Float32Array(PROCEDURAL_SKY_VECTOR_COUNT * 4);
		values.set([-this.#sunDirection[0], -this.#sunDirection[1], -this.#sunDirection[2]], 0);
		values.set(this.#zenithColor, 4);
		values.set(this.#horizonColor, 8);
		values.set(this.#groundColor, 12);
		values.set(this.#sunsetColor, 16);
		values.set(this.#sunColor, 20);
		const hasDisc = this.#sunRadius > 0;
		values.set([hasDisc ? this.#sunRadius : 1, hasDisc ? this.#sunBrightness : 0, this.#glowStrength], 24);
		return values;
	}

	//==============================================================================
	// 그 방향의 하늘 색 읽기. (셰이더 readProceduralSky 와 같은 셈)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } direction - 단위 방향. ([x, y, z] 나 Vector3)
	 * @param { boolean } [isSunDiscIncluded] - 해 원반을 넣을지. (기본 false, 환경광과 반사의 재료와 같은 색)
	 * @returns { Array<number> } 선형 [r, g, b].
	 * @example <caption>안개 색을 하늘 지평선에 맞추기</caption>
	 * import { ProceduralSky, LightEnvironment } from "./vanilla.js";
	 * const sky = new ProceduralSky();
	 * const lightEnvironment = new LightEnvironment();
	 * lightEnvironment.setFog(sky.readRadiance([0, 0, -1]), 30, 120);
	 * if (!(lightEnvironment.getFog().color[2] > 0)) {
	 * 	throw new Error("unexpected horizon color");
	 * }
	 */
	readRadiance(direction, isSunDiscIncluded = false) {
		if (direction instanceof Vector3) {
			direction = direction.toArray();
		}
		const toSun = [-this.#sunDirection[0], -this.#sunDirection[1], -this.#sunDirection[2]];
		const day = 0.015 + 0.985 * readSmoothStep(-0.16, 0.14, toSun[1]);
		const low = 1 - readSmoothStep(0.02, 0.38, toSun[1]);
		const sunCosine = direction[0] * toSun[0] + direction[1] * toSun[1] + direction[2] * toSun[2];
		const toward = 0.5 + 0.5 * sunCosine;
		const sunsetAmount = low * (0.2 + 0.8 * toward * toward * toward);
		const horizonAmount = System.Math.exp(-5 * System.Math.max(direction[1], 0));
		const forward = System.Math.max(sunCosine, 0);
		const glow = this.#glowStrength * (0.25 * System.Math.pow(forward, 6) + 0.75 * System.Math.pow(forward, 96));
		let disc = 0;
		if (isSunDiscIncluded && this.#sunRadius > 0) {
			const distance = System.Math.hypot(direction[0] - toSun[0], direction[1] - toSun[1], direction[2] - toSun[2]);
			disc = this.#sunBrightness * (1 - readSmoothStep(0.85 * this.#sunRadius, this.#sunRadius, distance));
		}
		const skyAmount = readSmoothStep(-0.03, 0, direction[1]);
		const color = [0, 0, 0];
		for (let channel = 0; channel < 3; ++channel) {
			const horizon = this.#horizonColor[channel] + (this.#sunsetColor[channel] - this.#horizonColor[channel]) * sunsetAmount;
			const sunTint = this.#sunColor[channel] + (this.#sunsetColor[channel] - this.#sunColor[channel]) * low;
			const sky = this.#zenithColor[channel] + (horizon - this.#zenithColor[channel]) * horizonAmount + sunTint * (glow + disc);
			color[channel] = (this.#groundColor[channel] + (sky - this.#groundColor[channel]) * skyAmount) * day;
		}
		return color;
	}
}
